import { createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { resumeApproveColumnMappingStepSchema } from "./schema";
import { isMappingResultsFullyConfident } from "./utils";
import { markSuspended, settleHumanWait } from "../../shared/utils/humanWait";
import { recordMetrics } from "../../../metrics/record";
import { templateColumnsSchema } from "../../shared/schemas/templateSchema";
import { reviseMappings } from "./reviseMappings";

export const approveColumnMappingStep = createStep({
  id: "approve-column-mapping-step",
  inputSchema: z.object({
    mappingResults: mappingResultsSchema,
    templateColumns: templateColumnsSchema,
    headerRow: z.array(z.string()),
  }),
  outputSchema: z.object({
    approvedMappings: mappingResultsSchema.optional(),
    outputFilePath: z.string().optional(),
    reason: z.string().optional(),
  }),
  stateSchema: workflowStateSchema,
  suspendSchema: z.object({ mappingResults: mappingResultsSchema }),
  resumeSchema: resumeApproveColumnMappingStepSchema,
  execute: async ({
    inputData,
    state,
    setState,
    suspend,
    resumeData,
    bail,
    mastra,
    runId,
  }) => {
    const { mappingResults, templateColumns, headerRow } = inputData;

    if (!resumeData) {
      if (isMappingResultsFullyConfident(mappingResults)) {
        await setState({
          ...state,
          runMetrics: {
            ...state.runMetrics,
            approveMappingHitl: { suspended: false, revisionCount: 0 },
          },
        });

        return { approvedMappings: mappingResults };
      }

      await setState(markSuspended(state));

      return suspend({ mappingResults });
    }

    const { action } = resumeData;
    const settled = settleHumanWait(state);

    if (action === "abort") {
      await recordMetrics({
        ...settled,
        runMetrics: {
          ...state.runMetrics,
          approveMappingHitl: { suspended: true, revisionCount: 0 },
        },
        mastra,
        runId,
      });

      return bail({
        outputFilePath: undefined,
        reason: "User aborted column mapping",
      });
    }

    let approvedMappings = mappingResults;

    if (action === "revise") {
      const revision = reviseMappings({
        proposed: mappingResults,
        corrections: resumeData.correctedMappings,
        templateColumns,
        headerRow,
      });

      if (!revision.ok) {
        await recordMetrics({
          ...settled,
          runMetrics: {
            ...state.runMetrics,
            approveMappingHitl: { suspended: true, revisionCount: 0 },
          },
          mastra,
          runId,
        });

        return bail({
          reason: `Invalid column mapping revision: ${revision.errors.join("; ")}`,
        });
      }

      approvedMappings = revision.mappings;
    }

    await setState({
      ...settled,
      runMetrics: {
        ...state.runMetrics,
        approveMappingHitl: {
          suspended: true,
          revisionCount: action === "revise" ? 1 : 0,
        },
      },
    });

    return { approvedMappings };
  },
});
