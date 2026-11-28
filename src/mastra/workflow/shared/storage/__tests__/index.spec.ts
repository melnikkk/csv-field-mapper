import { afterEach, describe, expect, it } from "bun:test";
import { join } from "path";
import { getInputDirPath, getOutputDirPath, getOutputFilePath } from "../index";
import { getProjectRoot } from "../projectRoot";

describe("storage locations", () => {
  const originalInputDir = process.env.INPUT_DIR;
  const originalOutputDir = process.env.OUTPUT_DIR;

  afterEach(() => {
    for (const [name, value] of [
      ["INPUT_DIR", originalInputDir],
      ["OUTPUT_DIR", originalOutputDir],
    ] as const) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it("defaults to samples/ and outputs/ under the project root", () => {
    delete process.env.INPUT_DIR;
    delete process.env.OUTPUT_DIR;

    expect(getInputDirPath()).toBe(join(getProjectRoot(), "samples"));
    expect(getOutputDirPath()).toBe(join(getProjectRoot(), "outputs"));
  });

  it("reads the env at call time and keeps absolute values", () => {
    process.env.INPUT_DIR = "/tmp/custom-input";
    process.env.OUTPUT_DIR = "/tmp/custom-output";

    expect(getInputDirPath()).toBe("/tmp/custom-input");
    expect(getOutputDirPath()).toBe("/tmp/custom-output");
    expect(getOutputFilePath("a.csv")).toBe("/tmp/custom-output/a.csv");
  });

  it("resolves relative values against the project root", () => {
    process.env.OUTPUT_DIR = "build/out";

    expect(getOutputDirPath()).toBe(join(getProjectRoot(), "build/out"));
  });
});
