import { describe, expect, test } from "bun:test";
import { csvFieldMapperWorkflow } from "..";

describe("csvFieldMapperWorkflow step ids", () => {
  test("are stable across processes so suspended runs can resume after a restart", () => {
    const stepIds = csvFieldMapperWorkflow.serializedStepGraph.map((entry) =>
      "step" in entry ? entry.step.id : entry.type,
    );

    expect(stepIds.filter((id) => id.startsWith("mapping_"))).toEqual([]);
  });
});
