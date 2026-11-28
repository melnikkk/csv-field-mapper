import { z } from "zod";
import { cellValidationResultsSchema } from "./validationSchema";
import { mappingResultsSchema } from "./mappingSchema";

export const workflowOutputSchema = z.object({
  outputFileKey: z.string().optional(),
  outputFilePath: z.string().optional(),
  autoFixed: cellValidationResultsSchema.optional(),
  appliedFixes: cellValidationResultsSchema.optional(),
  approvedMappings: mappingResultsSchema.optional(),
  reason: z.string().optional(),
  metricsFileKey: z.string().optional(),
  metricsFilePath: z.string().optional(),
});
