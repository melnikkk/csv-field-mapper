import { createStep } from "@mastra/core/workflows";
import Papa from "papaparse";
import { z } from "zod";
import { recordMetrics } from "../../../metrics/record";
import { workflowStateSchema } from "../../shared/schemas/workflowStateSchema";
import { getInputStore } from "../../shared/storage";
import { getStepLogger } from "../../shared/utils/getStepLogger";
import {
  DUPLICATE_HEADERS_PREFIX,
  EMPTY_FILE,
  EXTRA_VALUES_PREFIX,
  FILE_KEY_NOT_FOUND,
  FILE_NOT_UTF8,
  FILE_TOO_LARGE,
  MALFORMED_QUOTES,
  REPORTED_ROW_COUNT,
  SAMPLE_ROW_COUNT,
} from "./constants";
import { findDuplicateHeaders, findRowsWithExtraValues } from "./utils";
import { failedOutput } from "../../shared/utils/workflowOutputs";

export const analyzeCsvStep = createStep({
  id: "analyze-csv",
  inputSchema: z.object({
    fileKey: z.string().nonempty(),
    maxFileSize: z.number().positive(),
  }),
  outputSchema: z.object({
    headerRow: z.array(z.string()),
    sampleRows: z.array(z.array(z.string())),
    totalRows: z.number(),
  }),
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, bail, mastra, runId }) => {
    const { fileKey, maxFileSize } = inputData;
    const log = getStepLogger(mastra, { step: "analyze-csv", runId });

    const bailWithReason = async (reason: string) => {
      const reasonPrefix = [DUPLICATE_HEADERS_PREFIX, EXTRA_VALUES_PREFIX].find(
        (prefix) => reason.startsWith(prefix),
      );

      log.warn("CSV analysis bailed", {
        reasonCategory: reasonPrefix?.trim() ?? reason,
      });
      const metricsFileKey = await recordMetrics({
        ...state,
        mastra,
        runId,
      });
      return bail(
        failedOutput({ reason, metricsFileKey, stage: "analyze-csv" }),
      );
    };

    const inputStore = getInputStore();

    if (!(await inputStore.exists(fileKey))) {
      return bailWithReason(FILE_KEY_NOT_FOUND);
    }

    if ((await inputStore.size(fileKey)) > maxFileSize) {
      return bailWithReason(FILE_TOO_LARGE);
    }

    const content = await inputStore.get(fileKey);

    if (content.includes("�")) {
      return bailWithReason(FILE_NOT_UTF8);
    }

    const { data, errors } = Papa.parse<Array<string>>(content, {
      header: false,
      skipEmptyLines: true,
    });

    if (errors.some((error) => error.type === "Quotes")) {
      return bailWithReason(MALFORMED_QUOTES);
    }

    if (data.length === 0) {
      return bailWithReason(EMPTY_FILE);
    }

    const [headerRow, ...dataRows] = data;

    const duplicates = findDuplicateHeaders(headerRow);

    if (duplicates.length > 0) {
      return bailWithReason(
        `${DUPLICATE_HEADERS_PREFIX}${duplicates.join(", ")}`,
      );
    }

    const overflowingRows = findRowsWithExtraValues(dataRows, headerRow.length);

    if (overflowingRows.length > 0) {
      return bailWithReason(
        `${EXTRA_VALUES_PREFIX}${overflowingRows.slice(0, REPORTED_ROW_COUNT).join(", ")}`,
      );
    }

    log.info("CSV analyzed", {
      columnCount: headerRow.length,
      rowCount: dataRows.length,
    });

    return {
      headerRow,
      sampleRows: dataRows.slice(0, SAMPLE_ROW_COUNT),
      totalRows: dataRows.length,
    };
  },
});
