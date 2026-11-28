import type { WorkflowState } from "../schemas/workflowStateSchema";

export function markSuspended(
  state: WorkflowState,
  now: number = Date.now(),
): WorkflowState {
  return { ...state, suspendedAt: now };
}

export function settleHumanWait(
  state: WorkflowState,
  now: number = Date.now(),
): WorkflowState {
  const waited =
    state.suspendedAt != null ? Math.max(0, now - state.suspendedAt) : 0;
  return { ...state, humanWaitMs: (state.humanWaitMs ?? 0) + waited };
}
