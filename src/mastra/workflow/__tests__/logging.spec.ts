import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import { Transform } from "stream";
import { writeFile } from "fs/promises";
import { join } from "path";
import { Mastra } from "@mastra/core";
import { createCustomTransport } from "@mastra/core/logger";
import { LibSQLStore } from "@mastra/libsql";
import { PinoLogger } from "@mastra/loggers";
import { createTempStores } from "../shared/testUtils/tempStores";

const mockGenerateText = mock((_args?: unknown): Promise<unknown> => {
  throw new Error("unexpected");
});

mock.module("ai", () => ({
  generateText: mockGenerateText,
  Output: { object: ({ schema }: { schema: unknown }) => schema },
}));
mock.module("../../models", () => ({ getModel: () => "mock-gemini" }));
mock.module("../../metrics/record", () => ({
  recordMetrics: mock(() => Promise.resolve("mock-metrics.json")),
}));

import { csvFieldMapperWorkflow } from "../index";
import type { WorkflowInputData } from "../shared/schemas/workflowInputSchema";

type LogLine = Record<string, unknown>;

const SEEDED_VALUES = [
  "secret-name-111",
  "secret-value-123@example.com",
  "secret-bad-456",
  "secret-llm-fix-789@example.com",
  "secret-corrected-000@example.com",
];

const template: WorkflowInputData["template"] = {
  maxFileSize: 1_000_000,
  columns: [
    { title: "Full Name", required: true },
    { title: "Email", required: true, validators: [{ type: "email" }] },
  ],
};

const createCapturingMastra = (): {
  mastra: Mastra;
  decisions: () => Array<LogLine>;
  raw: () => string;
} => {
  const chunks: Array<string> = [];
  const stream = new Transform({
    transform(chunk, _encoding, callback) {
      chunks.push(String(chunk));
      callback();
    },
  });
  const logger = new PinoLogger({
    name: "csv-field-mapper",
    level: "debug",
    prettyPrint: false,
    transports: { capture: createCustomTransport(stream) },
  });
  const mastra = new Mastra({
    logger,
    workflows: { csvFieldMapperWorkflow },
    storage: new LibSQLStore({ id: "logging-test", url: "file::memory:" }),
  });

  return {
    mastra,
    decisions: () =>
      chunks
        .join("")
        .split("\n")
        .filter((line) => line.startsWith("{"))
        .map((line) => JSON.parse(line) as LogLine)
        .filter((line) => line.step !== undefined),
    raw: () => chunks.join(""),
  };
};

describe("structured logging", () => {
  const stores = createTempStores();
  const fileKey = "input.csv";

  beforeAll(async () => {
    await writeFile(
      join(stores.inputDir, fileKey),
      "who,mail\nsecret-name-111,secret-value-123@example.com\nsecret-name-111,secret-bad-456\n",
      "utf-8",
    );
  });

  afterAll(stores.cleanup);

  beforeEach(() => mockGenerateText.mockReset());

  it("logs each decision with runId and never logs cell values", async () => {
    mockGenerateText
      .mockResolvedValueOnce({
        output: {
          mappings: [
            {
              csvHeader: "who",
              templateColumnTitle: "Full Name",
              confidence: 0.6,
            },
            {
              csvHeader: "mail",
              templateColumnTitle: "Email",
              confidence: 0.6,
            },
          ],
        },
        usage: { inputTokens: 1, outputTokens: 1 },
      })
      .mockResolvedValueOnce({
        output: {
          fixes: [
            {
              columnTitle: "Email",
              rowIndex: 1,
              proposedValue: "secret-llm-fix-789@example.com",
            },
          ],
        },
        usage: { inputTokens: 1, outputTokens: 1 },
      });

    const capture = createCapturingMastra();
    const run = await capture.mastra
      .getWorkflow("csvFieldMapperWorkflow")
      .createRun();

    await run.start({ inputData: { fileKey, template } });
    await run.resume({
      step: "approve-column-mapping-step",
      resumeData: { action: "approve" },
    });
    const result = await run.resume({
      step: "approve-cell-values-fixes-step",
      resumeData: {
        action: "revise",
        correctedFixes: [
          {
            rowIndex: 1,
            columnTitle: "Email",
            fixedValue: "secret-corrected-000@example.com",
          },
        ],
      },
    });
    expect(result.status).toBe("success");

    const decisions = capture.decisions();
    const byMessage = (message: string): LogLine => {
      const found = decisions.find((line) => line.msg === message);
      expect(found).toBeDefined();
      return found as LogLine;
    };

    expect(byMessage("CSV analyzed")).toMatchObject({
      step: "analyze-csv",
      runId: run.runId,
      columnCount: 2,
      rowCount: 2,
    });
    expect(byMessage("Column mapping resolved with LLM")).toMatchObject({
      llmCalled: true,
      llmMapped: 2,
      unmapped: 0,
      llmFailed: false,
    });
    expect(byMessage("Column mapping suspended for review")).toMatchObject({
      mappingCount: 2,
    });
    expect(byMessage("Column mapping resumed")).toMatchObject({
      action: "approve",
    });
    expect(byMessage("Cell values validated")).toMatchObject({
      autoFixedCount: 0,
      needsReviewCount: 1,
    });
    expect(byMessage("Cell fix proposals ready")).toMatchObject({
      batchCount: 1,
      cellsSent: 1,
      proposalsKept: 1,
      proposalsDropped: 0,
      failedBatchCount: 0,
    });
    expect(byMessage("Cell fixes suspended for review")).toMatchObject({
      proposedCount: 1,
    });
    expect(byMessage("Cell fixes resumed")).toMatchObject({ action: "revise" });
    expect(byMessage("Cell fixes revision accepted")).toMatchObject({
      correctionCount: 1,
    });
    expect(decisions.every((line) => line.runId === run.runId)).toBe(true);

    const raw = capture.raw();
    for (const value of SEEDED_VALUES) {
      expect(raw).not.toContain(value);
    }
  });
});
