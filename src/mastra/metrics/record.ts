import type { Mastra } from "@mastra/core";
import type { CellValidationResults } from "../workflow/shared/schemas/validationSchema";
import type { RunMetricsAccumulator } from "./schemas";
import { runMetricsSchema, type RunMetrics } from "./schemas";
import { writeMetricsReport } from "./report";
import { mappingCoverageScorer } from "./scorers/mappingCoverage";
import { efficiencyScorer } from "./scorers/efficiency";
import { hitlBurdenScorer } from "./scorers/hitlBurden";
import { CSV_FIELD_MAPPER_WORKFLOW_ID } from "../workflow/shared/constants";
import { getStepLogger } from "../workflow/shared/utils/getStepLogger";

interface RecordMetricsInput {
  autoFixed?: CellValidationResults;
  appliedFixes?: CellValidationResults;
  startedAt: string;
  totalTemplateColumns: number;
  humanWaitMs?: number;
  runMetrics?: RunMetricsAccumulator;
  mastra?: Mastra;
  runId: string;
}

export async function recordMetrics(
  input: RecordMetricsInput,
): Promise<string> {
  const {
    autoFixed = [],
    appliedFixes = [],
    startedAt,
    totalTemplateColumns,
    humanWaitMs: rawHumanWaitMs = 0,
    runMetrics: accumulator,
    mastra,
    runId,
  } = input;

  const totalDurationMs = Date.now() - new Date(startedAt).getTime();
  const humanWaitMs = Math.min(rawHumanWaitMs, totalDurationMs);
  const processingMs = totalDurationMs - humanWaitMs;

  const col = accumulator?.columnMappingLlm;
  const cellCounts = accumulator?.cellValidationCounts;
  const cellFixes = accumulator?.cellFixesLlm;
  const approvMapping = accumulator?.approveMappingHitl;
  const approvCellFixes = accumulator?.approveCellFixesHitl;

  const totalInputTokens =
    (col?.inputTokens ?? 0) + (cellFixes?.inputTokens ?? 0);
  const totalOutputTokens =
    (col?.outputTokens ?? 0) + (cellFixes?.outputTokens ?? 0);

  const humanFixed = approvCellFixes?.humanFixedCount ?? 0;
  const llmFixed = Math.max(0, appliedFixes.length - humanFixed);
  const autoFixedCount = cellCounts?.autoFixedCount ?? autoFixed.length;
  const needsReviewCount = cellCounts?.needsReviewCount ?? 0;
  const unresolved = Math.max(0, needsReviewCount - appliedFixes.length);
  const totalCellsChecked = autoFixedCount + needsReviewCount;

  const runMetrics: RunMetrics = {
    runId,
    timestamp: new Date().toISOString(),
    implementation: "workflow",
    accuracy: {
      columnMapping: {
        totalTemplateColumns,
        aliasDictMapped: col?.aliasDictMapped ?? 0,
        llmMapped: col?.llmMapped ?? 0,
        unmapped: col?.unmapped ?? 0,
        avgLlmConfidence: col?.avgLlmConfidence ?? null,
      },
      cellValidation: {
        totalCellsChecked,
        autoFixed: autoFixedCount,
        llmFixed,
        humanFixed,
        unresolved,
      },
    },
    efficiency: {
      totalDurationMs,
      humanWaitMs,
      processingMs,
      llmCalls: {
        columnMapping:
          col != null
            ? {
                called: col.llmCalled,
                inputTokens: col.inputTokens,
                outputTokens: col.outputTokens,
                durationMs: col.durationMs,
                error: col.llmError,
              }
            : null,
        cellValueFixes:
          cellFixes != null
            ? {
                called: cellFixes.llmCalled,
                inputTokens: cellFixes.inputTokens,
                outputTokens: cellFixes.outputTokens,
                durationMs: cellFixes.durationMs,
                error: cellFixes.llmError,
              }
            : null,
      },
      totalInputTokens,
      totalOutputTokens,
    },
    hitl: {
      columnMappingApprovalTriggered: approvMapping?.suspended ?? false,
      columnMappingRevisionCount: approvMapping?.revisionCount ?? 0,
      cellValueFixesApprovalTriggered: approvCellFixes?.suspended ?? false,
    },
  };

  runMetricsSchema.parse(runMetrics);

  const metricsFileKey = await writeMetricsReport(runMetrics);

  if (mastra) {
    await saveScores(mastra, runMetrics, runId);
  }

  return metricsFileKey;
}

const getErrorName = (error: unknown): string =>
  error instanceof Error ? error.name : typeof error;

const SCORERS = [mappingCoverageScorer, efficiencyScorer, hitlBurdenScorer];

async function saveScores(
  mastra: Mastra,
  runMetrics: RunMetrics,
  runId: string,
): Promise<void> {
  const log = getStepLogger(mastra, { step: "record-metrics", runId });

  try {
    const scoresStore = await mastra.getStorage()?.getStore("scores");
    if (!scoresStore) return;

    await Promise.all(
      SCORERS.map(async (scorer) => {
        try {
          const { score } = await scorer.run({ output: runMetrics, runId });
          await scoresStore.saveScore({
            runId,
            entityId: CSV_FIELD_MAPPER_WORKFLOW_ID,
            entityType: "WORKFLOW",
            entity: { id: CSV_FIELD_MAPPER_WORKFLOW_ID },
            output: runMetrics,
            source: "LIVE",
            scorerId: scorer.id,
            scorer: { id: scorer.id, name: scorer.name },
            score: score ?? 0,
          });
        } catch (error) {
          log.warn("Failed to save score", {
            scorerId: scorer.id,
            errorName: getErrorName(error),
          });
        }
      }),
    );
  } catch (error) {
    log.warn("Failed to access scores store", {
      errorName: getErrorName(error),
    });
  }
}
