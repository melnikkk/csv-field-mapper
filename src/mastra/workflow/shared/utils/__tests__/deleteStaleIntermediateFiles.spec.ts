import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { utimes } from "fs/promises";
import { join } from "path";
import { getOutputStore } from "../../storage";
import { createTempStores, type TempStores } from "../../testUtils/tempStores";
import {
  deleteStaleIntermediateFiles,
  parseAgeMs,
} from "../deleteStaleIntermediateFiles";

const DAY_MS = parseAgeMs("1d");
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";

const MAPPED = `csv-mapper-${UUID}.csv`;
const VALIDATED = `csv-mapper-validated-${UUID}.csv`;
const KEPT = [
  `csv-mapper-final-${UUID}.csv`,
  `csv-mapper-metrics-${UUID}.json`,
  "csv-mapper-notes.csv",
  "products.csv",
];

describe("deleteStaleIntermediateFiles", () => {
  let stores: TempStores;

  beforeEach(() => {
    stores = createTempStores();
  });

  afterEach(() => stores.cleanup());

  const putAged = async (key: string, ageMs: number): Promise<void> => {
    await getOutputStore().put(key, "x");
    const mtime = new Date(Date.now() - ageMs);
    await utimes(join(stores.outputDir, key), mtime, mtime);
  };

  it("deletes only old intermediate files", async () => {
    for (const key of [MAPPED, VALIDATED, ...KEPT]) {
      await putAged(key, 8 * DAY_MS);
    }

    const deleted = await deleteStaleIntermediateFiles(getOutputStore(), {
      olderThanMs: 7 * DAY_MS,
    });

    expect(deleted).toEqual([MAPPED, VALIDATED].sort());
    expect(await getOutputStore().list()).toEqual([...KEPT].sort());
  });

  it("keeps intermediate files younger than the threshold", async () => {
    await putAged(MAPPED, 6 * DAY_MS);
    await putAged(VALIDATED, 8 * DAY_MS);

    const deleted = await deleteStaleIntermediateFiles(getOutputStore(), {
      olderThanMs: 7 * DAY_MS,
    });

    expect(deleted).toEqual([VALIDATED]);
    expect(await getOutputStore().exists(MAPPED)).toBe(true);
  });

  it("does nothing when the output directory does not exist", async () => {
    process.env.OUTPUT_DIR = join(stores.outputDir, "missing");

    expect(
      await deleteStaleIntermediateFiles(getOutputStore(), { olderThanMs: 0 }),
    ).toEqual([]);
  });
});

describe("parseAgeMs", () => {
  it.each([
    ["45s", 45_000],
    ["30m", 1_800_000],
    ["12h", 43_200_000],
    ["7d", 604_800_000],
    ["0d", 0],
  ])("parses %s", (age, expected) => {
    expect(parseAgeMs(age)).toBe(expected);
  });

  it.each(["", "7", "d", "-1d", "1.5h", "7w"])("rejects %p", (age) => {
    expect(() => parseAgeMs(age)).toThrow("Invalid age");
  });
});
