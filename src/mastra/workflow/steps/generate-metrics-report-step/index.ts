import { createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { cellValidationResultsSchema } from "../../shared/schemas/validationSchema";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { recordMetrics } from "../../../metrics/record";
import { cleanupIntermediateFiles } from "../../shared/utils/cleanupIntermediateFiles";

export const generateMetricsReportStep = createStep({
  id: "generate-metrics-report-step",
  inputSchema: z.object({
    outputFilePath: z.string(),
    autoFixed: cellValidationResultsSchema,
    appliedFixes: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
    intermediateFilePaths: z.array(z.string().optional()),
  }),
  outputSchema: z.object({
    outputFilePath: z.string(),
    metricsFilePath: z.string(),
    autoFixed: cellValidationResultsSchema,
    appliedFixes: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
  }),
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, mastra, runId }) => {
    const {
      outputFilePath,
      autoFixed,
      appliedFixes,
      approvedMappings,
      intermediateFilePaths,
    } = inputData;

    const metricsFilePath = await recordMetrics({
      outputFilePath,
      autoFixed,
      appliedFixes,
      ...state,
      mastra,
      workflowRunId: runId,
    });

    await cleanupIntermediateFiles(
      intermediateFilePaths.filter((path) => path !== outputFilePath),
    );

    return {
      outputFilePath,
      metricsFilePath,
      autoFixed,
      appliedFixes,
      approvedMappings,
    };
  },
});
