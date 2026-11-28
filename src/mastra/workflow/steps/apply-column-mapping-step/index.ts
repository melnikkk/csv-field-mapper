import { createStep } from "@mastra/core/workflows";
import { randomUUID } from "crypto";
import { getInputStore, getOutputStore } from "../../shared/storage";
import Papa from "papaparse";
import { z } from "zod";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { recordMetrics } from "../../../metrics/record";
import { failedOutput } from "../../shared/utils/workflowOutputs";

export const applyColumnMappingStep = createStep({
  id: "apply-column-mapping-step",
  inputSchema: z.object({
    fileKey: z.string(),
    approvedMappings: mappingResultsSchema,
  }),
  outputSchema: z.object({
    mappedFileKey: z.string(),
    approvedMappings: mappingResultsSchema,
  }),
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, bail, mastra, runId }) => {
    const { fileKey, approvedMappings } = inputData;

    const missingRequired = approvedMappings
      .filter(
        (mapping) =>
          mapping.templateColumn.required && mapping.csvHeader === undefined,
      )
      .map((mapping) => mapping.templateColumn.title);

    if (missingRequired.length > 0) {
      const metricsFileKey = await recordMetrics({
        ...state,
        mastra,
        runId,
      });

      return bail(
        failedOutput({
          reason: `Required columns not mapped: ${missingRequired.join(", ")}`,
          metricsFileKey,
          stage: "apply-column-mapping",
        }),
      );
    }

    const content = await getInputStore().get(fileKey);
    const { data } = Papa.parse<string[]>(content, {
      header: false,
      skipEmptyLines: true,
    });

    const [headerRow = [], ...dataRows] = data;
    const headerIndex = new Map(headerRow.map((header, i) => [header, i]));

    const activeMappings = approvedMappings.filter(
      (mapping) => mapping.csvHeader !== undefined,
    );

    const headers = activeMappings.map(
      (mapping) => mapping.templateColumn.title,
    );

    const rows = dataRows.map((row) =>
      activeMappings.map((mapping) => {
        const idx = headerIndex.get(mapping.csvHeader!);
        return idx !== undefined ? (row[idx] ?? "") : "";
      }),
    );

    const mappedFileKey = `csv-mapper-${randomUUID()}.csv`;

    await getOutputStore().put(mappedFileKey, Papa.unparse([headers, ...rows]));

    return { mappedFileKey, approvedMappings };
  },
});
