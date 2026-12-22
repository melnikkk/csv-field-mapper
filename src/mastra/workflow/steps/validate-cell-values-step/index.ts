import { z } from "zod";
import { createStep } from "@mastra/core/workflows";
import { randomUUID } from "crypto";
import { getOutputStore } from "../../shared/storage";
import Papa from "papaparse";
import { templateColumnsSchema } from "../../shared/schemas/templateSchema";
import {
  cellValidationResultsSchema,
  type CellValidationResults,
} from "../../shared/schemas/validationSchema";
import { applyFixer, createCellValidator, isLossyFix } from "./utils";
import { CellValueValidationStatus } from "./constants";
import { mappingResultsSchema } from "../../shared/schemas/mappingSchema";
import { getStepLogger } from "../../shared/utils/getStepLogger";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";

export const validateCellValuesStep = createStep({
  id: "validate-cell-values-step",
  inputSchema: z.object({
    mappedFileKey: z.string(),
    templateColumns: templateColumnsSchema,
    approvedMappings: mappingResultsSchema,
  }),
  outputSchema: z.object({
    validatedFileKey: z.string(),
    autoFixed: cellValidationResultsSchema,
    needsReview: cellValidationResultsSchema,
    approvedMappings: mappingResultsSchema,
  }),
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, setState, mastra, runId }) => {
    const { mappedFileKey, templateColumns, approvedMappings } = inputData;

    const outputStore = getOutputStore();
    const content = await outputStore.get(mappedFileKey);
    const { data } = Papa.parse<Array<string>>(content, {
      header: false,
      skipEmptyLines: true,
    });

    const [headers = [], ...dataRows] = data;
    const templateColumnByTitle = new Map(
      templateColumns.map((col) => [col.title, col]),
    );
    const outputRows = dataRows.map((row) => [...row]);
    const autoFixed: CellValidationResults = [];
    const needsReview: CellValidationResults = [];

    for (let columnIndex = 0; columnIndex < headers.length; columnIndex++) {
      const column = templateColumnByTitle.get(headers[columnIndex]);

      if (
        !column ||
        (!column.required &&
          !column.validators?.length &&
          !column.fixerStrategy)
      ) {
        continue;
      }

      const { fixerStrategy } = column;
      const validate = createCellValidator(column);

      for (let rowIndex = 0; rowIndex < outputRows.length; rowIndex++) {
        const originalValue = outputRows[rowIndex][columnIndex] ?? "";
        const failedRules = validate(originalValue);
        const fixedValue =
          fixerStrategy && originalValue !== ""
            ? applyFixer(originalValue, fixerStrategy)
            : originalValue;

        if (
          fixerStrategy &&
          fixedValue !== originalValue &&
          !isLossyFix(originalValue, fixedValue, fixerStrategy) &&
          validate(fixedValue).length === 0
        ) {
          outputRows[rowIndex][columnIndex] = fixedValue;
          autoFixed.push({
            rowIndex: rowIndex,
            columnTitle: headers[columnIndex],
            originalValue,
            fixedValue,
            status: CellValueValidationStatus.AUTO_FIXED,
            failedRules,
          });

          continue;
        }

        if (failedRules.length === 0) {
          continue;
        }

        needsReview.push({
          rowIndex: rowIndex,
          columnTitle: headers[columnIndex],
          originalValue,
          status: CellValueValidationStatus.NEEDS_REVIEW,
          failedRules,
        });
      }
    }

    const validatedFileKey = `csv-mapper-validated-${randomUUID()}.csv`;

    await outputStore.put(
      validatedFileKey,
      Papa.unparse([headers, ...outputRows]),
    );

    getStepLogger(mastra, { step: "validate-cell-values", runId }).info(
      "Cell values validated",
      {
        autoFixedCount: autoFixed.length,
        needsReviewCount: needsReview.length,
      },
    );

    await setState({
      ...state,
      runMetrics: {
        ...state.runMetrics,
        cellValidationCounts: {
          autoFixedCount: autoFixed.length,
          needsReviewCount: needsReview.length,
        },
      },
    });

    return { validatedFileKey, autoFixed, needsReview, approvedMappings };
  },
});
