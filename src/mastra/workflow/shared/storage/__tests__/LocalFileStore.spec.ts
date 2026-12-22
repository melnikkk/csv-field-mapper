import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync } from "fs";
import {
  lstat,
  mkdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { InvalidFileKeyError, LocalFileStore } from "../LocalFileStore";

describe("LocalFileStore", () => {
  const workDir = mkdtempSync(join(tmpdir(), "local-file-store-"));
  const rootDir = join(workDir, "root");
  const store = new LocalFileStore(rootDir);

  beforeAll(async () => {
    await mkdir(join(rootDir, "nested"), { recursive: true });
    await writeFile(join(rootDir, "a.csv"), "a,b\n1,2");
    await writeFile(join(workDir, "secret.csv"), "secret");
    await symlink(join(workDir, "secret.csv"), join(rootDir, "link.csv"));
    await symlink(workDir, join(rootDir, "linked-dir"));
    await symlink(join(workDir, "absent.csv"), join(rootDir, "dangling.csv"));
  });

  afterAll(() => rm(workDir, { recursive: true, force: true }));

  it("round-trips put/get/size/exists/delete, creating nested directories", async () => {
    await store.put("nested/deep/b.csv", "hello");

    expect(await store.get("nested/deep/b.csv")).toBe("hello");
    expect(await store.size("nested/deep/b.csv")).toBe(5);
    expect(await store.exists("nested/deep/b.csv")).toBe(true);

    await store.delete("nested/deep/b.csv");

    expect(await store.exists("nested/deep/b.csv")).toBe(false);
  });

  it("lists only regular files directly under the root, filtered by prefix", async () => {
    expect(await store.list()).toEqual(["a.csv"]);
    expect(await store.list("a")).toEqual(["a.csv"]);
    expect(await store.list("link")).toEqual([]);
    expect(await new LocalFileStore(join(workDir, "none")).list()).toEqual([]);
  });

  it("reports modification time and rejects escaping keys", async () => {
    const mtime = new Date("2020-01-02T03:04:05.000Z");
    await store.put("dated.csv", "x");
    await utimes(join(rootDir, "dated.csv"), mtime, mtime);

    expect(await store.modifiedAt("dated.csv")).toEqual(mtime);
    await expect(store.modifiedAt("link.csv")).rejects.toThrow(
      InvalidFileKeyError,
    );

    await store.delete("dated.csv");
  });

  it("delete of a missing key is a no-op", async () => {
    await store.delete("never-existed.csv");
  });

  it("reports directories and missing files as non-existent", async () => {
    expect(await store.exists("nested")).toBe(false);
    expect(await store.exists("missing.csv")).toBe(false);
  });

  it.each([
    ["absolute path", join(workDir, "secret.csv")],
    ["parent traversal", "../secret.csv"],
    ["nested traversal", "nested/../../secret.csv"],
    ["root itself", "."],
    ["symlinked file escaping root", "link.csv"],
    ["path through a symlinked directory", "linked-dir/secret.csv"],
  ])("rejects %s", async (_label, key) => {
    expect(await store.exists(key)).toBe(false);
    await expect(store.get(key)).rejects.toThrow(InvalidFileKeyError);
    await expect(store.size(key)).rejects.toThrow(InvalidFileKeyError);
  });

  it("refuses to put or delete outside the root", async () => {
    await expect(store.put("../evil.csv", "x")).rejects.toThrow(
      InvalidFileKeyError,
    );
    await expect(store.put(join(workDir, "evil.csv"), "x")).rejects.toThrow(
      InvalidFileKeyError,
    );
    await expect(store.put("linked-dir/evil.csv", "x")).rejects.toThrow(
      InvalidFileKeyError,
    );
    await expect(store.delete("../secret.csv")).rejects.toThrow(
      InvalidFileKeyError,
    );
    expect(await readFile(join(workDir, "secret.csv"), "utf-8")).toBe("secret");
  });

  it.each([
    ["symlinked file escaping root", "link.csv"],
    ["path through a symlinked directory", "linked-dir/secret.csv"],
    ["dangling symlink", "dangling.csv"],
  ])("delete rejects a %s and leaves it in place", async (_label, key) => {
    await expect(store.delete(key)).rejects.toThrow(InvalidFileKeyError);
    expect(await readFile(join(workDir, "secret.csv"), "utf-8")).toBe("secret");
    expect((await lstat(join(rootDir, key))).isFile()).toBe(key.includes("/"));
  });

  it("does not write through a dangling symlink", async () => {
    await expect(store.put("dangling.csv", "x")).rejects.toThrow(
      InvalidFileKeyError,
    );
    await expect(lstat(join(workDir, "absent.csv"))).rejects.toThrow();
  });

  it("does not create directories outside the root", async () => {
    await expect(store.put("linked-dir/made/evil.csv", "x")).rejects.toThrow(
      InvalidFileKeyError,
    );
    await expect(lstat(join(workDir, "made"))).rejects.toThrow();
  });

  it("creates a missing root on the first put", async () => {
    const lazyStore = new LocalFileStore(join(workDir, "lazy"));

    await lazyStore.delete("a.csv");
    await lazyStore.put("a.csv", "x");

    expect(await lazyStore.get("a.csv")).toBe("x");
  });
});
