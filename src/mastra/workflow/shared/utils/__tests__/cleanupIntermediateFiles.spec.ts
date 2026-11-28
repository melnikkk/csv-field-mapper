import { afterAll, describe, expect, it } from "bun:test";
import { access, writeFile } from "fs/promises";
import { join } from "path";
import { createTempStores } from "../../testUtils/tempStores";
import { cleanupIntermediateFiles } from "../cleanupIntermediateFiles";

const stores = createTempStores();

afterAll(stores.cleanup);

describe("cleanupIntermediateFiles", () => {
  it("removes existing files and ignores undefined and missing keys", async () => {
    await writeFile(join(stores.outputDir, "a.csv"), "x");

    await cleanupIntermediateFiles(["a.csv", undefined, "missing.csv"]);

    await expect(access(join(stores.outputDir, "a.csv"))).rejects.toThrow();
  });

  it("does not delete files outside the output store", async () => {
    const outside = join(stores.outputDir, "..", "input", "keep.csv");
    await writeFile(outside, "x");

    await expect(
      cleanupIntermediateFiles(["../input/keep.csv"]),
    ).rejects.toThrow();

    await access(outside);
  });
});
