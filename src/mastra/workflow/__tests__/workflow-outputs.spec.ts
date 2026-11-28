import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { readdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import { Mastra } from "@mastra/core";
import { LibSQLStore } from "@mastra/libsql";
import { createTempStores } from "../shared/testUtils/tempStores";

const mockGenerateText = mock((_args?: unknown): Promise<unknown> => {
  throw new Error("unexpected");
});

mock.module("ai", () => ({
  generateText: mockGenerateText,
  Output: { object: ({ schema }: { schema: unknown }) => schema },
}));
mock.module("../../models", () => ({ getModel: () => "mock-gemini" }));

import { csvFieldMapperWorkflow } from "../index";
import { workflowOutputSchema } from "../shared/schemas/workflowOutputSchema";
import type { WorkflowInputData } from "../shared/schemas/workflowInputSchema";

const template: WorkflowInputData["template"] = {
  maxFileSize: 1_000_000,
  columns: [
    { title: "Full Name", required: true },
    { title: "Email", required: true },
  ],
};

describe("workflow outputs", () => {
  const stores = createTempStores();

  beforeAll(async () => {
    await writeFile(
      join(stores.inputDir, "people.csv"),
      "who,mail\nAda,ada@example.com\n",
      "utf-8",
    );
    mockGenerateText.mockResolvedValue({
      output: {
        mappings: [
          {
            csvHeader: "who",
            templateColumnTitle: "Full Name",
            confidence: 0.6,
          },
          { csvHeader: "mail", templateColumnTitle: "Email", confidence: 0.6 },
        ],
      },
      usage: { inputTokens: 1, outputTokens: 1 },
    });
  });

  afterAll(stores.cleanup);

  it("writes the final CSV and metrics into OUTPUT_DIR and removes intermediates", async () => {
    const mastra = new Mastra({
      workflows: { csvFieldMapperWorkflow },
      storage: new LibSQLStore({ id: "outputs-test", url: "file::memory:" }),
    });
    const run = await mastra.getWorkflow("csvFieldMapperWorkflow").createRun();

    let result = await run.start({
      inputData: { fileKey: "people.csv", template },
    });

    for (let resumes = 0; result.status === "suspended"; resumes++) {
      expect(resumes).toBeLessThan(5);
      const [stepPath] = result.suspended;
      result = await run.resume({
        step: stepPath[stepPath.length - 1],
        resumeData: { action: "approve" },
      });
    }

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    if (result.result.status !== "completed") {
      throw new Error(`unexpected output status ${result.result.status}`);
    }

    const { outputFileKey, outputFilePath, metricsFileKey, metricsFilePath } =
      result.result;
    expect(outputFilePath).toBe(join(stores.outputDir, outputFileKey));
    expect(metricsFilePath).toBe(join(stores.outputDir, metricsFileKey));
    expect(await readFile(outputFilePath, "utf-8")).toBe(
      "Full Name,Email\r\nAda,ada@example.com",
    );
    expect(JSON.parse(await readFile(metricsFilePath, "utf-8"))).toHaveProperty(
      "scores",
    );
    expect((await readdir(stores.outputDir)).sort()).toEqual(
      [outputFileKey, metricsFileKey].sort(),
    );
    expect(await readdir(stores.inputDir)).toEqual(["people.csv"]);
  });

  it("returns the failed variant for an input key outside INPUT_DIR and still writes metrics", async () => {
    const mastra = new Mastra({
      workflows: { csvFieldMapperWorkflow },
      storage: new LibSQLStore({ id: "outputs-test-2", url: "file::memory:" }),
    });
    const run = await mastra.getWorkflow("csvFieldMapperWorkflow").createRun();

    const before = await readdir(stores.outputDir);
    const result = await run.start({
      inputData: { fileKey: "../people.csv", template },
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.result).toMatchObject({
      status: "failed",
      failedAt: "analyze-csv",
    });
    if (result.result.status !== "failed") return;
    expect(result.result.reason).toContain("input store");
    const added = (await readdir(stores.outputDir)).filter(
      (name) => !before.includes(name),
    );
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/^csv-mapper-metrics-.*\.json$/);
    expect(result.result.metricsFileKey).toBe(added[0]);
    expect(result.result.metricsFilePath).toBe(
      join(stores.outputDir, added[0]),
    );
    expect(workflowOutputSchema.safeParse(result.result).success).toBe(true);
  });

  it("returns the aborted variant when the user aborts column mapping", async () => {
    const mastra = new Mastra({
      workflows: { csvFieldMapperWorkflow },
      storage: new LibSQLStore({ id: "outputs-test-3", url: "file::memory:" }),
    });
    const run = await mastra.getWorkflow("csvFieldMapperWorkflow").createRun();

    const suspended = await run.start({
      inputData: { fileKey: "people.csv", template },
    });
    expect(suspended.status).toBe("suspended");

    const result = await run.resume({
      step: "approve-column-mapping-step",
      resumeData: { action: "abort" },
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.result).toMatchObject({
      status: "aborted",
      abortedAt: "column-mapping",
      reason: "User aborted column mapping",
    });
    if (result.result.status !== "aborted") return;
    expect(
      JSON.parse(await readFile(result.result.metricsFilePath, "utf-8")),
    ).toHaveProperty("scores");
    expect(workflowOutputSchema.safeParse(result.result).success).toBe(true);
  });
});
