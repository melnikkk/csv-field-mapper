import { createStep } from "@mastra/core/workflows";
import { randomUUID } from "crypto";
import Papa from "papaparse";
import { z } from "zod";
import { getOutputStore } from "../../shared/storage";
import { cellValidationResultsSchema } from "../../shared/schemas/validationSchema";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";

export const applyCellValuesFixesStep = createStep({
  id: "apply-cell-values-fixes-step",
  inputSchema: z.object({
    approvedFixes: cellValidationResultsSchema,
    autoFixed: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
    validatedFileKey: z.string(),
  }),
  outputSchema: z.object({
    outputFileKey: z.string(),
    autoFixed: cellValidationResultsSchema,
    appliedFixes: cellValidationResultsSchema,
    unresolved: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
  }),
  execute: async ({ inputData }) => {
    const { approvedFixes, autoFixed, approvedMappings, validatedFileKey } =
      inputData;

    const outputStore = getOutputStore();
    const applicableFixes = approvedFixes.filter(
      (fix) => fix.fixedValue !== undefined,
    );
    const unresolved = approvedFixes.filter(
      (fix) => fix.fixedValue === undefined,
    );

    if (applicableFixes.length === 0) {
      return {
        autoFixed,
        approvedMappings,
        outputFileKey: validatedFileKey,
        appliedFixes: [],
        unresolved,
      };
    }

    const content = await outputStore.get(validatedFileKey);
    const { data } = Papa.parse<Array<string>>(content, {
      header: false,
      skipEmptyLines: true,
    });

    const [headers = [], ...dataRows] = data;
    const outputRows = dataRows.map((row) => [...row]);
    const headerIndex = new Map(headers.map((header, i) => [header, i]));

    for (const fix of applicableFixes) {
      const colIdx = headerIndex.get(fix.columnTitle);

      if (colIdx !== undefined && fix.rowIndex < outputRows.length) {
        outputRows[fix.rowIndex][colIdx] = fix.fixedValue!;
      }
    }

    const outputFileKey = `csv-mapper-final-${randomUUID()}.csv`;

    await outputStore.put(
      outputFileKey,
      Papa.unparse([headers, ...outputRows]),
    );

    return {
      outputFileKey,
      autoFixed,
      appliedFixes: applicableFixes,
      unresolved,
      approvedMappings,
    };
  },
});
