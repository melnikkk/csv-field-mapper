import { getOutputStore } from "../storage";

export const cleanupIntermediateFiles = async (
  keys: Array<string | undefined>,
): Promise<void> => {
  const outputStore = getOutputStore();

  await Promise.all(
    keys.flatMap((key) => (key ? [outputStore.delete(key)] : [])),
  );
};
