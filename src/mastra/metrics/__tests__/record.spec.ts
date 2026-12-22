import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { Mastra } from "@mastra/core";
import { recordMetrics } from "../record";
import {
  createTempStores,
  type TempStores,
} from "../../workflow/shared/testUtils/tempStores";

interface FakeMastra {
  mastra: Mastra;
  saveScore: ReturnType<typeof mock>;
  warn: ReturnType<typeof mock>;
}

const createFakeMastra = (
  getStore: () => Promise<unknown>,
  saveScore = mock((_score: unknown) => Promise.resolve({})),
): FakeMastra => {
  const warn = mock((_message: string, _data?: unknown) => {});
  const logger = { debug: () => {}, info: () => {}, warn, error: () => {} };
  const mastra = {
    getStorage: () => ({ getStore }),
    getLogger: () => logger,
  } as unknown as Mastra;
  return { mastra, saveScore, warn };
};

const baseInput = {
  startedAt: new Date().toISOString(),
  totalTemplateColumns: 2,
  runId: "run-1",
};

describe("recordMetrics score persistence", () => {
  let stores: TempStores;

  beforeEach(() => {
    stores = createTempStores();
  });

  afterEach(() => stores.cleanup());

  it("returns the metrics file key when every saveScore call rejects", async () => {
    const saveScore = mock((_score: unknown) =>
      Promise.reject(new Error("db down")),
    );
    const fake = createFakeMastra(
      () => Promise.resolve({ saveScore }),
      saveScore,
    );

    const metricsFileKey = await recordMetrics({
      ...baseInput,
      mastra: fake.mastra,
    });

    expect(metricsFileKey).toBeString();
    expect(saveScore).toHaveBeenCalledTimes(3);
    expect(fake.warn).toHaveBeenCalledTimes(3);
    expect(fake.warn.mock.calls[0]?.[1]).toMatchObject({ errorName: "Error" });
    expect(JSON.stringify(fake.warn.mock.calls)).not.toContain("db down");
  });

  it("still saves the other scores when one saveScore call rejects", async () => {
    let calls = 0;
    const saveScore = mock((_score: unknown) =>
      ++calls === 1 ? Promise.reject(new Error("flaky")) : Promise.resolve({}),
    );
    const fake = createFakeMastra(
      () => Promise.resolve({ saveScore }),
      saveScore,
    );

    await recordMetrics({ ...baseInput, mastra: fake.mastra });

    expect(saveScore).toHaveBeenCalledTimes(3);
    expect(fake.warn).toHaveBeenCalledTimes(1);
  });

  it("returns the metrics file key when the scores store cannot be opened", async () => {
    const fake = createFakeMastra(() =>
      Promise.reject(new Error("no storage")),
    );

    const metricsFileKey = await recordMetrics({
      ...baseInput,
      mastra: fake.mastra,
    });

    expect(metricsFileKey).toBeString();
    expect(fake.warn).toHaveBeenCalledTimes(1);
    expect(fake.warn.mock.calls[0]?.[1]).toMatchObject({
      errorName: "Error",
    });
    expect(JSON.stringify(fake.warn.mock.calls)).not.toContain("no storage");
  });
});
