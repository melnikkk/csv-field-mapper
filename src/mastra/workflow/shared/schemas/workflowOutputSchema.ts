import { z } from "zod";
import { cellValidationResultsSchema } from "./validationSchema";
import { mappingResultsSchema } from "./mappingSchema";

const metricsFieldsShape = {
  metricsFileKey: z.string(),
  metricsFilePath: z.string(),
};

export const completedOutputSchema = z.object({
  status: z.literal("completed"),
  outputFileKey: z.string(),
  outputFilePath: z.string(),
  ...metricsFieldsShape,
  autoFixed: cellValidationResultsSchema,
  appliedFixes: cellValidationResultsSchema,
  unresolved: cellValidationResultsSchema,
  approvedMappings: mappingResultsSchema,
});

export const abortedOutputSchema = z.object({
  status: z.literal("aborted"),
  reason: z.string(),
  ...metricsFieldsShape,
  abortedAt: z.enum(["column-mapping", "cell-fixes"]),
});

export const failedOutputSchema = z.object({
  status: z.literal("failed"),
  reason: z.string(),
  ...metricsFieldsShape,
  failedAt: z.enum([
    "analyze-csv",
    "approve-column-mapping",
    "apply-column-mapping",
    "approve-cell-values-fixes",
  ]),
});

export const workflowOutputSchema = z.discriminatedUnion("status", [
  completedOutputSchema,
  abortedOutputSchema,
  failedOutputSchema,
]);

export type CompletedOutput = z.infer<typeof completedOutputSchema>;
export type AbortedOutput = z.infer<typeof abortedOutputSchema>;
export type FailedOutput = z.infer<typeof failedOutputSchema>;
export type WorkflowOutput = z.infer<typeof workflowOutputSchema>;
