import { statSync } from "fs";
import { dirname, join } from "path";

const PROJECT_ROOT_MARKER = "samples";

const hasMarkerDir = (dir: string): boolean => {
  try {
    return statSync(join(dir, PROJECT_ROOT_MARKER)).isDirectory();
  } catch {
    return false;
  }
};

export const getProjectRoot = (): string => {
  const cwd = process.cwd();

  for (let dir = cwd; ; dir = dirname(dir)) {
    if (hasMarkerDir(dir)) {
      return dir;
    }

    if (dirname(dir) === dir) {
      return cwd;
    }
  }
};
