import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Mastra } from "@mastra/core";
import { LibSQLStore } from "@mastra/libsql";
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
} from "../../shared/testUtils/workflowHarness";
import type * as WorkflowModule from "../..";

// Re-evaluating the workflow definition regenerates any id it assigns at random,
// as a new server process would.
const bootServer = async (databasePath: string, boot: number) => {
  const modulePath = require.resolve("../..");
  delete require.cache[modulePath];
  const { csvFieldMapperWorkflow }: typeof WorkflowModule = await import(
    modulePath
  );
  // Returns the instance, not the workflow: a workflow has a then() method, so
  // returning it from an async function would never resolve.
  return new Mastra({
    workflows: { csvFieldMapperWorkflow },
    storage: new LibSQLStore({
      id: `restart-${boot}`,
      url: `file:${databasePath}`,
    }),
    logger: false,
  });
};

describe("resume after a server restart", () => {
  let stores: TempStores;
  let databaseDir: string;

  beforeEach(async () => {
    stores = createTempStores();
    databaseDir = await mkdtemp(join(tmpdir(), "csv-mapper-db-"));
  });

  afterEach(async () => {
    stores.cleanup();
    await rm(databaseDir, { recursive: true, force: true });
  });

  it("completes a run suspended by a previous instance", async () => {
    await writeFile(
      join(stores.inputDir, "people.csv"),
      "who,mail\nAda,not-an-email\n",
    );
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
    const databasePath = join(databaseDir, "mastra.db");

    const before = (await bootServer(databasePath, 1)).getWorkflow(
      "csvFieldMapperWorkflow",
    );
    const firstRun = await before.createRun();
    const started = await firstRun.start({
      inputData: {
        fileKey: "people.csv",
        template: {
          maxFileSize: 1_000_000,
          columns: [
            { title: "Full Name", required: true },
            {
              title: "Email",
              required: true,
              validators: [{ type: "email" }],
            },
          ],
        },
      },
    });
    const mappingStep = getSuspendedStep(started);

    const afterFirstRestart = (await bootServer(databasePath, 2)).getWorkflow(
      "csvFieldMapperWorkflow",
    );
    expect(afterFirstRestart).not.toBe(before);
    expect(
      await afterFirstRestart.getWorkflowRunById(firstRun.runId),
    ).toMatchObject({ status: "suspended" });
    const secondRun = await afterFirstRestart.createRun({
      runId: firstRun.runId,
    });
    const fixStep = getSuspendedStep(
      await secondRun.resume({
        step: mappingStep.stepId,
        resumeData: { action: "approve" },
      }),
    );

    const afterSecondRestart = (await bootServer(databasePath, 3)).getWorkflow(
      "csvFieldMapperWorkflow",
    );
    const thirdRun = await afterSecondRestart.createRun({
      runId: firstRun.runId,
    });
    const output = parseOutput(
      await thirdRun.resume({
        step: fixStep.stepId,
        resumeData: { action: "approve" },
      }),
    );

    expect(output.status).toBe("completed");
    if (output.status !== "completed") return;
    expect(await readFile(output.outputFilePath, "utf-8")).toBe(
      "Full Name,Email\r\nAda,ada@example.com",
    );
  });
});
