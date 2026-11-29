import { describe, expect, it } from "bun:test";
import { markSuspended, settleHumanWait } from "../humanWait";
import type { WorkflowState } from "../../schemas/workflowStateSchema";

const base: WorkflowState = {
  runMetrics: {},
  startedAt: "2026-01-01T00:00:00.000Z",
  totalTemplateColumns: 2,
  humanWaitMs: 0,
};

describe("humanWait", () => {
  it("accumulates wait across multiple suspensions", () => {
    const first = settleHumanWait(markSuspended(base, 1_000), 1_500);
    const second = settleHumanWait(markSuspended(first, 2_000), 2_300);
    expect(second.humanWaitMs).toBe(800);
  });

  it("adds nothing when no suspension was recorded", () => {
    expect(settleHumanWait(base, 5_000).humanWaitMs).toBe(0);
  });

  it("preserves the rest of the state", () => {
    const marked = markSuspended(base, 1);
    expect(marked.startedAt).toBe(base.startedAt);
    expect(marked.totalTemplateColumns).toBe(2);
  });
});
