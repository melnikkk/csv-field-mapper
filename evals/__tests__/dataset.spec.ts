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
  it("all parse and have unique names", async () => {
    const samples = await loadDatasets();
    expect(samples).toHaveLength(12);
    expect(new Set(samples.map((s) => s.name)).size).toBe(samples.length);
  });

  it("have sample rows as wide as the header row", async () => {
    for (const { name, headerRow, sampleRows } of await loadDatasets()) {
      for (const row of sampleRows) {
        expect([name, row.length]).toEqual([name, headerRow.length]);
      }
    }
  });

  it("never expect one header for two template columns", async () => {
    for (const { name, expected } of await loadDatasets()) {
      const headers = Object.values(expected).filter((h) => h !== null);
      expect([name, new Set(headers).size]).toEqual([name, headers.length]);
    }
  });
});
