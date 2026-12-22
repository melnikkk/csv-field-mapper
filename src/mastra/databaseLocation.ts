import { resolve } from "path";
import { pathToFileURL } from "url";
import { getProjectRoot } from "./workflow/shared/storage/projectRoot";

export const DEFAULT_STORAGE_URL = "file:./mastra.db";
export const DEFAULT_DUCKDB_PATH = "mastra.duckdb";

const FILE_SCHEME = "file:";
const IN_MEMORY = ":memory:";

export const getStorageUrl = (): string => {
  const url = process.env.MASTRA_STORAGE_URL || DEFAULT_STORAGE_URL;

  if (!url.startsWith(FILE_SCHEME)) return url;

  const path = url.slice(FILE_SCHEME.length);

  if (path.startsWith("/") || path.startsWith(IN_MEMORY)) return url;

  return pathToFileURL(resolve(getProjectRoot(), path)).href;
};

// DuckDB allows one writer process per file, so the default stays relative to the cwd:
// that lets the demo script run while Studio is open.
export const getDuckDbPath = (): string => {
  const path = process.env.MASTRA_DUCKDB_PATH;

  if (!path) return DEFAULT_DUCKDB_PATH;

  return path === IN_MEMORY ? path : resolve(getProjectRoot(), path);
};
