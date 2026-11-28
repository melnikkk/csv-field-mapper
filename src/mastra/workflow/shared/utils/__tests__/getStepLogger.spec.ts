import { describe, expect, it, mock } from "bun:test";
import type { Mastra } from "@mastra/core";
import { getStepLogger } from "../getStepLogger";

describe("getStepLogger", () => {
  it("is a safe no-op without a Mastra instance", () => {
    const log = getStepLogger(undefined, { step: "s", runId: "r" });
    expect(() => log.info("message", { a: 1 })).not.toThrow();
  });

  it("merges step and runId into every entry", () => {
    const info = mock();
    const mastra = { getLogger: () => ({ info }) } as unknown as Mastra;
    getStepLogger(mastra, { step: "s", runId: "r" }).info("message", { a: 1 });
    expect(info).toHaveBeenCalledWith("message", {
      step: "s",
      runId: "r",
      a: 1,
    });
  });
});
