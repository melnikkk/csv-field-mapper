import { afterAll, describe, expect, it, mock, beforeEach } from "bun:test";
import { access, writeFile } from "fs/promises";
import { join } from "path";
import { createTempStores } from "../../../shared/testUtils/tempStores";

const stores = createTempStores();

afterAll(stores.cleanup);

const mockWriteMetricsReport = mock((_metrics: any) =>
  Promise.resolve("csv-mapper-metrics-test.json"),
);

mock.module("../../../../metrics/report", () => ({
  writeMetricsReport: mockWriteMetricsReport,
  computeScores: () => ({
    mappingCoverage: 0.9,
    efficiency: 0.8,
    hitlBurden: 1.0,
  }),
}));

mock.module("../../../../metrics/scorers/mappingCoverage", () => ({
  mappingCoverageScorer: { run: mock(() => Promise.resolve({ score: 0.9 })) },
}));
mock.module("../../../../metrics/scorers/efficiency", () => ({
  efficiencyScorer: { run: mock(() => Promise.resolve({ score: 0.8 })) },
}));
mock.module("../../../../metrics/scorers/hitlBurden", () => ({
  hitlBurdenScorer: { run: mock(() => Promise.resolve({ score: 1.0 })) },
}));

import { generateMetricsReportStep } from "../index";

const baseInput = {
  outputFileKey: "csv-mapper-final-abc.csv",
  autoFixed: [],
  appliedFixes: [],
  unresolved: [],
  approvedMappings: [
    {
      templateColumn: { title: "First Name", required: true },
      csvHeader: "first_name",
      confidence: 1,
    },
    {
      templateColumn: { title: "Last Name", required: true },
      csvHeader: "last_name",
      confidence: 1,
    },
  ],
  intermediateFileKeys: [] as Array<string | undefined>,
};

const state = {
  startedAt: new Date(Date.now() - 3000).toISOString(),
  totalTemplateColumns: 2,
  runMetrics: {
    columnMappingLlm: {
      aliasDictMapped: 2,
      llmMapped: 0,
      unmapped: 0,
      avgLlmConfidence: null,
      llmCalled: false,
      inputTokens: 0,
      outputTokens: 0,
      durationMs: 0,
    },
    approveMappingHitl: { suspended: false, revisionCount: 0 },
    cellValidationCounts: { autoFixedCount: 0, needsReviewCount: 0 },
    cellFixesLlm: {
      llmCalled: false,
      inputTokens: 0,
      outputTokens: 0,
      durationMs: 0,
    },
    approveCellFixesHitl: { suspended: false },
  },
};

const execute = (inputData: typeof baseInput) =>
  (generateMetricsReportStep as any).execute({
    inputData,
    state,
    runId: "run-1",
  });

describe("generateMetricsReportStep", () => {
  beforeEach(() => {
    mockWriteMetricsReport.mockClear();
  });

  it("calls writeMetricsReport and returns the metrics file path", async () => {
    const result = await execute(baseInput);
    expect(mockWriteMetricsReport).toHaveBeenCalledTimes(1);
    const [metricsArg] = mockWriteMetricsReport.mock.calls[0];
    expect(metricsArg.implementation).toBe("workflow");
    expect(metricsArg.runId).toBe("run-1");
    expect(metricsArg).toHaveProperty("accuracy");
    expect(metricsArg).toHaveProperty("efficiency");
    expect(metricsArg).toHaveProperty("hitl");
    expect(result.metricsFileKey).toBe("csv-mapper-metrics-test.json");
    expect(result.metricsFilePath).toBe(
      join(stores.outputDir, "csv-mapper-metrics-test.json"),
    );
  });

  it("returns the output key, its absolute path and mappings unchanged", async () => {
    const result = await execute(baseInput);
    expect(result.status).toBe("completed");
    expect(result.outputFileKey).toBe(baseInput.outputFileKey);
    expect(result.outputFilePath).toBe(
      join(stores.outputDir, baseInput.outputFileKey),
    );
    expect(result.approvedMappings).toEqual(baseInput.approvedMappings);
    expect(result.autoFixed).toEqual(baseInput.autoFixed);
    expect(result.appliedFixes).toEqual(baseInput.appliedFixes);
  });

  it("deletes intermediate files but never the final output file", async () => {
    const [mapped, validated, output] = [
      "mapped.csv",
      "validated.csv",
      "final.csv",
    ];
    await Promise.all(
      [mapped, validated, output].map((key) =>
        writeFile(join(stores.outputDir, key), "a"),
      ),
    );

    await execute({
      ...baseInput,
      outputFileKey: output,
      intermediateFileKeys: [mapped, validated, undefined],
    });

    await expect(access(join(stores.outputDir, mapped))).rejects.toThrow();
    await expect(access(join(stores.outputDir, validated))).rejects.toThrow();
    await access(join(stores.outputDir, output));
  });

  it("keeps the validated file when it is also the output file", async () => {
    const [mapped, validated] = ["mapped-2.csv", "validated-2.csv"];
    await Promise.all(
      [mapped, validated].map((key) =>
        writeFile(join(stores.outputDir, key), "a"),
      ),
    );

    await execute({
      ...baseInput,
      outputFileKey: validated,
      intermediateFileKeys: [mapped, validated],
    });

    await expect(access(join(stores.outputDir, mapped))).rejects.toThrow();
    await access(join(stores.outputDir, validated));
  });
});
