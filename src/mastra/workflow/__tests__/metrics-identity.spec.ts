import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Mastra } from "@mastra/core";
import { LibSQLStore } from "@mastra/libsql";

const mockGenerateText = mock((_args?: unknown): Promise<unknown> => {
  throw new Error("unexpected");
});

mock.module("ai", () => ({
  generateText: mockGenerateText,
  Output: { object: ({ schema }: { schema: unknown }) => schema },
}));
mock.module("../../models", () => ({ geminiFlash: "mock-gemini" }));

import { csvFieldMapperWorkflow } from "../index";
import { CSV_FIELD_MAPPER_WORKFLOW_ID } from "../shared/constants";
import type { WorkflowInputData } from "../shared/schemas/workflowInputSchema";

const template: WorkflowInputData["template"] = {
  maxFileSize: 1_000_000,
  columns: [
    { title: "Full Name", required: true },
    { title: "Email", required: true },
  ],
};

const HUMAN_DELAY_MS = 80;

describe("metrics identity and timing", () => {
  let dir: string;
  let filePath: string;
  let metricsFilePath: string | undefined;
  const originalInputDir = process.env.INPUT_DIR;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "csv-mapper-identity-"));
    filePath = join(dir, "input.csv");
    await writeFile(filePath, "who,mail\nAda,ada@example.com\n", "utf-8");
    process.env.INPUT_DIR = dir;
  });

  afterAll(async () => {
    if (originalInputDir === undefined) delete process.env.INPUT_DIR;
    else process.env.INPUT_DIR = originalInputDir;
    await rm(dir, { recursive: true, force: true });
    if (metricsFilePath) await rm(metricsFilePath, { force: true });
  });

  it("uses the workflow runId for the metrics file and saved scores, and records human wait", async () => {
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
      storage: new LibSQLStore({ id: "identity-test", url: "file::memory:" }),
    });
    const run = await mastra.getWorkflow("csvFieldMapperWorkflow").createRun();

    let result = await run.start({
      inputData: { filePath, template, startedAt: new Date().toISOString() },
    });
    expect(result.status).toBe("suspended");

    await Bun.sleep(HUMAN_DELAY_MS);

    for (let resumes = 0; result.status === "suspended"; resumes++) {
      expect(resumes).toBeLessThan(5);
      const [stepPath] = result.suspended;
      result = await run.resume({
        step: stepPath[stepPath.length - 1],
        resumeData: { action: "approve" },
      });
    }

    expect(result.status).toBe("success");
    metricsFilePath =
      result.status === "success" ? result.result.metricsFilePath : undefined;
    expect(metricsFilePath).toBeDefined();

    const report = JSON.parse(await readFile(metricsFilePath!, "utf-8")) as {
      runId: string;
      metrics: {
        efficiency: {
          totalDurationMs: number;
          humanWaitMs: number;
          processingMs: number;
        };
      };
    };

    expect(report.runId).toBe(run.runId);

    const scoresStore = await mastra.getStorage()?.getStore("scores");
    const { scores } = await scoresStore!.listScoresByRunId({
      runId: run.runId,
      pagination: { page: 0, perPage: false },
    });
    expect(scores.map((score) => score.scorerId).sort()).toEqual([
      "efficiency",
      "hitl-burden",
      "mapping-coverage",
    ]);
    for (const score of scores) {
      expect(score.runId).toBe(report.runId);
      expect(score.entityId).toBe(CSV_FIELD_MAPPER_WORKFLOW_ID);
    }

    const { totalDurationMs, humanWaitMs, processingMs } =
      report.metrics.efficiency;
    expect(humanWaitMs).toBeGreaterThanOrEqual(HUMAN_DELAY_MS - 5);
    expect(processingMs).toBe(totalDurationMs - humanWaitMs);
    expect(processingMs).toBeGreaterThanOrEqual(0);
  });
});
