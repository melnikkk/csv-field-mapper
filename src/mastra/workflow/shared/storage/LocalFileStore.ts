import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "fs/promises";
import { dirname, isAbsolute, relative, resolve } from "path";
import type { FileStore } from "./FileStore";

export class InvalidFileKeyError extends Error {
  constructor(key: string) {
    super(`File key is not inside the store root: ${key}`);
    this.name = "InvalidFileKeyError";
  }
}

const isInside = (root: string, target: string): boolean => {
  const relativePath = relative(root, target);

  return (
    relativePath !== "" &&
    !relativePath.startsWith("..") &&
    !isAbsolute(relativePath)
  );
};

const isMissing = (error: unknown): boolean =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "ENOENT" || error.code === "ENOTDIR");

const entryExists = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);

    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
};

interface ResolvedKey {
  path: string;
  realPath: string | undefined;
}

const realpathOrUndefined = async (
  path: string,
): Promise<string | undefined> => {
  try {
    return await realpath(path);
  } catch {
    return undefined;
  }
};

export class LocalFileStore implements FileStore {
  private readonly rootPath: string;

  constructor(rootDir: string) {
    this.rootPath = resolve(rootDir);
  }

  pathFor(key: string): string {
    const path = resolve(this.rootPath, key);

    if (isAbsolute(key) || !isInside(this.rootPath, path)) {
      throw new InvalidFileKeyError(key);
    }

    return path;
  }

  // Every operation goes through here so none can follow a symlink out of the root.
  private async resolveKey(key: string): Promise<ResolvedKey> {
    const path = this.pathFor(key);
    const realRoot = await realpathOrUndefined(this.rootPath);

    if (realRoot === undefined) {
      return { path, realPath: undefined };
    }

    let ancestor = path;

    while (ancestor !== this.rootPath && !(await entryExists(ancestor))) {
      ancestor = dirname(ancestor);
    }

    const realAncestor = await realpathOrUndefined(ancestor);
    const isTarget = ancestor === path;

    if (
      realAncestor === undefined ||
      !(
        isInside(realRoot, realAncestor) ||
        (!isTarget && realAncestor === realRoot)
      )
    ) {
      throw new InvalidFileKeyError(key);
    }

    return { path, realPath: isTarget ? realAncestor : undefined };
  }

  private async requireExisting(key: string): Promise<string> {
    const { realPath } = await this.resolveKey(key);

    if (realPath === undefined) {
      throw new InvalidFileKeyError(key);
    }

    return realPath;
  }

  async put(key: string, data: string): Promise<void> {
    const { path } = await this.resolveKey(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data, "utf-8");
  }

  async get(key: string): Promise<string> {
    return readFile(await this.requireExisting(key), "utf-8");
  }

  async delete(key: string): Promise<void> {
    const { path, realPath } = await this.resolveKey(key);

    if (realPath !== undefined) {
      await rm(path, { force: true });
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await stat(await this.requireExisting(key))).isFile();
    } catch {
      return false;
    }
  }

  async size(key: string): Promise<number> {
    return (await stat(await this.requireExisting(key))).size;
  }

  async modifiedAt(key: string): Promise<Date> {
    return (await stat(await this.requireExisting(key))).mtime;
  }

  async list(prefix = ""): Promise<string[]> {
    try {
      const entries = await readdir(this.rootPath, { withFileTypes: true });

      return entries
        .filter((entry) => entry.isFile() && entry.name.startsWith(prefix))
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  }
}
