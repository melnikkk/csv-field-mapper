import { describe, it, expect, mock, beforeEach } from "bun:test";
import { access, mkdtemp, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";

const filesExistWhenRecorded: boolean[] = [];
let recordedFilePath = "";
const mockRecordMetrics = mock(async (input: { outputFilePath?: string }) => {
  recordedFilePath = input.outputFilePath ?? "";
  filesExistWhenRecorded.push(
    await access(recordedFilePath).then(
      () => true,
      () => false,
    ),
  );
  return "/mock/metrics.json";
});

mock.module("../../../../metrics/record", () => ({
  recordMetrics: mockRecordMetrics,
}));

import { approveCellValuesFixesStep } from "../index";
import { CellValueValidationStatus } from "../../validate-cell-values-step/constants";
import type { CellValidationResult } from "../../../shared/schemas/validationSchema";
import { createStateHarness } from "../../../shared/testUtils/stateHarness";

const makeFix = (
  overrides?: Partial<CellValidationResult>,
): CellValidationResult => ({
  rowIndex: 0,
  columnTitle: "Name",
  originalValue: "bad",
  fixedValue: "good",
  status: CellValueValidationStatus.AUTO_FIXED,
  failedRules: [],
  ...overrides,
});

const STARTED_AT = "2026-01-01T00:00:00.000Z";

const runExecute = async (params: {
  inputData: {
    proposedFixes: CellValidationResult[];
    autoFixed: CellValidationResult[];
    approvedMappings: unknown[];
    templateColumns?: unknown[];
    validatedFilePath: string;
  };
  resumeData?: unknown;
  suspend?: (payload: unknown) => unknown;
  bail?: (payload: unknown) => unknown;
  getStepResult?: (step: unknown) => unknown;
}) => {
  const harness = createStateHarness({
    startedAt: STARTED_AT,
    totalTemplateColumns: 2,
    runMetrics: {
      cellValidationCounts: { autoFixedCount: 0, needsReviewCount: 1 },
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await (approveCellValuesFixesStep as any).execute({
    suspend: () => {},
    bail: () => {},
    getStepResult: () => undefined,
    state: harness.state,
    setState: harness.setState,
    ...params,
  });

  return { result, harness };
};

describe("approveCellValuesFixesStep", () => {
  beforeEach(() => mockRecordMetrics.mockClear());

  describe("without resumeData", () => {
    it("returns empty approvedFixes without suspending when proposedFixes is empty", async () => {
      const suspend = mock(() => {});

      const { result, harness } = await runExecute({
        inputData: {
          proposedFixes: [],
          autoFixed: [],
          approvedMappings: [],
          validatedFilePath: "/tmp/test.csv",
        },
        suspend,
      });

      expect(suspend).not.toHaveBeenCalled();
      expect(result).toEqual({
        approvedFixes: [],
        autoFixed: [],
        approvedMappings: [],
        validatedFilePath: "/tmp/test.csv",
      });
      expect(harness.state.runMetrics).toEqual({
        cellValidationCounts: { autoFixedCount: 0, needsReviewCount: 1 },
        approveCellFixesHitl: { suspended: false },
      });
    });

    it("suspends with proposedFixes and autoFixed when there are fixes to review", async () => {
      const fixes = [makeFix()];
      const autoFixed = [makeFix({ fixedValue: "auto" })];
      const suspend = mock(() => {});

      await runExecute({
        inputData: {
          proposedFixes: fixes,
          autoFixed,
          approvedMappings: [],
          validatedFilePath: "/tmp/test.csv",
        },
        suspend,
      });

      expect(suspend).toHaveBeenCalledWith({ proposedFixes: fixes, autoFixed });
    });
  });

  describe("with resumeData", () => {
    it("bails with undefined outputFilePath and reason on abort action", async () => {
      const bail = mock(() => {});

      await runExecute({
        inputData: {
          proposedFixes: [makeFix()],
          autoFixed: [],
          approvedMappings: [],
          validatedFilePath: "/tmp/test.csv",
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
            cellValidationCounts: { autoFixedCount: 0, needsReviewCount: 1 },
            approveCellFixesHitl: { suspended: true },
          },
        }),
      );

      expect(bail).toHaveBeenCalledWith({
        outputFilePath: undefined,
        reason: expect.any(String),
      });
    });

    it("records metrics first, then deletes the validated and mapped files", async () => {
      const dir = await mkdtemp(join(tmpdir(), "approve-abort-"));
      const validatedFilePath = join(dir, "validated.csv");
      const mappedFilePath = join(dir, "mapped.csv");
      await writeFile(validatedFilePath, "a\n1");
      await writeFile(mappedFilePath, "a\n1");
      filesExistWhenRecorded.length = 0;

      await runExecute({
        inputData: {
          proposedFixes: [makeFix()],
          autoFixed: [],
          approvedMappings: [],
          validatedFilePath,
        },
        resumeData: { action: "abort" },
        getStepResult: () => ({ mappedFilePath }),
      });

      expect(recordedFilePath).toBe(validatedFilePath);
      expect(filesExistWhenRecorded).toEqual([true]);
      await expect(access(validatedFilePath)).rejects.toThrow();
      await expect(access(mappedFilePath)).rejects.toThrow();
    });

    it("returns proposedFixes as approvedFixes on approve action", async () => {
      const fixes = [makeFix()];

      const { result, harness } = await runExecute({
        inputData: {
          proposedFixes: fixes,
          autoFixed: [],
          approvedMappings: [],
          validatedFilePath: "/tmp/test.csv",
        },
        resumeData: { action: "approve" },
      });

      expect(result).toEqual({
        approvedFixes: fixes,
        autoFixed: [],
        approvedMappings: [],
        validatedFilePath: "/tmp/test.csv",
      });
      expect(harness.state.runMetrics.approveCellFixesHitl).toEqual({
        suspended: true,
      });
    });

    const templateColumns = [
      {
        title: "Name",
        required: true,
        validators: [{ type: "minLength", min: 3 }],
      },
      { title: "Note", required: false },
    ];
    const reviseInput = (proposedFixes: CellValidationResult[]) => ({
      proposedFixes,
      autoFixed: [],
      approvedMappings: [],
      templateColumns,
      validatedFilePath: "/tmp/test.csv",
    });

    it("applies human values to matching proposals and keeps untouched ones", async () => {
      const proposed = [
        makeFix({ rowIndex: 0, fixedValue: "llm0" }),
        makeFix({ rowIndex: 1, fixedValue: "llm1" }),
      ];

      const { result, harness } = await runExecute({
        inputData: reviseInput(proposed),
        resumeData: {
          action: "revise",
          correctedFixes: [
            { rowIndex: 1, columnTitle: "Name", fixedValue: "human" },
          ],
        },
      });

      expect(result).toEqual({
        approvedFixes: [proposed[0], { ...proposed[1], fixedValue: "human" }],
        autoFixed: [],
        approvedMappings: [],
        validatedFilePath: "/tmp/test.csv",
      });
      expect(harness.state.runMetrics.approveCellFixesHitl).toEqual({
        suspended: true,
      });
    });

    it("ignores injected fields beyond the corrected value", async () => {
      const proposed = [makeFix()];

      const { result } = await runExecute({
        inputData: reviseInput(proposed),
        resumeData: {
          action: "revise",
          correctedFixes: [
            {
              rowIndex: 0,
              columnTitle: "Name",
              fixedValue: "human",
              originalValue: "forged",
              failedRules: ["x"],
            },
          ],
        },
      });

      expect(result.approvedFixes).toEqual([
        { ...proposed[0], fixedValue: "human" },
      ]);
    });

    it("accepts an empty value for an optional column without validators", async () => {
      const proposed = [makeFix({ columnTitle: "Note" })];

      const { result } = await runExecute({
        inputData: reviseInput(proposed),
        resumeData: {
          action: "revise",
          correctedFixes: [
            { rowIndex: 0, columnTitle: "Note", fixedValue: "" },
          ],
        },
      });

      expect(result.approvedFixes[0].fixedValue).toBe("");
    });

    it.each([
      [
        "cell not in proposedFixes (row)",
        { rowIndex: 5, columnTitle: "Name", fixedValue: "valid" },
        "not in proposed fixes",
      ],
      [
        "cell not in proposedFixes (column)",
        { rowIndex: 0, columnTitle: "Note", fixedValue: "valid" },
        "not in proposed fixes",
      ],
      [
        "value failing validators",
        { rowIndex: 0, columnTitle: "Name", fixedValue: "ab" },
        "Invalid value",
      ],
      [
        "empty value for a required column",
        { rowIndex: 0, columnTitle: "Name", fixedValue: "  " },
        "required",
      ],
    ])("bails and records metrics on %s", async (_label, correction, text) => {
      const bail = mock(() => {});

      await runExecute({
        inputData: {
          ...reviseInput([makeFix()]),
        },
        resumeData: { action: "revise", correctedFixes: [correction] },
        bail,
      });

      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
      expect(bail).toHaveBeenCalledWith({
        reason: expect.stringContaining(text),
      });
    });

    it("records metrics first, then deletes the validated and mapped files on a rejected revise", async () => {
      const dir = await mkdtemp(join(tmpdir(), "approve-revise-"));
      const validatedFilePath = join(dir, "validated.csv");
      const mappedFilePath = join(dir, "mapped.csv");
      await writeFile(validatedFilePath, "a\n1");
      await writeFile(mappedFilePath, "a\n1");
      filesExistWhenRecorded.length = 0;

      await runExecute({
        inputData: { ...reviseInput([makeFix()]), validatedFilePath },
        resumeData: {
          action: "revise",
          correctedFixes: [
            { rowIndex: 5, columnTitle: "Name", fixedValue: "valid" },
          ],
        },
        getStepResult: () => ({ mappedFilePath }),
      });

      expect(recordedFilePath).toBe(validatedFilePath);
      expect(filesExistWhenRecorded).toEqual([true]);
      await expect(access(validatedFilePath)).rejects.toThrow();
      await expect(access(mappedFilePath)).rejects.toThrow();
    });

    it("bails on duplicate corrections for the same cell", async () => {
      const bail = mock(() => {});
      const correction = {
        rowIndex: 0,
        columnTitle: "Name",
        fixedValue: "good",
      };

      await runExecute({
        inputData: reviseInput([makeFix()]),
        resumeData: {
          action: "revise",
          correctedFixes: [correction, correction],
        },
        bail,
      });

      expect(bail).toHaveBeenCalledWith({
        reason: expect.stringContaining("Duplicate"),
      });
    });
  });
});
