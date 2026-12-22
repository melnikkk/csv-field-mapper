import { parseArgs } from "util";
import {
  getOutputDirPath,
  getOutputStore,
} from "../src/mastra/workflow/shared/storage";
import {
  deleteStaleIntermediateFiles,
  parseAgeMs,
} from "../src/mastra/workflow/shared/utils/deleteStaleIntermediateFiles";

const { values } = parseArgs({
  options: { "older-than": { type: "string", default: "7d" } },
});

const deleted = await deleteStaleIntermediateFiles(getOutputStore(), {
  olderThanMs: parseAgeMs(values["older-than"]),
});

console.log(
  `Deleted ${deleted.length} intermediate file(s) from ${getOutputDirPath()}`,
);
for (const key of deleted) console.log(`  ${key}`);
