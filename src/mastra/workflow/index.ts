import { createWorkflow } from "@mastra/core/workflows";
import { analyzeCsvStep } from "./steps/analyze-csv-step";
import { proposeColumnMappingStep } from "./steps/propose-column-mapping-step";
import { approveColumnMappingStep } from "./steps/approve-column-mapping-step";
import { applyColumnMappingStep } from "./steps/apply-column-mapping-step";
import { validateCellValuesStep } from "./steps/validate-cell-values-step";
import { proposeCellValuesFixesStep } from "./steps/propose-cell-values-fixes-step";
import { approveCellValuesFixesStep } from "./steps/approve-cell-values-fixes-step";
import { applyCellValuesFixesStep } from "./steps/apply-cell-values-fixes-step";
import { generateMetricsReportStep } from "./steps/generate-metrics-report-step";
import {
  WorkflowInputData,
  workflowInputDataSchema,
} from "./shared/schemas/workflowInputSchema";
import { workflowOutputSchema } from "./shared/schemas/workflowOutputSchema";
import { CSV_FIELD_MAPPER_WORKFLOW_ID } from "./shared/constants";
import { workflowStateSchema } from "./shared/schemas/workflowStateSchema";

export const csvFieldMapperWorkflow = createWorkflow({
  id: CSV_FIELD_MAPPER_WORKFLOW_ID,
  inputSchema: workflowInputDataSchema,
  outputSchema: workflowOutputSchema,
  stateSchema: workflowStateSchema.partial(),
});

csvFieldMapperWorkflow
  .map(async ({ inputData, state, setState, getInitData }) => {
    await setState({
      ...state,
      runMetrics: {},
      humanWaitMs: 0,
      startedAt: getInitData<WorkflowInputData>().startedAt,
      totalTemplateColumns: inputData.template.columns.length,
    });

    return {
      fileKey: inputData.fileKey,
      maxFileSize: inputData.template.maxFileSize,
    };
  })
  .then(analyzeCsvStep)
  .map(async ({ inputData, getInitData }) => ({
    headerRow: inputData.headerRow,
    sampleRows: inputData.sampleRows,
    templateColumns: getInitData<WorkflowInputData>().template.columns,
    aliasDictionary: getInitData<WorkflowInputData>().template.aliasDictionary,
  }))
  .then(proposeColumnMappingStep)
  .map(async ({ inputData, getInitData, getStepResult }) => ({
    mappingResults: inputData.mappingResults,
    templateColumns: getInitData<WorkflowInputData>().template.columns,
    headerRow: getStepResult(analyzeCsvStep).headerRow,
  }))
  .then(approveColumnMappingStep)
  .map(async ({ inputData, getInitData }) => ({
    fileKey: getInitData<WorkflowInputData>().fileKey,
    approvedMappings: inputData.approvedMappings,
  }))
  .then(applyColumnMappingStep)
  .map(async ({ inputData, getInitData }) => ({
    mappedFileKey: inputData.mappedFileKey,
    approvedMappings: inputData.approvedMappings,
    templateColumns: getInitData<WorkflowInputData>().template.columns,
  }))
  .then(validateCellValuesStep)
  .map(async ({ inputData, getInitData }) => ({
    needsReview: inputData.needsReview,
    autoFixed: inputData.autoFixed,
    approvedMappings: inputData.approvedMappings,
    validatedFileKey: inputData.validatedFileKey,
    templateColumns: getInitData<WorkflowInputData>().template.columns,
  }))
  .then(proposeCellValuesFixesStep)
  .map(async ({ inputData, getInitData }) => ({
    proposedFixes: inputData.proposedFixes,
    autoFixed: inputData.autoFixed,
    approvedMappings: inputData.approvedMappings,
    validatedFileKey: inputData.validatedFileKey,
    templateColumns: getInitData<WorkflowInputData>().template.columns,
  }))
  .then(approveCellValuesFixesStep)
  .then(applyCellValuesFixesStep)
  .map(async ({ inputData, getStepResult }) => ({
    outputFileKey: inputData.outputFileKey,
    intermediateFileKeys: [
      getStepResult(applyColumnMappingStep).mappedFileKey,
      getStepResult(validateCellValuesStep).validatedFileKey,
    ],
    autoFixed: inputData.autoFixed,
    appliedFixes: inputData.appliedFixes,
    unresolved: inputData.unresolved,
    approvedMappings: inputData.approvedMappings,
  }))
  .then(generateMetricsReportStep)
  .commit();
