import { z } from "zod";
import { runMetricsAccumulatorSchema } from "../../../metrics/schemas";

export const workflowStateSchema = z.object({
  runMetrics: runMetricsAccumulatorSchema,
  startedAt: z.string(),
  totalTemplateColumns: z.number(),
  humanWaitMs: z.number().optional(),
  suspendedAt: z.number().optional(),
});

export type WorkflowState = z.infer<typeof workflowStateSchema>;
