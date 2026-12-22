import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { readdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import {
  createScriptedModel,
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
  resumeStep,
  resumeUntilDone,
  startRun,
  parseOutput,
} from "../../shared/testUtils/workflowHarness";
import type { WorkflowInputData } from "../../shared/schemas/workflowInputSchema";

type Template = WorkflowInputData["template"];

const exactTemplate: Template = {
  maxFileSize: 1_000_000,
  columns: [
    { title: "Full Name", required: true },
    {
      title: "Email",
      required: true,
      validators: [{ type: "email" }],
    },
  ],
};

const plainTemplate: Template = {
  maxFileSize: 1_000_000,
  columns: [
    { title: "Full Name", required: true },
    { title: "Email", required: true },
  ],
};

const mappingProposal = (
  mappings: Array<{
    csvHeader: string;
    templateColumnTitle: string | null;
    confidence: number;
  }>,
): Record<string, unknown> => ({ mappings });

const cellFixProposal = (
  fixes: Array<{
    columnTitle: string;
    rowIndex: number;
    proposedValue: string | null;
  }>,
): Record<string, unknown> => ({ fixes });

describe("csvFieldMapperWorkflow integration", () => {
  let stores: TempStores;

  const writeInput = (name: string, content: string): Promise<void> =>
    writeFile(join(stores.inputDir, name), content, "utf-8");

  const outputFiles = async (): Promise<Array<string>> =>
    (await readdir(stores.outputDir)).sort();

  const expectOnlyMetrics = async (metricsFileKey: string): Promise<void> => {
    expect(await outputFiles()).toEqual([metricsFileKey]);
  };

  beforeEach(() => {
    stores = createTempStores();
    process.env.LLM_RETRY_BACKOFF_MS = "0";
    scripted = createScriptedModel();
  });

  afterEach(() => {
    delete process.env.LLM_RETRY_BACKOFF_MS;
    stores.cleanup();
  });

  it("completes with auto-approve and no LLM call for exact titles", async () => {
    await writeInput(
      "people.csv",
      "Full Name,Email\nAda,ada@example.com\nGrace,grace@example.com\n",
    );

    const { result } = await startRun({
      fileKey: "people.csv",
      template: exactTemplate,
    });

    const output = parseOutput(result);
    expect(output.status).toBe("completed");
    if (output.status !== "completed") return;

    expect(scripted.callCount()).toBe(0);
    expect(output.approvedMappings).toHaveLength(2);
    expect(output.appliedFixes).toEqual([]);
    expect(await readFile(output.outputFilePath, "utf-8")).toBe(
      "Full Name,Email\r\nAda,ada@example.com\r\nGrace,grace@example.com",
    );
    expect(await outputFiles()).toEqual(
      [output.outputFileKey, output.metricsFileKey].sort(),
    );
    expect(await readdir(stores.inputDir)).toEqual(["people.csv"]);
  });

  it("suspends for mapping then cell fixes and writes the approved fix", async () => {
    await writeInput("people.csv", "who,mail\nAda,not-an-email\n");
    scripted = createScriptedModel([
      mappingProposal([
        { csvHeader: "who", templateColumnTitle: "Full Name", confidence: 0.6 },
        { csvHeader: "mail", templateColumnTitle: "Email", confidence: 0.6 },
      ]),
      cellFixProposal([
        {
          columnTitle: "Email",
          rowIndex: 0,
          proposedValue: "ada@example.com",
        },
      ]),
    ]);

    const started = await startRun({
      fileKey: "people.csv",
      template: exactTemplate,
    });
    const mappingStep = getSuspendedStep(started.result);
    expect(mappingStep.stepId).toBe("approve-column-mapping-step");
    expect(scripted.callCount()).toBe(1);

    const afterMapping = await resumeStep(started.run, mappingStep.stepId, {
      action: "approve",
    });
    const fixStep = getSuspendedStep(afterMapping);
    expect(fixStep.stepId).toBe("approve-cell-values-fixes-step");
    expect(scripted.callCount()).toBe(2);

    const done = await resumeStep(started.run, fixStep.stepId, {
      action: "approve",
    });
    const output = parseOutput(done);
    expect(output.status).toBe("completed");
    if (output.status !== "completed") return;

    expect(output.appliedFixes).toMatchObject([
      { columnTitle: "Email", fixedValue: "ada@example.com" },
    ]);
    expect(await readFile(output.outputFilePath, "utf-8")).toBe(
      "Full Name,Email\r\nAda,ada@example.com",
    );
    expect(await outputFiles()).toEqual(
      [output.outputFileKey, output.metricsFileKey].sort(),
    );
  });

  it("applies a narrowed mapping revision to the final CSV", async () => {
    await writeInput("people.csv", "a,b\nAda,ada@example.com\n");
    scripted = createScriptedModel([
      mappingProposal([
        { csvHeader: "a", templateColumnTitle: "Full Name", confidence: 0.7 },
      ]),
    ]);

    const started = await startRun({
      fileKey: "people.csv",
      template: plainTemplate,
    });
    const mappingStep = getSuspendedStep(started.result);

    const done = await resumeStep(started.run, mappingStep.stepId, {
      action: "revise",
      correctedMappings: [{ templateColumnTitle: "Email", csvHeader: "b" }],
    });
    const output = parseOutput(done);
    expect(output.status).toBe("completed");
    if (output.status !== "completed") return;

    expect(output.approvedMappings).toMatchObject([
      { templateColumn: { title: "Full Name" }, csvHeader: "a" },
      { templateColumn: { title: "Email" }, csvHeader: "b", confidence: 1 },
    ]);
    expect(await readFile(output.outputFilePath, "utf-8")).toBe(
      "Full Name,Email\r\nAda,ada@example.com",
    );
  });

  it("returns aborted when the user aborts column mapping", async () => {
    await writeInput("people.csv", "a,b\nAda,ada@example.com\n");
    scripted = createScriptedModel([mappingProposal([])]);

    const started = await startRun({
      fileKey: "people.csv",
      template: plainTemplate,
    });
    const done = await resumeStep(
      started.run,
      getSuspendedStep(started.result).stepId,
      { action: "abort" },
    );

    const output = parseOutput(done);
    expect(output).toMatchObject({
      status: "aborted",
      abortedAt: "column-mapping",
    });
    await expectOnlyMetrics(output.metricsFileKey);
  });

  describe("cell fixes without a proposal", () => {
    const priceTemplate: Template = {
      maxFileSize: 1_000_000,
      columns: [
        {
          title: "name",
          required: true,
          validators: [{ type: "maxLength", max: 100 }],
          fixerStrategy: "normalizeWhitespace",
        },
        {
          title: "price",
          required: true,
          validators: [{ type: "numeric", min: 0 }],
        },
      ],
    };

    const startWithNullProposal = async () => {
      await writeInput("items.csv", 'name,price\n"  Widget   B ",abc\n');
      scripted = createScriptedModel([
        cellFixProposal([
          { columnTitle: "price", rowIndex: 0, proposedValue: null },
        ]),
      ]);
      const started = await startRun({
        fileKey: "items.csv",
        template: priceTemplate,
      });
      const step = getSuspendedStep(started.result);
      expect(step.suspendPayload).toMatchObject({
        proposedFixes: [],
        unresolved: [{ columnTitle: "price", originalValue: "abc" }],
        autoFixed: [{ columnTitle: "name", fixedValue: "Widget B" }],
      });

      return { run: started.run, stepId: step.stepId };
    };

    it("keeps the original value on approve and reports it as unresolved", async () => {
      const { run, stepId } = await startWithNullProposal();

      const output = parseOutput(
        await resumeStep(run, stepId, { action: "approve" }),
      );
      expect(output.status).toBe("completed");
      if (output.status !== "completed") return;

      expect(output.appliedFixes).toEqual([]);
      expect(output.unresolved).toMatchObject([
        { columnTitle: "price", originalValue: "abc" },
      ]);
      expect(await readFile(output.outputFilePath, "utf-8")).toBe(
        "name,price\r\nWidget B,abc",
      );
      const report = JSON.parse(
        await readFile(output.metricsFilePath, "utf-8"),
      );
      expect(report.metrics.accuracy.cellValidation).toEqual({
        totalCellsChecked: 2,
        autoFixed: 1,
        llmFixed: 0,
        humanFixed: 0,
        unresolved: 1,
      });
    });

    it("applies a human value supplied on revise", async () => {
      const { run, stepId } = await startWithNullProposal();

      const output = parseOutput(
        await resumeStep(run, stepId, {
          action: "revise",
          correctedFixes: [
            { rowIndex: 0, columnTitle: "price", fixedValue: "12.50" },
          ],
        }),
      );
      expect(output.status).toBe("completed");
      if (output.status !== "completed") return;

      expect(output.unresolved).toEqual([]);
      const report = JSON.parse(
        await readFile(output.metricsFilePath, "utf-8"),
      );
      expect(report.metrics.accuracy.cellValidation).toMatchObject({
        llmFixed: 0,
        humanFixed: 1,
        unresolved: 0,
      });
      expect(await readFile(output.outputFilePath, "utf-8")).toBe(
        "name,price\r\nWidget B,12.50",
      );
    });
  });

  describe("with a cell-fix suspension", () => {
    const startAtCellFixes = async () => {
      await writeInput("people.csv", "Full Name,Email\nAda,not-an-email\n");
      scripted = createScriptedModel([
        cellFixProposal([
          {
            columnTitle: "Email",
            rowIndex: 0,
            proposedValue: "ada@example.com",
          },
        ]),
      ]);
      const started = await startRun({
        fileKey: "people.csv",
        template: exactTemplate,
      });
      const step = getSuspendedStep(started.result);
      expect(step.stepId).toBe("approve-cell-values-fixes-step");
      expect((await outputFiles()).length).toBe(2);

      return { run: started.run, stepId: step.stepId };
    };

    it("returns failed when the revision value is invalid and cleans intermediates", async () => {
      const { run, stepId } = await startAtCellFixes();

      const done = await resumeStep(run, stepId, {
        action: "revise",
        correctedFixes: [
          { rowIndex: 0, columnTitle: "Email", fixedValue: "still-bad" },
        ],
      });

      const output = parseOutput(done);
      expect(output).toMatchObject({
        status: "failed",
        failedAt: "approve-cell-values-fixes",
      });
      if (output.status !== "failed") return;
      expect(output.reason).toContain("Invalid value");
      await expectOnlyMetrics(output.metricsFileKey);
    });

    it("returns aborted when the user aborts cell fixes and cleans intermediates", async () => {
      const { run, stepId } = await startAtCellFixes();

      const done = await resumeStep(run, stepId, { action: "abort" });

      const output = parseOutput(done);
      expect(output).toMatchObject({
        status: "aborted",
        abortedAt: "cell-fixes",
      });
      await expectOnlyMetrics(output.metricsFileKey);
    });
  });

  it("returns failed at analyze-csv for duplicate headers", async () => {
    await writeInput("dupes.csv", "Email,Email\na@example.com,b@example.com\n");

    const { result } = await startRun({
      fileKey: "dupes.csv",
      template: plainTemplate,
    });

    const output = parseOutput(result);
    expect(output).toMatchObject({ status: "failed", failedAt: "analyze-csv" });
    if (output.status !== "failed") return;
    expect(output.reason).toContain("Email");
    expect(scripted.callCount()).toBe(0);
    await expectOnlyMetrics(output.metricsFileKey);
  });

  describe("when the LLM fails on every call", () => {
    beforeEach(async () => {
      await writeInput("people.csv", "who,mail\nAda,ada@example.com\n");
      scripted = createScriptedModel([], new Error("provider down"));
    });

    it("degrades to alias-only mapping and completes after a manual revision", async () => {
      const started = await startRun({
        fileKey: "people.csv",
        template: plainTemplate,
      });
      const mappingStep = getSuspendedStep(started.result);
      expect(mappingStep.stepId).toBe("approve-column-mapping-step");
      expect(scripted.callCount()).toBe(3);
      expect(mappingStep.suspendPayload).toMatchObject({
        mappingResults: [
          { csvHeader: undefined, confidence: 0 },
          { csvHeader: undefined, confidence: 0 },
        ],
      });

      const done = await resumeUntilDone(started.run, started.result, {
        action: "revise",
        correctedMappings: [
          { templateColumnTitle: "Full Name", csvHeader: "who" },
          { templateColumnTitle: "Email", csvHeader: "mail" },
        ],
      });
      const output = parseOutput(done);
      expect(output.status).toBe("completed");
      if (output.status !== "completed") return;

      expect(await readFile(output.outputFilePath, "utf-8")).toBe(
        "Full Name,Email\r\nAda,ada@example.com",
      );
      expect(
        JSON.parse(await readFile(output.metricsFilePath, "utf-8")),
      ).toHaveProperty("scores");
    });

    it("fails at apply-column-mapping when approved with required columns unmapped", async () => {
      const started = await startRun({
        fileKey: "people.csv",
        template: plainTemplate,
      });

      const done = await resumeUntilDone(started.run, started.result);

      const output = parseOutput(done);
      expect(output).toMatchObject({
        status: "failed",
        failedAt: "apply-column-mapping",
      });
      await expectOnlyMetrics(output.metricsFileKey);
    });
  });
});
