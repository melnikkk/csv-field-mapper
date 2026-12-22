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

const scripted: ScriptedModel = createScriptedModel();

mock.module("../../../models", () => ({
  DEFAULT_MODEL_ID: "mock",
  getModel: () => scripted.model,
}));

import { parseOutput, startRun } from "../../shared/testUtils/workflowHarness";
import type { WorkflowOutput } from "../../shared/schemas/workflowOutputSchema";

describe("CSV edge cases", () => {
  let stores: TempStores;

  const run = async (
    content: string | Uint8Array,
    titles: Array<string> = ["name", "note"],
  ): Promise<WorkflowOutput> => {
    await writeFile(join(stores.inputDir, "data.csv"), content);
    const { result } = await startRun({
      fileKey: "data.csv",
      template: {
        maxFileSize: 1_000_000,
        columns: titles.map((title) => ({ title, required: true })),
      },
    });

    return parseOutput(result);
  };

  const readCompleted = async (output: WorkflowOutput): Promise<string> => {
    if (output.status !== "completed") {
      throw new Error(`expected completed, got ${JSON.stringify(output)}`);
    }

    return readFile(output.outputFilePath, "utf-8");
  };

  const expectFailure = async (
    output: WorkflowOutput,
    reason: string,
  ): Promise<void> => {
    expect(output).toMatchObject({ status: "failed", failedAt: "analyze-csv" });
    if (output.status !== "failed") return;
    expect(output.reason).toContain(reason);
    expect(await readdir(stores.outputDir)).toEqual([output.metricsFileKey]);
  };

  beforeEach(() => {
    stores = createTempStores();
  });

  afterEach(() => stores.cleanup());

  it.each([
    {
      name: "a UTF-8 byte order mark",
      input: "\uFEFFname,note\nAda,hi\n",
      expected: "name,note\r\nAda,hi",
    },
    {
      name: "CRLF line endings",
      input: "name,note\r\nAda,hi\r\nGrace,yo\r\n",
      expected: "name,note\r\nAda,hi\r\nGrace,yo",
    },
    {
      name: "quoted commas, newlines and quotes",
      input: 'name,note\n"Lovelace, Ada","line one\nline ""two"""\n',
      expected: 'name,note\r\n"Lovelace, Ada","line one\nline ""two"""',
    },
    {
      name: "emoji and CJK text",
      input: "name,note\n山田太郎,🚀 café 👩‍💻\n",
      expected: "name,note\r\n山田太郎,🚀 café 👩‍💻",
    },
    {
      name: "trailing empty lines",
      input: "name,note\nAda,hi\n\n\n\n",
      expected: "name,note\r\nAda,hi",
    },
    {
      name: "empty surplus fields",
      input: "name,note\nAda,hi,,\n",
      expected: "name,note\r\nAda,hi",
    },
  ])("completes with $name", async ({ input, expected }) => {
    expect(await readCompleted(await run(input))).toBe(expected);
  });

  it.each(["a;b;c", "a|b|c", "a\tb\tc"])(
    "keeps %j intact in a single-column output",
    async (value) => {
      const rowCount = 12;
      const input = `name,other\n${`"${value}",x\n`.repeat(rowCount)}`;

      expect(await readCompleted(await run(input, ["name"]))).toBe(
        `name${`\r\n${value}`.repeat(rowCount)}`,
      );
    },
  );

  it("reports a missing required value in a short row as unresolved", async () => {
    await writeFile(join(stores.inputDir, "data.csv"), "name,note\nAda\n");

    const { result } = await startRun({
      fileKey: "data.csv",
      template: {
        maxFileSize: 1_000_000,
        columns: [
          { title: "name", required: true },
          { title: "note", required: true },
        ],
      },
    });

    expect(result.status).toBe("suspended");
    if (result.status !== "suspended") return;
    expect(
      result.steps["approve-cell-values-fixes-step"]?.suspendPayload,
    ).toMatchObject({
      unresolved: [{ rowIndex: 0, columnTitle: "note", originalValue: "" }],
    });
  });

  it("fails when a row has more values than the header", async () => {
    await expectFailure(
      await run("name,note\nAda,hi\nGrace,hello, world\n"),
      "more values than the header: 2",
    );
  });

  it.each([
    { name: "an unterminated quote", input: 'name,note\n"Ada,hi\nGrace,yo\n' },
    { name: "a stray quote", input: 'name,note\n"Ada"x,hi\n' },
  ])("fails on $name", async ({ input }) => {
    await expectFailure(await run(input), "malformed quotes");
  });

  it("fails on a file that is not UTF-8", async () => {
    const latin1 = Buffer.from("name,note\nJos\u00e9,hi\n", "latin1");

    await expectFailure(await run(latin1), "UTF-8");
  });
});
