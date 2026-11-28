import { getOutputStore } from "../workflow/shared/storage";
import type { RunMetrics } from "./schemas";
import { MAX_EXPECTED_HITL, TOKEN_BUDGET } from "./constants";

export function computeScores(metrics: RunMetrics): {
  mappingCoverage: number;
  efficiency: number;
  hitlBurden: number;
} {
  const { totalTemplateColumns, aliasDictMapped, llmMapped, avgLlmConfidence } =
    metrics.accuracy.columnMapping;
  const mappedRatio =
    totalTemplateColumns > 0
      ? (aliasDictMapped + llmMapped) / totalTemplateColumns
      : 0;
  const confidenceBonus = avgLlmConfidence != null ? avgLlmConfidence * 0.1 : 0;
  const mappingCoverage = Math.min(1, mappedRatio + confidenceBonus);

  const { totalInputTokens, totalOutputTokens } = metrics.efficiency;
  const efficiency = Math.max(
    0,
    1 - (totalInputTokens + totalOutputTokens) / TOKEN_BUDGET,
  );

  const {
    columnMappingApprovalTriggered,
    columnMappingRevisionCount,
    cellValueFixesApprovalTriggered,
  } = metrics.hitl;
  const suspensions =
    (columnMappingApprovalTriggered ? 1 : 0) +
    (cellValueFixesApprovalTriggered ? 1 : 0);
  const hitlBurden = Math.max(
    0,
    1 - (suspensions + columnMappingRevisionCount) / MAX_EXPECTED_HITL,
  );

  return { mappingCoverage, efficiency, hitlBurden };
}

export async function writeMetricsReport(metrics: RunMetrics): Promise<string> {
  const scores = computeScores(metrics);
  const { runId, timestamp, implementation, ...rest } = metrics;
  const report = { runId, timestamp, implementation, scores, metrics: rest };
  const metricsFileKey = `csv-mapper-metrics-${runId}.json`;
  await getOutputStore().put(metricsFileKey, JSON.stringify(report, null, 2));
  return metricsFileKey;
}
