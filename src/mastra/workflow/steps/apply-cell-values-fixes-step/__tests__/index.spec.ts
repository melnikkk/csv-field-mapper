import { afterAll, describe, it, expect } from "bun:test";
import { applyCellValuesFixesStep } from "../index";
import { CellValueValidationStatus } from "../../validate-cell-values-step/constants";
import { readFile, writeFile } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import { createTempStores } from "../../../shared/testUtils/tempStores";
import type { CellValidationResult } from "../../../shared/schemas/validationSchema";

const stores = createTempStores();

afterAll(stores.cleanup);

const readOutput = (key: string): Promise<string> =>
  readFile(join(stores.outputDir, key), "utf-8");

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

const writeTempCsv = async (content: string): Promise<string> => {
  const key = `input-${randomUUID()}.csv`;
  await writeFile(join(stores.outputDir, key), content, "utf-8");
  return key;
};

const runExecute = (inputData: {
  approvedFixes: CellValidationResult[];
  autoFixed: CellValidationResult[];
  approvedMappings: unknown[];
  validatedFileKey: string;
}) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (applyCellValuesFixesStep as any).execute({ inputData });

describe("applyCellValuesFixesStep", () => {
  it("writes a final file even when there are no fixes to apply", async () => {
    const validatedFileKey = await writeTempCsv("Name,Age\nok,25\n");
    const result = await runExecute({
      approvedFixes: [],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey,
    });

    expect(result.outputFileKey).toMatch(/^csv-mapper-final-/);
    expect(result.appliedFixes).toEqual([]);
    expect(await readOutput(result.outputFileKey)).toBe("Name,Age\r\nok,25");
  });

  it("reports fixes without a value as unresolved and keeps the original", async () => {
    const validatedFileKey = await writeTempCsv("Name,Age\nbad,25\n");
    const unresolvedFix = makeFix({ fixedValue: undefined });
    const result = await runExecute({
      approvedFixes: [unresolvedFix],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey,
    });

    expect(result.outputFileKey).toMatch(/^csv-mapper-final-/);
    expect(result.appliedFixes).toEqual([]);
    expect(result.unresolved).toEqual([unresolvedFix]);
    expect(await readOutput(result.outputFileKey)).toContain("bad,25");
  });

  it("writes a new CSV file with the fixed value applied", async () => {
    const inputPath = await writeTempCsv("Name,Age\nbad,25\n");
    const { outputFileKey } = await runExecute({
      approvedFixes: [
        makeFix({ rowIndex: 0, columnTitle: "Name", fixedValue: "fixed" }),
      ],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey: inputPath,
    });

    const output = await readOutput(outputFileKey);
    expect(output).toContain("fixed");
    expect(output).not.toContain("bad");
  });

  it("keeps the validated file and can be re-run with the same input", async () => {
    const inputPath = await writeTempCsv("Name,Age\nbad,25\n");
    await runExecute({
      approvedFixes: [
        makeFix({ rowIndex: 0, columnTitle: "Name", fixedValue: "fixed" }),
      ],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey: inputPath,
    });

    const exists = await readOutput(inputPath)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(true);

    const rerun = await runExecute({
      approvedFixes: [
        makeFix({ rowIndex: 0, columnTitle: "Name", fixedValue: "fixed" }),
      ],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey: inputPath,
    });

    expect(await readOutput(rerun.outputFileKey)).toContain("fixed");
  });

  it("applies the fix only to the targeted row, leaving other rows unchanged", async () => {
    const inputPath = await writeTempCsv("Name,Age\nrow0,25\nrow1,30\n");
    const { outputFileKey } = await runExecute({
      approvedFixes: [
        makeFix({ rowIndex: 1, columnTitle: "Name", fixedValue: "fixed1" }),
      ],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey: inputPath,
    });

    const output = await readOutput(outputFileKey);
    expect(output).toContain("row0");
    expect(output).toContain("fixed1");
    expect(output).not.toContain("row1");
  });

  it("leaves other columns unchanged when applying a fix", async () => {
    const inputPath = await writeTempCsv("Name,Age\nbad,25\n");
    const { outputFileKey } = await runExecute({
      approvedFixes: [
        makeFix({ rowIndex: 0, columnTitle: "Name", fixedValue: "fixed" }),
      ],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey: inputPath,
    });

    const output = await readOutput(outputFileKey);
    expect(output).toContain("25");
  });

  it("silently skips a fix whose rowIndex is out of bounds", async () => {
    const inputPath = await writeTempCsv("Name,Age\nrow0,25\n");
    const { outputFileKey } = await runExecute({
      approvedFixes: [
        makeFix({ rowIndex: 99, columnTitle: "Name", fixedValue: "oob" }),
      ],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey: inputPath,
    });

    const output = await readOutput(outputFileKey);
    expect(output).toContain("row0");
    expect(output).not.toContain("oob");
  });

  it("ignores fixes that reference an unknown column name", async () => {
    const inputPath = await writeTempCsv("Name,Age\nbad,25\n");
    const { outputFileKey } = await runExecute({
      approvedFixes: [
        makeFix({ columnTitle: "DoesNotExist", fixedValue: "irrelevant" }),
      ],
      autoFixed: [],
      approvedMappings: [],
      validatedFileKey: inputPath,
    });

    const output = await readOutput(outputFileKey);
    expect(output).toContain("bad");
  });
});
