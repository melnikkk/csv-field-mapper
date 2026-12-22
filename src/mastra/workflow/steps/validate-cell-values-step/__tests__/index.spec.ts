import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { access, writeFile, readFile } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import Papa from "papaparse";
import { validateCellValuesStep } from "../";
import { CellValueValidationStatus } from "../constants";
import { createStateHarness } from "../../../shared/testUtils/stateHarness";
import { createTempStores } from "../../../shared/testUtils/tempStores";

const stores = createTempStores();

afterAll(stores.cleanup);

type StepOutput = {
  validatedFileKey: string;
  autoFixed: Array<{
    rowIndex: number;
    columnTitle: string;
    originalValue: string;
    fixedValue?: string;
    status: string;
    failedRules: Array<string>;
  }>;
  needsReview: Array<{
    rowIndex: number;
    columnTitle: string;
    originalValue: string;
    status: string;
    failedRules: Array<string>;
  }>;
};

async function createInputFile(rows: Array<Array<string>>): Promise<string> {
  const fileKey = `test-validate-input-${randomUUID()}.csv`;
  await writeFile(join(stores.outputDir, fileKey), Papa.unparse(rows), "utf-8");

  return fileKey;
}

async function parseOutputFile(fileKey: string): Promise<Array<Array<string>>> {
  const content = await readFile(join(stores.outputDir, fileKey), "utf-8");

  const { data } = Papa.parse<Array<string>>(content, {
    header: false,
    skipEmptyLines: true,
  });
  return data;
}

function runStep(inputData: {
  mappedFileKey: string;
  templateColumns: Array<Record<string, unknown>>;
}): Promise<StepOutput> {
  const harness = createStateHarness();

  return validateCellValuesStep.execute({
    inputData,
    state: harness.state,
    setState: harness.setState,
    bail: (reason: unknown) => reason,
  } as any) as Promise<StepOutput>;
}

describe("validateCellValuesStep", () => {
  describe("columns with no validators", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([
        ["Name", "Price"],
        ["Widget A", "9.99"],
      ]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          { title: "Name", required: true },
          { title: "Price", required: true },
        ],
      });
    });

    it("produces no autoFixed entries", () => {
      expect(result.autoFixed).toHaveLength(0);
    });

    it("produces no needsReview entries", () => {
      expect(result.needsReview).toHaveLength(0);
    });

    it("output file has unchanged content", async () => {
      const data = await parseOutputFile(result.validatedFileKey);
      expect(data[0]).toEqual(["Name", "Price"]);
      expect(data[1]).toEqual(["Widget A", "9.99"]);
    });
  });

  describe("empty values", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([
        ["Email", "Qty"],
        ["", ""],
      ]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          { title: "Email", required: false, validators: [{ type: "email" }] },
          { title: "Qty", required: true, validators: [{ type: "numeric" }] },
        ],
      });
    });

    it("passes the empty optional email and fails the empty required numeric", () => {
      expect(result.needsReview).toHaveLength(1);
      expect(result.needsReview[0]).toMatchObject({
        columnTitle: "Qty",
        failedRules: ["Value is required"],
      });
    });
  });

  describe("valid cells", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([
        ["Email"],
        ["alice@example.com"],
        ["bob@example.com"],
      ]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          { title: "Email", required: true, validators: [{ type: "email" }] },
        ],
      });
    });

    it("produces no autoFixed entries", () => {
      expect(result.autoFixed).toHaveLength(0);
    });

    it("produces no needsReview entries", () => {
      expect(result.needsReview).toHaveLength(0);
    });
  });

  describe("invalid cell with no fixer", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([
        ["Email"],
        ["not-an-email"],
        ["valid@example.com"],
      ]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          { title: "Email", required: true, validators: [{ type: "email" }] },
        ],
      });
    });

    it("adds the invalid cell to needsReview", () => {
      expect(result.needsReview).toHaveLength(1);
      expect(result.needsReview[0]).toMatchObject({
        rowIndex: 0,
        columnTitle: "Email",
        originalValue: "not-an-email",
        status: CellValueValidationStatus.NEEDS_REVIEW,
      });
    });

    it("does not flag valid cells", () => {
      expect(
        result.needsReview.every(
          (c) => c.originalValue !== "valid@example.com",
        ),
      ).toBe(true);
    });

    it("produces no autoFixed entries", () => {
      expect(result.autoFixed).toHaveLength(0);
    });

    it("output file preserves the original invalid value unchanged", async () => {
      const data = await parseOutputFile(result.validatedFileKey);
      expect(data[1][0]).toBe("not-an-email");
    });
  });

  describe("auto-fix resolves violation", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([
        ["Status"],
        ["  ACTIVE  "],
        ["inactive"],
      ]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          {
            title: "Status",
            required: true,
            validators: [{ type: "enum", values: ["active", "inactive"] }],
            fixerStrategy: "trimAndLower",
          },
        ],
      });
    });

    it("adds the fixable cell to autoFixed with the corrected value", () => {
      expect(result.autoFixed).toHaveLength(1);
      expect(result.autoFixed[0]).toMatchObject({
        rowIndex: 0,
        columnTitle: "Status",
        originalValue: "  ACTIVE  ",
        fixedValue: "active",
        status: CellValueValidationStatus.AUTO_FIXED,
      });
    });

    it("does not add auto-fixed cells to needsReview", () => {
      expect(result.needsReview).toHaveLength(0);
    });

    it("output file contains the fixed value", async () => {
      const data = await parseOutputFile(result.validatedFileKey);
      expect(data[1][0]).toBe("active");
    });

    it("output file preserves already-valid values", async () => {
      const data = await parseOutputFile(result.validatedFileKey);
      expect(data[2][0]).toBe("inactive");
    });
  });

  describe("auto-fix does not resolve violation", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([["Status"], ["  UNKNOWN  "]]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          {
            title: "Status",
            required: true,
            validators: [{ type: "enum", values: ["active", "inactive"] }],
            fixerStrategy: "trimAndLower",
          },
        ],
      });
    });

    it("adds the cell to needsReview", () => {
      expect(result.needsReview).toHaveLength(1);
      expect(result.needsReview[0]).toMatchObject({
        rowIndex: 0,
        columnTitle: "Status",
        originalValue: "  UNKNOWN  ",
        status: CellValueValidationStatus.NEEDS_REVIEW,
      });
    });

    it("produces no autoFixed entries", () => {
      expect(result.autoFixed).toHaveLength(0);
    });

    it("output file preserves the original value", async () => {
      const data = await parseOutputFile(result.validatedFileKey);
      expect(data[1][0]).toBe("  UNKNOWN  ");
    });
  });

  describe("multiple validator rules", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([["Code"], ["ab"]]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          {
            title: "Code",
            required: true,
            validators: [
              { type: "minLength", min: 3 },
              {
                type: "regex",
                pattern: "^[A-Z]",
                message: "Must start with uppercase",
              },
            ],
          },
        ],
      });
    });

    it("collects all failed rules without short-circuiting", () => {
      expect(result.needsReview[0].failedRules).toHaveLength(2);
    });
  });

  describe("fixer on already-valid values", () => {
    let result: StepOutput;

    beforeAll(async () => {
      const inputPath = await createInputFile([
        ["Name", "Note", "Qty", "Code"],
        ["  Widget   B ", "  keep me  ", "1e3", "  ab  "],
        ["Widget C", "", "5", "abcd"],
      ]);
      result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          {
            title: "Name",
            required: true,
            validators: [{ type: "maxLength", max: 100 }],
            fixerStrategy: "normalizeWhitespace",
          },
          { title: "Note", required: false, fixerStrategy: "trim" },
          {
            title: "Qty",
            required: true,
            validators: [{ type: "numeric", min: 0 }],
            fixerStrategy: "stripNonNumeric",
          },
          {
            title: "Code",
            required: true,
            validators: [{ type: "minLength", min: 4 }],
            fixerStrategy: "trim",
          },
        ],
      });
    });

    it("records normalizations with no failed rules", () => {
      expect(result.autoFixed).toMatchObject([
        { columnTitle: "Name", fixedValue: "Widget B", failedRules: [] },
        { columnTitle: "Note", fixedValue: "keep me", failedRules: [] },
      ]);
      expect(result.needsReview).toEqual([]);
    });

    it("writes normalized values and keeps a value the fixer would break", async () => {
      const data = await parseOutputFile(result.validatedFileKey);
      expect(data[1]).toEqual(["Widget B", "keep me", "1e3", "  ab  "]);
      expect(data[2]).toEqual(["Widget C", "", "5", "abcd"]);
    });
  });

  describe("stripNonNumeric without a single number", () => {
    it("sends an invalid value to review and keeps a valid one", async () => {
      const inputPath = await createInputFile([
        ["Price", "Ref"],
        ["abc", "n/a"],
      ]);
      const result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          {
            title: "Price",
            required: false,
            validators: [{ type: "numeric" }],
            fixerStrategy: "stripNonNumeric",
          },
          { title: "Ref", required: false, fixerStrategy: "stripNonNumeric" },
        ],
      });

      expect(result.autoFixed).toEqual([]);
      expect(result.needsReview).toMatchObject([
        { columnTitle: "Price", originalValue: "abc" },
      ]);
      expect((await parseOutputFile(result.validatedFileKey))[1]).toEqual([
        "abc",
        "n/a",
      ]);
    });
  });

  describe("stripNonNumeric and commas", () => {
    const run = async (values: Array<string>) => {
      const inputPath = await createInputFile([
        ["Price"],
        ...values.map((value) => [value]),
      ]);

      return runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          {
            title: "Price",
            required: true,
            validators: [{ type: "numeric", min: 0 }],
            fixerStrategy: "stripNonNumeric",
          },
        ],
      });
    };

    it("removes thousands separators", async () => {
      const result = await run(["$1,234.56", "1,234,567 units", "$1,234"]);

      expect(result.autoFixed.map((cell) => cell.fixedValue)).toEqual([
        "1234.56",
        "1234567",
        "1234",
      ]);
      expect(result.needsReview).toEqual([]);
    });

    it("sends ambiguous commas to review", async () => {
      const values = [
        "1,5",
        "$9,99",
        "1.234,56",
        "0,500",
        "1 234,56",
        "1,2345",
        "12,34,567",
      ];
      const result = await run(values);

      expect(result.autoFixed).toEqual([]);
      expect(result.needsReview.map((cell) => cell.originalValue)).toEqual(
        values,
      );
    });
  });

  describe("required column without validators", () => {
    it("sends empty and blank cells to review", async () => {
      const inputPath = await createInputFile([
        ["Name", "Note", "Code"],
        ["", "", "   "],
        ["Widget", "", "A1"],
      ]);
      const result = await runStep({
        mappedFileKey: inputPath,
        templateColumns: [
          { title: "Name", required: true },
          { title: "Note", required: false },
          { title: "Code", required: true, fixerStrategy: "trim" },
        ],
      });

      expect(result.needsReview).toMatchObject([
        {
          rowIndex: 0,
          columnTitle: "Name",
          failedRules: ["Value is required"],
        },
        {
          rowIndex: 0,
          columnTitle: "Code",
          originalValue: "   ",
          failedRules: ["Value is required"],
        },
      ]);
      expect(result.autoFixed).toEqual([]);
    });
  });

  describe("workflow state", () => {
    it("merges cell validation counts into runMetrics without dropping other state", async () => {
      const inputPath = await createInputFile([["Code"], ["abc"], ["ABC"]]);
      const harness = createStateHarness({
        startedAt: "2026-01-01T00:00:00.000Z",
        totalTemplateColumns: 4,
        runMetrics: {
          approveMappingHitl: { suspended: true, revisionCount: 1 },
        },
      });

      await validateCellValuesStep.execute({
        inputData: {
          mappedFileKey: inputPath,
          templateColumns: [
            {
              title: "Code",
              required: true,
              validators: [{ type: "regex", pattern: "^[A-Z]+$" }],
            },
          ],
        },
        state: harness.state,
        setState: harness.setState,
      } as any);

      expect(harness.state).toEqual({
        startedAt: "2026-01-01T00:00:00.000Z",
        totalTemplateColumns: 4,
        runMetrics: {
          approveMappingHitl: { suspended: true, revisionCount: 1 },
          cellValidationCounts: { autoFixedCount: 0, needsReviewCount: 1 },
        },
      });
    });
  });

  describe("retry safety", () => {
    it("keeps mappedFileKey so the step can be re-run with the same input", async () => {
      const inputPath = await createInputFile([["Name"], ["Widget"]]);
      const input = {
        mappedFileKey: inputPath,
        templateColumns: [{ title: "Name", required: true }],
      };

      const first = await runStep(input);
      const second = await runStep(input);

      await access(join(stores.outputDir, inputPath));
      expect(await parseOutputFile(second.validatedFileKey)).toEqual(
        await parseOutputFile(first.validatedFileKey),
      );
    });
  });
});
