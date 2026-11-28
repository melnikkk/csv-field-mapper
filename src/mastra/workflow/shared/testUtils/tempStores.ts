import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

export interface TempStores {
  inputDir: string;
  outputDir: string;
  cleanup: () => void;
}

const setEnv = (name: string, value: string | undefined): void => {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
};

export const createTempStores = (): TempStores => {
  const previousInputDir = process.env.INPUT_DIR;
  const previousOutputDir = process.env.OUTPUT_DIR;
  const rootDir = mkdtempSync(join(tmpdir(), "csv-mapper-test-"));
  const inputDir = join(rootDir, "input");
  const outputDir = join(rootDir, "output");
  mkdirSync(inputDir);
  mkdirSync(outputDir);
  setEnv("INPUT_DIR", inputDir);
  setEnv("OUTPUT_DIR", outputDir);

  return {
    inputDir,
    outputDir,
    cleanup: () => {
      setEnv("INPUT_DIR", previousInputDir);
      setEnv("OUTPUT_DIR", previousOutputDir);
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
};
