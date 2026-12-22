import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { readdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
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
import type { WorkflowInputData } from "../../shared/schemas/workflowInputSchema";

const template: WorkflowInputData["template"] = {
  maxFileSize: 1_000_000,
  columns: [
    { title: "Full Name", required: true },
    { title: "Email", required: true, validators: [{ type: "email" }] },
  ],
};

describe("review decisions", () => {
  let stores: TempStores;

  const writeInput = (content: string): Promise<void> =>
    writeFile(join(stores.inputDir, "people.csv"), content, "utf-8");

  const start = () => startRun({ fileKey: "people.csv", template });

  beforeEach(() => {
    stores = createTempStores();
    scripted = createScriptedModel();
  });

  afterEach(() => stores.cleanup());

  it("lets a human value override the model proposal and counts it as human-fixed", async () => {
    await writeInput("Full Name,Email\nAda,not-an-email\n");
    scripted = createScriptedModel([
      cellFixProposal([
        {
          columnTitle: "Email",
          rowIndex: 0,
          proposedValue: "model@example.com",
        },
      ]),
    ]);
    const started = await start();
    const { stepId } = getSuspendedStep(started.result);

    const output = parseOutput(
      await resumeStep(started.run, stepId, {
        action: "revise",
        correctedFixes: [
          {
            rowIndex: 0,
            columnTitle: "Email",
            fixedValue: "human@example.com",
          },
        ],
      }),
    );

    expect(output.status).toBe("completed");
    if (output.status !== "completed") return;
    expect(output.appliedFixes).toMatchObject([
      { fixedValue: "human@example.com" },
    ]);
    expect(await readFile(output.outputFilePath, "utf-8")).toBe(
      "Full Name,Email\r\nAda,human@example.com",
    );
    const report = JSON.parse(await readFile(output.metricsFilePath, "utf-8"));
    expect(report.metrics.accuracy.cellValidation).toMatchObject({
      llmFixed: 0,
      humanFixed: 1,
      unresolved: 0,
    });
  });

  describe("at column mapping review", () => {
    const startAtMappingReview = async () => {
      await writeInput("who,mail\nAda,ada@example.com\n");
      scripted = createScriptedModel([
        mappingProposal([
          {
            csvHeader: "who",
            templateColumnTitle: "Full Name",
            confidence: 0.6,
          },
          { csvHeader: "mail", templateColumnTitle: "Email", confidence: 0.6 },
        ]),
      ]);
      const started = await start();
      const { stepId } = getSuspendedStep(started.result);
      expect(stepId).toBe("approve-column-mapping-step");

      return { run: started.run, stepId };
    };

    it.each([
      {
        name: "leaves a required column unmapped",
        csvHeader: null,
        failedAt: "apply-column-mapping",
        reason: "Required columns not mapped: Email",
      },
      {
        name: "names a header that is not in the file",
        csvHeader: "e-mail",
        failedAt: "approve-column-mapping",
        reason: 'CSV header "e-mail" (column "Email") not found in file',
      },
    ])(
      "fails when a revision $name",
      async ({ csvHeader, failedAt, reason }) => {
        const { run, stepId } = await startAtMappingReview();

        const output = parseOutput(
          await resumeStep(run, stepId, {
            action: "revise",
            correctedMappings: [{ templateColumnTitle: "Email", csvHeader }],
          }),
        );

        expect(output).toMatchObject({ status: "failed", failedAt });
        if (output.status !== "failed") return;
        expect(output.reason).toContain(reason);
        expect(await readdir(stores.outputDir)).toEqual([
          output.metricsFileKey,
        ]);
      },
    );

    it.each([
      { name: "an unknown action", resumeData: { action: "accept" } },
      {
        name: "a revision without corrections",
        resumeData: { action: "revise" },
      },
    ])("rejects $name and stays resumable", async ({ resumeData }) => {
      const { run, stepId } = await startAtMappingReview();

      await expect(resumeStep(run, stepId, resumeData)).rejects.toThrow(
        "Invalid resume data",
      );
      const output = parseOutput(
        await resumeStep(run, stepId, { action: "approve" }),
      );

      expect(output.status).toBe("completed");
    });
  });
});
