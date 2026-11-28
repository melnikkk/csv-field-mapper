import { createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { cellValidationResultsSchema } from "../../shared/schemas/validationSchema";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { recordMetrics } from "../../../metrics/record";
import { cleanupIntermediateFiles } from "../../shared/utils/cleanupIntermediateFiles";
import { getOutputFilePath } from "../../shared/storage";

export const generateMetricsReportStep = createStep({
  id: "generate-metrics-report-step",
  inputSchema: z.object({
    outputFileKey: z.string(),
    autoFixed: cellValidationResultsSchema,
    appliedFixes: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
    intermediateFileKeys: z.array(z.string().optional()),
  }),
  outputSchema: z.object({
    outputFileKey: z.string(),
    outputFilePath: z.string(),
    metricsFileKey: z.string(),
    metricsFilePath: z.string(),
    autoFixed: cellValidationResultsSchema,
    appliedFixes: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
  }),
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, mastra, runId }) => {
    const {
      outputFileKey,
      autoFixed,
      appliedFixes,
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
      outputFileKey,
      outputFilePath: getOutputFilePath(outputFileKey),
      metricsFileKey,
      metricsFilePath: getOutputFilePath(metricsFileKey),
      autoFixed,
      appliedFixes,
      approvedMappings,
    };
  },
});
