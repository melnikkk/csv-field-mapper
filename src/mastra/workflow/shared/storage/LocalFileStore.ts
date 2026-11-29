import { mkdir, readFile, realpath, rm, stat, writeFile } from "fs/promises";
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

  private async resolveExisting(key: string): Promise<string | undefined> {
    const [realRoot, realPath] = await Promise.all([
      realpathOrUndefined(this.rootPath),
      realpathOrUndefined(this.pathFor(key)),
    ]);

    return realRoot && realPath && isInside(realRoot, realPath)
      ? realPath
      : undefined;
  }

  private async requireExisting(key: string): Promise<string> {
    const realPath = await this.resolveExisting(key);

    if (realPath === undefined) {
      throw new InvalidFileKeyError(key);
    }

    return realPath;
  }

  async put(key: string, data: string): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });

    const [realRoot, realParent] = await Promise.all([
      realpath(this.rootPath),
      realpath(dirname(path)),
    ]);

    if (realParent !== realRoot && !isInside(realRoot, realParent)) {
      throw new InvalidFileKeyError(key);
    }

    await writeFile(path, data, "utf-8");
  }

  async get(key: string): Promise<string> {
    return readFile(await this.requireExisting(key), "utf-8");
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      const realPath = await this.resolveExisting(key);

      return realPath !== undefined && (await stat(realPath)).isFile();
    } catch {
      return false;
    }
  }

  async size(key: string): Promise<number> {
    return (await stat(await this.requireExisting(key))).size;
  }
}
