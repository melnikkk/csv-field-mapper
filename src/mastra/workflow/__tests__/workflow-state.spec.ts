import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Mastra } from "@mastra/core";
import { LibSQLStore } from "@mastra/libsql";

const mockGenerateText = mock((_args?: unknown): Promise<unknown> => {
  throw new Error("unexpected");
});
const mockRecordMetrics = mock((_input?: unknown) =>
  Promise.resolve("/mock/metrics.json"),
);

mock.module("ai", () => ({
  generateText: mockGenerateText,
  Output: { object: ({ schema }: { schema: unknown }) => schema },
}));
mock.module("../../models", () => ({ geminiFlash: "mock-gemini" }));
mock.module("../../metrics/record", () => ({
  recordMetrics: mockRecordMetrics,
}));

import { csvFieldMapperWorkflow } from "../index";
import type { WorkflowInputData } from "../shared/schemas/workflowInputSchema";

const template: WorkflowInputData["template"] = {
  maxFileSize: 1_000_000,
  columns: [
    { title: "Full Name", required: true },
    { title: "Email", required: true },
  ],
};

describe("workflow state across suspend/resume", () => {
  let dir: string;
  let filePath: string;
  const originalInputDir = process.env.INPUT_DIR;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "csv-mapper-state-"));
    filePath = join(dir, "input.csv");
    await writeFile(filePath, "who,mail\nAda,ada@example.com\n", "utf-8");
    process.env.INPUT_DIR = dir;
  });

  afterAll(async () => {
    if (originalInputDir === undefined) delete process.env.INPUT_DIR;
    else process.env.INPUT_DIR = originalInputDir;
    await rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    mockGenerateText.mockReset();
    mockRecordMetrics.mockClear();
  });

  it("keeps runMetrics, startedAt and totalTemplateColumns after suspend and resume", async () => {
    mockGenerateText.mockImplementation(() =>
      Promise.resolve({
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
        usage: { inputTokens: 11, outputTokens: 7 },
      }),
    );

    const mastra = new Mastra({
      workflows: { csvFieldMapperWorkflow },
      storage: new LibSQLStore({ id: "state-test", url: "file::memory:" }),
    });
    const run = await mastra.getWorkflow("csvFieldMapperWorkflow").createRun();

    const startedAt = new Date(Date.now() - 5_000).toISOString();
    let result = await run.start({
      inputData: { filePath, template, startedAt },
    });

    expect(result.status).toBe("suspended");
    expect(mockRecordMetrics).not.toHaveBeenCalled();

    for (let resumes = 0; result.status === "suspended"; resumes++) {
      expect(resumes).toBeLessThan(5);
      const [stepPath] = result.suspended;
      result = await run.resume({
        step: stepPath[stepPath.length - 1],
        resumeData: { action: "approve" },
      });
    }

    expect(result.status).toBe("success");
    expect(mockRecordMetrics).toHaveBeenCalledTimes(1);

    const recorded = mockRecordMetrics.mock.calls[0][0] as {
      startedAt: string;
      totalTemplateColumns: number;
      runMetrics: Record<string, unknown>;
    };
    expect(recorded.startedAt).toBe(startedAt);
    expect(recorded.totalTemplateColumns).toBe(2);
    expect(recorded.runMetrics.columnMappingLlm).toMatchObject({
      llmCalled: true,
      llmMapped: 2,
      inputTokens: 11,
      outputTokens: 7,
    });
    expect(recorded.runMetrics.approveMappingHitl).toEqual({
      suspended: true,
      revisionCount: 0,
    });
    expect(recorded.runMetrics.cellValidationCounts).toEqual({
      autoFixedCount: 0,
      needsReviewCount: 0,
    });
    expect(recorded.runMetrics.cellFixesLlm).toMatchObject({
      llmCalled: false,
    });
    expect(recorded.runMetrics.approveCellFixesHitl).toEqual({
      suspended: false,
    });
  });

  it("passes accumulated metrics to recordMetrics when the second approval aborts", async () => {
    const badFilePath = join(dir, "bad-email.csv");
    await writeFile(badFilePath, "who,mail\nAda,not-an-email\n", "utf-8");
    const validatedTemplate: WorkflowInputData["template"] = {
      ...template,
      columns: [
        { title: "Full Name", required: true },
        { title: "Email", required: true, validators: [{ type: "email" }] },
      ],
    };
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
        usage: { inputTokens: 3, outputTokens: 2 },
      })
      .mockResolvedValueOnce({
        output: {
          fixes: [
            {
              columnTitle: "Email",
              rowIndex: 0,
              proposedValue: "ada@example.com",
            },
          ],
        },
        usage: { inputTokens: 5, outputTokens: 4 },
      });

    const mastra = new Mastra({
      workflows: { csvFieldMapperWorkflow },
      storage: new LibSQLStore({ id: "state-test-2", url: "file::memory:" }),
    });
    const run = await mastra.getWorkflow("csvFieldMapperWorkflow").createRun();

    const first = await run.start({
      inputData: { filePath: badFilePath, template: validatedTemplate },
    });
    expect(first.status).toBe("suspended");
    expect(first.status === "suspended" && first.suspended[0]).toContain(
      "approve-column-mapping-step",
    );

    const second = await run.resume({
      step: "approve-column-mapping-step",
      resumeData: { action: "approve" },
    });
    expect(second.status).toBe("suspended");
    expect(second.status === "suspended" && second.suspended[0]).toContain(
      "approve-cell-values-fixes-step",
    );

    const aborted = await run.resume({
      step: "approve-cell-values-fixes-step",
      resumeData: { action: "abort" },
    });
    expect(aborted.status).toBe("success");
    expect(mockRecordMetrics).toHaveBeenCalledTimes(1);

    const recorded = mockRecordMetrics.mock.calls[0][0] as {
      totalTemplateColumns: number;
      runMetrics: Record<string, unknown>;
    };
    expect(recorded.totalTemplateColumns).toBe(2);
    expect(recorded.runMetrics.columnMappingLlm).toMatchObject({
      inputTokens: 3,
      outputTokens: 2,
    });
    expect(recorded.runMetrics.approveMappingHitl).toEqual({
      suspended: true,
      revisionCount: 0,
    });
    expect(recorded.runMetrics.cellValidationCounts).toEqual({
      autoFixedCount: 0,
      needsReviewCount: 1,
    });
    expect(recorded.runMetrics.cellFixesLlm).toMatchObject({
      llmCalled: true,
      inputTokens: 5,
      outputTokens: 4,
    });
    expect(recorded.runMetrics.approveCellFixesHitl).toEqual({
      suspended: true,
    });
  });
});
