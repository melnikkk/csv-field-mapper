import { describe, it, expect, mock, beforeEach } from "bun:test";

const mockRecordMetrics = mock(() => Promise.resolve("mock-metrics.json"));

mock.module("../../../../metrics/record", () => ({
  recordMetrics: mockRecordMetrics,
}));

import { approveColumnMappingStep } from "../index";
import { createStateHarness } from "../../../shared/testUtils/stateHarness";
import type { MappingResults } from "../../../shared/schemas/mappingSchema";

const makeMapping = (
  confidence: number,
  title = "Name",
): MappingResults[number] => ({
  templateColumn: { title, required: true },
  csvHeader: title.toLowerCase(),
  confidence,
});

const STARTED_AT = "2026-01-01T00:00:00.000Z";

const runExecute = async (params: {
  inputData: {
    mappingResults: MappingResults;
    templateColumns?: Array<MappingResults[number]["templateColumn"]>;
    headerRow?: string[];
  };
  resumeData?: unknown;
  suspend?: (payload: unknown) => unknown;
  bail?: (payload: unknown) => unknown;
}) => {
  const harness = createStateHarness({
    startedAt: STARTED_AT,
    totalTemplateColumns: 2,
    runMetrics: {
      cellValidationCounts: { autoFixedCount: 1, needsReviewCount: 0 },
    },
  });
  const result = await (approveColumnMappingStep as any).execute({
    suspend: () => {},
    bail: () => {},
    state: harness.state,
    setState: harness.setState,
    ...params,
  });

  return { result, harness };
};

describe("approveColumnMappingStep", () => {
  beforeEach(() => mockRecordMetrics.mockClear());

  describe("without resumeData", () => {
    it("returns approvedMappings without suspending when all mappings are fully confident", async () => {
      const mappings = [makeMapping(1), makeMapping(1, "Email")];
      const suspend = mock(() => {});

      const { result, harness } = await runExecute({
        inputData: { mappingResults: mappings },
        suspend,
      });

      expect(suspend).not.toHaveBeenCalled();
      expect(result).toEqual({ approvedMappings: mappings });
      expect(harness.state.runMetrics).toEqual({
        cellValidationCounts: { autoFixedCount: 1, needsReviewCount: 0 },
        approveMappingHitl: { suspended: false, revisionCount: 0 },
      });
      expect(harness.state.startedAt).toBe(STARTED_AT);
    });

    it("auto-approves when only an optional column is unmapped", async () => {
      const mappings: MappingResults = [
        makeMapping(1),
        {
          templateColumn: { title: "Phone", required: false },
          csvHeader: undefined,
          confidence: 0,
        },
      ];
      const suspend = mock(() => {});

      const { result } = await runExecute({
        inputData: { mappingResults: mappings },
        suspend,
      });

      expect(suspend).not.toHaveBeenCalled();
      expect(result.approvedMappings).toEqual(mappings);
    });

    it("suspends when a required column is unmapped", async () => {
      const mappings: MappingResults = [
        makeMapping(1),
        {
          templateColumn: { title: "Phone", required: true },
          csvHeader: undefined,
          confidence: 0,
        },
      ];
      const suspend = mock(() => {});

      await runExecute({ inputData: { mappingResults: mappings }, suspend });

      expect(suspend).toHaveBeenCalledWith({ mappingResults: mappings });
    });

    it("suspends with mappingResults when not all mappings are fully confident", async () => {
      const mappings = [makeMapping(1), makeMapping(0.8, "Email")];
      const suspend = mock(() => {});

      await runExecute({
        inputData: { mappingResults: mappings },
        suspend,
      });

      expect(suspend).toHaveBeenCalledWith({ mappingResults: mappings });
    });

    it("suspends when all mappings have confidence 0", async () => {
      const mappings = [makeMapping(0), makeMapping(0, "Email")];
      const suspend = mock(() => {});

      await runExecute({
        inputData: { mappingResults: mappings },
        suspend,
      });

      expect(suspend).toHaveBeenCalledWith({ mappingResults: mappings });
    });
  });

  describe("with resumeData", () => {
    it("bails with the aborted variant on abort action", async () => {
      const bail = mock(() => {});

      await runExecute({
        inputData: {
          mappingResults: [makeMapping(0.8)],
        },
        resumeData: { action: "abort" },
        bail,
      });

      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
      expect(mockRecordMetrics).toHaveBeenCalledWith(
        expect.objectContaining({
          startedAt: STARTED_AT,
          totalTemplateColumns: 2,
          runMetrics: {
            cellValidationCounts: { autoFixedCount: 1, needsReviewCount: 0 },
            approveMappingHitl: { suspended: true, revisionCount: 0 },
          },
        }),
      );

      expect(bail).toHaveBeenCalledWith({
        status: "aborted",
        abortedAt: "column-mapping",
        reason: "User aborted column mapping",
        metricsFileKey: expect.any(String),
        metricsFilePath: expect.any(String),
      });
    });

    const columns = [
      { title: "Name", required: true },
      { title: "Email", required: true },
    ];
    const headerRow = ["name", "email", "other"];
    const reviseInput = (mappingResults: MappingResults) => ({
      mappingResults,
      templateColumns: columns,
      headerRow,
    });

    it("applies corrections over the proposal with confidence 1 and keeps untouched mappings", async () => {
      const proposed = [
        { templateColumn: columns[0]!, csvHeader: "name", confidence: 0.6 },
        { templateColumn: columns[1]!, csvHeader: undefined, confidence: 0 },
      ];
      const suspend = mock(() => {});

      const { result, harness } = await runExecute({
        inputData: reviseInput(proposed),
        resumeData: {
          action: "revise",
          correctedMappings: [
            { templateColumnTitle: "Email", csvHeader: "email" },
          ],
        },
        suspend,
      });

      expect(suspend).not.toHaveBeenCalled();
      expect(result).toEqual({
        approvedMappings: [
          { templateColumn: columns[0], csvHeader: "name", confidence: 0.6 },
          { templateColumn: columns[1], csvHeader: "email", confidence: 1 },
        ],
      });
      expect(harness.state.runMetrics.approveMappingHitl).toEqual({
        suspended: true,
        revisionCount: 1,
      });
    });

    it("allows unmapping a column with a null csvHeader", async () => {
      const { result } = await runExecute({
        inputData: reviseInput([makeMapping(0.5, "Name")]),
        resumeData: {
          action: "revise",
          correctedMappings: [{ templateColumnTitle: "Name", csvHeader: null }],
        },
      });

      expect(result.approvedMappings[0]).toEqual({
        templateColumn: columns[0],
        csvHeader: undefined,
        confidence: 1,
      });
    });

    it("rebuilds templateColumn from the template, ignoring injected columns", async () => {
      const { result } = await runExecute({
        inputData: reviseInput([makeMapping(0.5, "Name")]),
        resumeData: {
          action: "revise",
          correctedMappings: [
            {
              templateColumnTitle: "Name",
              csvHeader: "other",
              templateColumn: {
                title: "Name",
                required: false,
                validators: [{ type: "regex", pattern: ".*" }],
              },
            },
          ],
        },
      });

      expect(result.approvedMappings[0].templateColumn).toEqual(columns[0]);
    });

    it.each([
      [
        "unknown templateColumnTitle",
        [{ templateColumnTitle: "Evil", csvHeader: "name" }],
        "Unknown template column",
      ],
      [
        "csvHeader not in headerRow",
        [{ templateColumnTitle: "Name", csvHeader: "ghost" }],
        "not found in file",
      ],
      [
        "duplicate templateColumnTitle",
        [
          { templateColumnTitle: "Name", csvHeader: "name" },
          { templateColumnTitle: "Name", csvHeader: "other" },
        ],
        "Duplicate entry",
      ],
      [
        "same csvHeader assigned twice",
        [
          { templateColumnTitle: "Name", csvHeader: "other" },
          { templateColumnTitle: "Email", csvHeader: "other" },
        ],
        "assigned to both",
      ],
      [
        "csvHeader colliding with an untouched proposed mapping",
        [{ templateColumnTitle: "Email", csvHeader: "name" }],
        "assigned to both",
      ],
    ])("bails and records metrics on %s", async (_label, corrections, text) => {
      const bail = mock(() => {});

      await runExecute({
        inputData: {
          ...reviseInput([makeMapping(0.5, "Name")]),
        },
        resumeData: { action: "revise", correctedMappings: corrections },
        bail,
      });

      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
      expect(bail).toHaveBeenCalledWith({
        status: "failed",
        failedAt: "approve-column-mapping",
        reason: expect.stringContaining(text),
        metricsFileKey: expect.any(String),
        metricsFilePath: expect.any(String),
      });
    });

    it("returns approvedMappings from inputData on approve action", async () => {
      const mappings = [makeMapping(0.8), makeMapping(1, "Email")];

      const { result, harness } = await runExecute({
        inputData: { mappingResults: mappings },
        resumeData: { action: "approve" },
      });

      expect(result).toEqual({ approvedMappings: mappings });
      expect(harness.state.runMetrics.approveMappingHitl).toEqual({
        suspended: true,
        revisionCount: 0,
      });
    });
  });
});
