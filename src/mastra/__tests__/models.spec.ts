import { afterEach, describe, expect, it } from "bun:test";

import { DEFAULT_MODEL_ID, getModel } from "../models";

const originalModel = process.env.CSV_MAPPER_MODEL;

afterEach(() => {
  if (originalModel === undefined) delete process.env.CSV_MAPPER_MODEL;
  else process.env.CSV_MAPPER_MODEL = originalModel;
});

const modelIdOf = (model: unknown): string =>
  (model as { modelId: string }).modelId;

describe("getModel", () => {
  it("defaults to gemini-2.5-flash", () => {
    delete process.env.CSV_MAPPER_MODEL;
    expect(modelIdOf(getModel())).toBe(DEFAULT_MODEL_ID);
  });

  it("reads CSV_MAPPER_MODEL at call time", () => {
    process.env.CSV_MAPPER_MODEL = "gemini-2.5-pro";
    expect(modelIdOf(getModel())).toBe("gemini-2.5-pro");
    process.env.CSV_MAPPER_MODEL = "gemini-2.0-flash";
    expect(modelIdOf(getModel())).toBe("gemini-2.0-flash");
  });

  it("falls back to default when empty", () => {
    process.env.CSV_MAPPER_MODEL = "";
    expect(modelIdOf(getModel())).toBe(DEFAULT_MODEL_ID);
  });
});
