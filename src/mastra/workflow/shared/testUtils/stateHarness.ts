import { mock } from "bun:test";
import type { WorkflowState } from "../schemas/workflowStateSchema";

export const createStateHarness = (initial: Partial<WorkflowState> = {}) => {
  let current: WorkflowState = {
    runMetrics: {},
    startedAt: new Date().toISOString(),
    totalTemplateColumns: 1,
    ...initial,
  };
  const setState = mock(async (next: WorkflowState): Promise<void> => {
    current = { ...current, ...next };
  });

  return {
    setState,
    get state(): WorkflowState {
      return current;
    },
  };
};
