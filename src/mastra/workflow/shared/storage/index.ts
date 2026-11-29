import { resolve } from "path";
import type { FileStore } from "./FileStore";
import { LocalFileStore } from "./LocalFileStore";
import { getProjectRoot } from "./projectRoot";

export const DEFAULT_INPUT_DIR = "samples";
export const DEFAULT_OUTPUT_DIR = "outputs";

export const getInputDirPath = (): string =>
  resolve(getProjectRoot(), process.env.INPUT_DIR || DEFAULT_INPUT_DIR);

export const getOutputDirPath = (): string =>
  resolve(getProjectRoot(), process.env.OUTPUT_DIR || DEFAULT_OUTPUT_DIR);

export const getInputStore = (): FileStore =>
  new LocalFileStore(getInputDirPath());

export const getOutputStore = (): FileStore =>
  new LocalFileStore(getOutputDirPath());

export const getOutputFilePath = (key: string): string =>
  new LocalFileStore(getOutputDirPath()).pathFor(key);

export type { FileStore } from "./FileStore";
