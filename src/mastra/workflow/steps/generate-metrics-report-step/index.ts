import { createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { cellValidationResultsSchema } from "../../shared/schemas/validationSchema";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { recordMetrics } from "../../../metrics/record";
import { cleanupIntermediateFiles } from "../../shared/utils/cleanupIntermediateFiles";
import { getOutputFilePath } from "../../shared/storage";
import { completedOutputSchema } from "../../shared/schemas/workflowOutputSchema";

export const generateMetricsReportStep = createStep({
  id: "generate-metrics-report-step",
  inputSchema: z.object({
    outputFileKey: z.string(),
    autoFixed: cellValidationResultsSchema,
    appliedFixes: cellValidationResultsSchema,
    unresolved: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
    intermediateFileKeys: z.array(z.string().optional()),
  }),
  outputSchema: completedOutputSchema,
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, mastra, runId }) => {
    const {
      outputFileKey,
      autoFixed,
      appliedFixes,
      unresolved,
      approvedMappings,
      intermediateFileKeys,
    } = inputData;

    const metricsFileKey = await recordMetrics({
      autoFixed,
      appliedFixes,
      ...state,
      mastra,
      runId,
    });

    await cleanupIntermediateFiles(
      intermediateFileKeys.filter((key) => key !== outputFileKey),
    );

    return {
      status: "completed" as const,
      outputFileKey,
      outputFilePath: getOutputFilePath(outputFileKey),
      metricsFileKey,
      metricsFilePath: getOutputFilePath(metricsFileKey),
      autoFixed,
      appliedFixes,
      unresolved,
      approvedMappings,
    };
  },
});
