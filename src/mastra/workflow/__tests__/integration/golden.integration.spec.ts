import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { copyFile, readFile } from "fs/promises";
import { join } from "path";
import products from "../../../../../samples/templates/products.json";
import {
  cellFixProposal,
  createScriptedModel,
  mappingProposal,
  type ScriptedModel,
} from "../../shared/testUtils/scriptedModel";
import {
  createTempStores,
  type TempStores,
} from "../../shared/testUtils/tempStores";

let scripted: ScriptedModel = createScriptedModel();

mock.module("../../../models", () => ({
  DEFAULT_MODEL_ID: "mock",
  getModel: () => scripted.model,
}));

import {
  getSuspendedStep,
  parseOutput,
  resumeStep,
  startRun,
} from "../../shared/testUtils/workflowHarness";
import { templateSchema } from "../../shared/schemas/templateSchema";

const sampleCsvPath = join(
  import.meta.dir,
  "../../../../../samples/products.csv",
);
const expectedCsvPath = join(
  import.meta.dir,
  "../fixtures/products.expected.csv",
);

describe("golden run on samples/products.csv", () => {
  let stores: TempStores;

  beforeEach(() => {
    stores = createTempStores();
  });

  afterEach(() => stores.cleanup());

  it("produces the expected CSV after both reviews are approved", async () => {
    await copyFile(sampleCsvPath, join(stores.inputDir, "products.csv"));
    scripted = createScriptedModel([
      mappingProposal([
        {
          csvHeader: "Price (retail)",
          templateColumnTitle: "price",
          confidence: 0.95,
        },
        {
          csvHeader: "Supplier Notes",
          templateColumnTitle: null,
          confidence: 0.9,
        },
      ]),
      cellFixProposal([
        { columnTitle: "price", rowIndex: 3, proposedValue: null },
        { columnTitle: "sku", rowIndex: 3, proposedValue: "WGT-004" },
      ]),
    ]);

    const started = await startRun({
      fileKey: "products.csv",
      template: templateSchema.parse(products),
    });
    const mappingStep = getSuspendedStep(started.result);
    expect(mappingStep.stepId).toBe("approve-column-mapping-step");
    const fixStep = getSuspendedStep(
      await resumeStep(started.run, mappingStep.stepId, { action: "approve" }),
    );
    expect(fixStep.stepId).toBe("approve-cell-values-fixes-step");
    const output = parseOutput(
      await resumeStep(started.run, fixStep.stepId, { action: "approve" }),
    );

    expect(output.status).toBe("completed");
    if (output.status !== "completed") return;
    expect(await readFile(output.outputFilePath, "utf-8")).toBe(
      await readFile(expectedCsvPath, "utf-8"),
    );
    expect(
      output.autoFixed.map((fix) => [fix.originalValue, fix.fixedValue]),
    ).toEqual([
      ["  Widget   B ", "Widget B"],
      ["$9.99", "9.99"],
      ["wgt-001", "WGT-001"],
      [" WGT-002 ", "WGT-002"],
      ["200 units", "200"],
      ["usd", "USD"],
      ["gbp", "GBP"],
    ]);
    expect(output.appliedFixes).toMatchObject([
      {
        rowIndex: 3,
        columnTitle: "sku",
        originalValue: "WGT-4",
        fixedValue: "WGT-004",
      },
    ]);
    expect(output.unresolved).toMatchObject([
      { rowIndex: 3, columnTitle: "price", originalValue: "abc" },
    ]);
    expect(scripted.callCount()).toBe(2);
  });
});
