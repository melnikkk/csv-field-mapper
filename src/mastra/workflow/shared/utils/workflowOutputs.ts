import { getOutputFilePath } from "../storage";
import type {
  AbortedOutput,
  FailedOutput,
} from "../schemas/workflowOutputSchema";

interface BailOutputInput<TStage> {
  reason: string;
  metricsFileKey: string;
  stage: TStage;
}

export const abortedOutput = ({
  reason,
  metricsFileKey,
  stage,
}: BailOutputInput<AbortedOutput["abortedAt"]>): AbortedOutput => ({
  status: "aborted",
  reason,
  metricsFileKey,
  metricsFilePath: getOutputFilePath(metricsFileKey),
  abortedAt: stage,
});

export const failedOutput = ({
  reason,
  metricsFileKey,
  stage,
}: BailOutputInput<FailedOutput["failedAt"]>): FailedOutput => ({
  status: "failed",
  reason,
  metricsFileKey,
  metricsFilePath: getOutputFilePath(metricsFileKey),
  failedAt: stage,
});
