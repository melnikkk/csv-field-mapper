import { InvalidFileKeyError } from "../storage/LocalFileStore";
import type { FileStore } from "../storage";

// Mapped files are `csv-mapper-<uuid>.csv`; matching the full uuid keeps final CSVs and metrics JSON out.
const INTERMEDIATE_KEY_PATTERN =
  /^csv-mapper-(validated-)?[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.csv$/;

const AGE_PATTERN = /^(\d+)([smhd])$/;

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export const parseAgeMs = (age: string): number => {
  const match = AGE_PATTERN.exec(age);

  if (!match) {
    throw new Error(`Invalid age "${age}", expected e.g. 30m, 12h or 7d`);
  }

  return Number(match[1]) * UNIT_MS[match[2]];
};

const isStale = async (
  store: FileStore,
  key: string,
  cutoff: number,
): Promise<boolean> => {
  try {
    return (await store.modifiedAt(key)).getTime() < cutoff;
  } catch (error) {
    // A finishing run may delete its own file between list and stat.
    if (error instanceof InvalidFileKeyError) return false;
    throw error;
  }
};

export const deleteStaleIntermediateFiles = async (
  store: FileStore,
  { olderThanMs, now = Date.now() }: { olderThanMs: number; now?: number },
): Promise<string[]> => {
  const candidates = (await store.list("csv-mapper-")).filter((key) =>
    INTERMEDIATE_KEY_PATTERN.test(key),
  );
  const staleFlags = await Promise.all(
    candidates.map((key) => isStale(store, key, now - olderThanMs)),
  );
  const staleKeys = candidates.filter((_key, index) => staleFlags[index]);

  await Promise.all(staleKeys.map((key) => store.delete(key)));

  return staleKeys;
};
