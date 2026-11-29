import { describe, expect, it } from "bun:test";
import { evalSampleSchema, loadDatasets } from "../dataset";

const valid = {
  name: "s",
  description: "d",
  headerRow: ["Cost"],
  sampleRows: [["1"]],
  template: { columns: [{ title: "price", required: true }] },
  expected: { price: "Cost" },
};

describe("evalSampleSchema", () => {
  it("accepts a valid sample", () => {
    expect(evalSampleSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects an expected header absent from headerRow", () => {
    const result = evalSampleSchema.safeParse({
      ...valid,
      expected: { price: "Nope" },
    });
    expect(result.success).toBe(false);
  });

  it("rejects expected keys that are not template columns", () => {
    const result = evalSampleSchema.safeParse({
      ...valid,
      expected: { price: "Cost", ghost: null },
    });
    expect(result.success).toBe(false);
  });

  it("rejects template columns missing from expected", () => {
    const result = evalSampleSchema.safeParse({ ...valid, expected: {} });
    expect(result.success).toBe(false);
  });

  it("rejects structurally invalid samples", () => {
    expect(evalSampleSchema.safeParse({ name: "x" }).success).toBe(false);
  });
});

describe("bundled datasets", () => {
  it("all parse and there are five", async () => {
    const samples = await loadDatasets();
    expect(samples).toHaveLength(5);
    expect(new Set(samples.map((s) => s.name)).size).toBe(5);
  });
});
