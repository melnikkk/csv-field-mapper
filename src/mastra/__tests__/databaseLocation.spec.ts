import { afterEach, describe, expect, it } from "bun:test";
import { join } from "path";
import { pathToFileURL } from "url";
import { getDuckDbPath, getStorageUrl } from "../databaseLocation";
import { getProjectRoot } from "../workflow/shared/storage/projectRoot";

const ENV_NAMES = ["MASTRA_STORAGE_URL", "MASTRA_DUCKDB_PATH"] as const;

const projectFileUrl = (path: string): string =>
  pathToFileURL(join(getProjectRoot(), path)).href;

describe("database locations", () => {
  const originals = ENV_NAMES.map((name) => [name, process.env[name]] as const);
  const originalCwd = process.cwd();

  afterEach(() => {
    process.chdir(originalCwd);
    for (const [name, value] of originals) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it("anchors the default LibSQL file to the project root from any cwd inside it", () => {
    for (const name of ENV_NAMES) delete process.env[name];
    const root = getProjectRoot();
    const expectedUrl = projectFileUrl("mastra.db");

    process.chdir(join(root, "src", "mastra"));

    expect(getStorageUrl()).toBe(expectedUrl);
    expect(getDuckDbPath()).toBe("mastra.duckdb");
  });

  it("resolves relative overrides against the project root", () => {
    process.env.MASTRA_STORAGE_URL = "file:data/runs.db";
    process.env.MASTRA_DUCKDB_PATH = "data/traces.duckdb";

    expect(getStorageUrl()).toBe(projectFileUrl("data/runs.db"));
    expect(getDuckDbPath()).toBe(join(getProjectRoot(), "data/traces.duckdb"));
  });

  it.each([
    "file:/var/data/mastra.db",
    "file:///var/data/mastra.db",
    "file::memory:",
    ":memory:",
    "libsql://example.turso.io",
  ])("keeps %s as is", (url) => {
    process.env.MASTRA_STORAGE_URL = url;

    expect(getStorageUrl()).toBe(url);
  });

  it("keeps absolute and in-memory DuckDB paths", () => {
    process.env.MASTRA_DUCKDB_PATH = "/var/data/obs.duckdb";
    expect(getDuckDbPath()).toBe("/var/data/obs.duckdb");

    process.env.MASTRA_DUCKDB_PATH = ":memory:";
    expect(getDuckDbPath()).toBe(":memory:");
  });
});
