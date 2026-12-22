import { Mastra } from "@mastra/core";
import { PinoLogger } from "@mastra/loggers";
import { LogLevel } from "@mastra/core/logger";
import { LibSQLStore } from "@mastra/libsql";
import { DuckDBStore } from "@mastra/duckdb";
import { getDuckDbPath, getStorageUrl } from "./databaseLocation";
import { createApiAuthMiddleware, getApiToken } from "./server/apiAuth";
import { csvFieldMapperWorkflow } from "./workflow";
import { mappingCoverageScorer } from "./metrics/scorers/mappingCoverage";
import { efficiencyScorer } from "./metrics/scorers/efficiency";
import { hitlBurdenScorer } from "./metrics/scorers/hitlBurden";

const storage = new LibSQLStore({
  id: "csv-field-mapper",
  url: getStorageUrl(),
});
const duckdb = new DuckDBStore({
  id: "csv-field-mapper-obs",
  path: getDuckDbPath(),
});
// ObservabilityLibSQL (used by LibSQLStore) does not implement metric aggregation queries.
// Swap in DuckDB's observability store which has full support.
storage.stores.observability = duckdb.observability;

const resolveLogLevel = (): LogLevel => {
  const level = process.env.LOG_LEVEL?.toLowerCase();
  return Object.values(LogLevel).find((value) => value === level) ?? "info";
};

const apiToken = getApiToken();

export const mastra = new Mastra({
  workflows: { csvFieldMapperWorkflow },
  logger: new PinoLogger({
    name: "csv-field-mapper",
    level: resolveLogLevel(),
  }),
  storage,
  scorers: {
    mappingCoverage: mappingCoverageScorer,
    efficiency: efficiencyScorer,
    hitlBurden: hitlBurdenScorer,
  },
  server: {
    middleware: apiToken ? [createApiAuthMiddleware(apiToken)] : [],
  },
});

// The server runs on Node; Bun only runs scripts such as the demo, which serve no API.
if (!apiToken && !process.versions.bun) {
  mastra
    .getLogger()
    .warn("API_TOKEN is not set: the HTTP API is unauthenticated");
}
