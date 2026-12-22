import { createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { cellValidationResultsSchema } from "../../shared/schemas/validationSchema";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { resumeApproveCellValuesFixesStepSchema } from "./schema";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { markSuspended, settleHumanWait } from "../../shared/utils/humanWait";
import { recordMetrics } from "../../../metrics/record";
import { templateColumnsSchema } from "../../shared/schemas/templateSchema";
import { getStepLogger } from "../../shared/utils/getStepLogger";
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
    unresolved: cellValidationResultsSchema,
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

    const log = getStepLogger(mastra, {
      step: "approve-cell-values-fixes",
      runId,
    });

    if (!resumeData) {
      if (proposedFixes.length === 0) {
        log.info("Cell fixes auto-approved, nothing to review", {
          proposedCount: 0,
        });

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

      const withProposal = proposedFixes.filter(
        (fix) => fix.fixedValue !== undefined,
      );
      const unresolved = proposedFixes.filter(
        (fix) => fix.fixedValue === undefined,
      );

      log.info("Cell fixes suspended for review", {
        proposedCount: withProposal.length,
        unresolvedCount: unresolved.length,
      });

      await setState(markSuspended(state));

      return suspend({ proposedFixes: withProposal, unresolved, autoFixed });
    }

    const { action } = resumeData;
    const settled = settleHumanWait(state);

    log.info("Cell fixes resumed", { action });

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
    let humanFixedCount = 0;

    if (resumeData.action === "revise") {
      const revision = reviseFixes({
        proposed: proposedFixes,
        corrections: resumeData.correctedFixes,
        templateColumns,
      });

      if (!revision.ok) {
        log.warn("Cell fixes revision rejected", {
          errorCount: revision.errors.length,
        });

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

      log.info("Cell fixes revision accepted", {
        correctionCount: resumeData.correctedFixes.length,
      });

      approvedFixes = revision.fixes;
      humanFixedCount = revision.fixes.filter(
        (fix, index) => fix.fixedValue !== proposedFixes[index].fixedValue,
      ).length;
    }

    await setState({
      ...settled,
      runMetrics: {
        ...state.runMetrics,
        approveCellFixesHitl: {
          suspended: true,
          ...(humanFixedCount > 0 && { humanFixedCount }),
        },
      },
    });

    return { approvedFixes, autoFixed, approvedMappings, validatedFileKey };
  },
});
