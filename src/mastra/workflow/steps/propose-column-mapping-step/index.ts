import { z } from "zod";
import { createStep } from "@mastra/core/workflows";
import { Output } from "ai";
import {
  templateColumnsSchema,
  aliasDictionarySchema,
} from "../../shared/schemas/templateSchema";
import { llmMapSuggestionSchema } from "./schema";
import {
  getUnmappedTemplateColumnTitles,
  getUnresolvedCsvHeadersWithSamples,
  mapColumnsBasedOnDictionary,
} from "./utils";
import { rowSchema, rowsSchema } from "../../shared/schemas/rowsSchema";
import { getModel } from "../../../models";
import { buildColumnMappingPrompt } from "./prompts";
import {
  MappingResults,
  mappingResultsSchema,
} from "../../shared/schemas/mappingSchema";
import {
  generateTextWithRetry,
  getErrorName,
} from "../../shared/utils/generateTextWithRetry";
import { getStepLogger } from "../../shared/utils/getStepLogger";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";

// Only alias and exact-title matches are certain; any LLM mapping goes to a human.
const LLM_MAX_CONFIDENCE = 0.99;

export const proposeColumnMappingStep = createStep({
  id: "propose-column-mapping",
  inputSchema: z.object({
    headerRow: rowSchema,
    sampleRows: rowsSchema,
    templateColumns: templateColumnsSchema,
    aliasDictionary: aliasDictionarySchema.optional(),
  }),
  outputSchema: z.object({
    mappingResults: mappingResultsSchema,
  }),
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, setState, mastra, runId }) => {
    const log = getStepLogger(mastra, {
      step: "propose-column-mapping",
      runId,
    });
    const { headerRow, templateColumns, aliasDictionary, sampleRows } =
      inputData;

    const mappingResults: MappingResults = mapColumnsBasedOnDictionary(
      headerRow,
      templateColumns,
      aliasDictionary,
    );

    const aliasDictMappedHeaders = new Set(
      mappingResults
        .filter((r) => r.csvHeader !== undefined)
        .map((r) => r.csvHeader as string),
    );

    const unmappedTemplateColumnTitles =
      getUnmappedTemplateColumnTitles(mappingResults);

    const unresolvedHeadersWithSamples = getUnresolvedCsvHeadersWithSamples(
      headerRow,
      mappingResults,
      sampleRows,
    );

    if (
      unmappedTemplateColumnTitles.length === 0 ||
      unresolvedHeadersWithSamples.length === 0
    ) {
      log.info("Column mapping resolved without LLM", {
        aliasDictMapped: aliasDictMappedHeaders.size,
        unmapped: unmappedTemplateColumnTitles.length,
        llmCalled: false,
      });

      await setState({
        ...state,
        runMetrics: {
          ...state.runMetrics,
          columnMappingLlm: {
            aliasDictMapped: aliasDictMappedHeaders.size,
            llmMapped: 0,
            unmapped: unmappedTemplateColumnTitles.length,
            avgLlmConfidence: null,
            llmCalled: false,
            inputTokens: 0,
            outputTokens: 0,
            durationMs: 0,
          },
        },
      });

      return { mappingResults };
    }

    const t0 = performance.now();
    let suggestions: z.infer<typeof llmMapSuggestionSchema> = { mappings: [] };
    let usage: { inputTokens?: number; outputTokens?: number } | undefined;
    let llmError: string | undefined;
    try {
      const result = await generateTextWithRetry(
        {
          model: getModel(),
          output: Output.object({ schema: llmMapSuggestionSchema }),
          prompt: buildColumnMappingPrompt(
            unresolvedHeadersWithSamples,
            templateColumns,
          ),
        },
        { logger: log },
      );
      suggestions = result.output;
      usage = result.usage;
    } catch (error) {
      llmError = getErrorName(error);
    }
    const durationMs = performance.now() - t0;

    if (llmError !== undefined) {
      log.error("Column mapping LLM call failed", {
        unresolvedHeaderCount: unresolvedHeadersWithSamples.length,
      });
    }

    const claimedCsvHeaders = new Set(aliasDictMappedHeaders);

    for (const suggestion of suggestions.mappings) {
      if (!suggestion.templateColumnTitle) continue;
      if (!headerRow.includes(suggestion.csvHeader)) continue;
      if (suggestion.confidence < 0.4) continue;
      if (claimedCsvHeaders.has(suggestion.csvHeader)) continue;

      const entry = mappingResults.find(
        (result) =>
          result.templateColumn.title === suggestion.templateColumnTitle &&
          result.csvHeader === undefined,
      );

      if (entry) {
        entry.csvHeader = suggestion.csvHeader;
        entry.confidence = Math.min(suggestion.confidence, LLM_MAX_CONFIDENCE);
        claimedCsvHeaders.add(suggestion.csvHeader);
      }
    }

    const llmMappedEntries = mappingResults.filter(
      (r) =>
        r.csvHeader !== undefined && !aliasDictMappedHeaders.has(r.csvHeader),
    );
    const llmMappedCount = llmMappedEntries.length;
    const unmappedCount = mappingResults.filter(
      (r) => r.csvHeader === undefined,
    ).length;
    const avgLlmConfidence =
      llmMappedCount > 0
        ? llmMappedEntries.reduce((sum, e) => sum + (e.confidence ?? 0), 0) /
          llmMappedCount
        : null;

    log.info("Column mapping resolved with LLM", {
      aliasDictMapped: aliasDictMappedHeaders.size,
      llmCalled: true,
      llmMapped: llmMappedCount,
      unmapped: unmappedCount,
      unmappedTemplateColumns: mappingResults
        .filter((r) => r.csvHeader === undefined)
        .map((r) => r.templateColumn.title),
      llmFailed: llmError !== undefined,
    });

    await setState({
      ...state,
      runMetrics: {
        ...state.runMetrics,
        columnMappingLlm: {
          aliasDictMapped: aliasDictMappedHeaders.size,
          llmMapped: llmMappedCount,
          unmapped: unmappedCount,
          avgLlmConfidence,
          llmCalled: true,
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
          durationMs,
          ...(llmError !== undefined && { llmError }),
        },
      },
    });

    return { mappingResults };
  },
});
