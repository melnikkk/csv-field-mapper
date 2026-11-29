import { createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { cellValidationResultsSchema } from "../../shared/schemas/validationSchema";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { resumeApproveCellValuesFixesStepSchema } from "./schema";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { markSuspended, settleHumanWait } from "../../shared/utils/humanWait";
import { recordMetrics } from "../../../metrics/record";
import { templateColumnsSchema } from "../../shared/schemas/templateSchema";
import { reviseFixes } from "./reviseFixes";
import { cleanupIntermediateFiles } from "../../shared/utils/cleanupIntermediateFiles";
import { applyColumnMappingStep } from "../apply-column-mapping-step";
import {
  abortedOutput,
  failedOutput,
} from "../../shared/utils/workflowOutputs";

export const approveCellValuesFixesStep = createStep({
  id: "approve-cell-values-fixes-step",
  inputSchema: z.object({
    proposedFixes: cellValidationResultsSchema,
    autoFixed: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
    templateColumns: templateColumnsSchema,
    validatedFileKey: z.string(),
  }),
  outputSchema: z.object({
    approvedFixes: cellValidationResultsSchema,
    autoFixed: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
    validatedFileKey: z.string(),
  }),
  stateSchema: workflowStateSchema,
  suspendSchema: z.object({
    proposedFixes: cellValidationResultsSchema,
    autoFixed: cellValidationResultsSchema,
  }),
  resumeSchema: resumeApproveCellValuesFixesStepSchema,
  execute: async ({
    inputData,
    state,
    setState,
    suspend,
    resumeData,
    bail,
    mastra,
    runId,
    getStepResult,
  }) => {
    const {
      validatedFileKey,
      proposedFixes,
      autoFixed,
      approvedMappings,
      templateColumns,
    } = inputData;

    if (!resumeData) {
      if (proposedFixes.length === 0) {
        await setState({
          ...state,
          runMetrics: {
            ...state.runMetrics,
            approveCellFixesHitl: { suspended: false },
          },
        });

        return {
          approvedFixes: [],
          autoFixed,
          approvedMappings,
          validatedFileKey,
        };
      }

      await setState(markSuspended(state));

      return suspend({ proposedFixes, autoFixed });
    }

    const { action } = resumeData;
    const settled = settleHumanWait(state);

    if (action === "abort") {
      const metricsFileKey = await recordMetrics({
        autoFixed,
        ...settled,
        runMetrics: {
          ...state.runMetrics,
          approveCellFixesHitl: { suspended: true },
        },
        mastra,
        runId,
      });

      await cleanupIntermediateFiles([
        validatedFileKey,
        getStepResult(applyColumnMappingStep)?.mappedFileKey,
      ]);

      return bail(
        abortedOutput({
          reason: "User aborted cell value fixes",
          metricsFileKey,
          stage: "cell-fixes",
        }),
      );
    }

    let approvedFixes = proposedFixes;

    if (resumeData.action === "revise") {
      const revision = reviseFixes({
        proposed: proposedFixes,
        corrections: resumeData.correctedFixes,
        templateColumns,
      });

      if (!revision.ok) {
        const metricsFileKey = await recordMetrics({
          autoFixed,
          ...settled,
          runMetrics: {
            ...state.runMetrics,
            approveCellFixesHitl: { suspended: true },
          },
          mastra,
          runId,
        });

        await cleanupIntermediateFiles([
          validatedFileKey,
          getStepResult(applyColumnMappingStep)?.mappedFileKey,
        ]);

        return bail(
          failedOutput({
            reason: `Invalid cell value fixes revision: ${revision.errors.join("; ")}`,
            metricsFileKey,
            stage: "approve-cell-values-fixes",
          }),
        );
      }

      approvedFixes = revision.fixes;
    }

    await setState({
      ...settled,
      runMetrics: {
        ...state.runMetrics,
        approveCellFixesHitl: { suspended: true },
      },
    });

    return { approvedFixes, autoFixed, approvedMappings, validatedFileKey };
  },
});
