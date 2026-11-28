import { mkdir, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { mock } from "bun:test";
import type { WorkflowState } from "../src/mastra/workflow/shared/schemas/workflowStateSchema";
import { loadDatasets, type EvalSample } from "../evals/dataset";
import {
  buildResults,
  formatConsoleTable,
  formatMarkdown,
  type EvalMode,
  type SampleResult,
} from "../evals/report";
import {
  countMappings,
  scoreCounts,
  sumCounts,
  type ProposedMapping,
} from "../evals/scoring";
import type { MappingResults } from "../src/mastra/workflow/shared/schemas/mappingSchema";

const RESULTS_DIR = resolve(import.meta.dir, "../evals/results");

interface ProposeStepInput {
  headerRow: Array<string>;
  sampleRows: Array<Array<string>>;
  templateColumns: EvalSample["template"]["columns"];
  aliasDictionary?: EvalSample["template"]["aliasDictionary"];
}

type ProposeStepExecute = (args: {
  inputData: ProposeStepInput;
  state: WorkflowState;
  setState: (state: WorkflowState) => Promise<void>;
}) => Promise<{ mappingResults: MappingResults }>;

const stubLlm = (): void => {
  mock.module("../src/mastra/models", () => ({
    getModel: () => "offline-stub",
  }));
  mock.module(
    "../src/mastra/workflow/shared/utils/generateTextWithRetry",
    () => ({
      generateTextWithRetry: () =>
        Promise.resolve({ output: { mappings: [] }, usage: {} }),
      getErrorMessage: (error: unknown) => String(error),
    }),
  );
};

const loadProposeStep = async (): Promise<ProposeStepExecute> => {
  const { proposeColumnMappingStep } =
    await import("../src/mastra/workflow/steps/propose-column-mapping-step");
  return proposeColumnMappingStep.execute as unknown as ProposeStepExecute;
};

const runSample = async (
  execute: ProposeStepExecute,
  sample: EvalSample,
): Promise<SampleResult> => {
  const { mappingResults } = await execute({
    inputData: {
      headerRow: sample.headerRow,
      sampleRows: sample.sampleRows,
      templateColumns: sample.template.columns,
      aliasDictionary: sample.template.aliasDictionary,
    },
    state: {
      runMetrics: {},
      startedAt: new Date().toISOString(),
      totalTemplateColumns: sample.template.columns.length,
    },
    setState: async () => {},
  });

  const proposed: ProposedMapping = Object.fromEntries(
    mappingResults.map((r) => [r.templateColumn.title, r.csvHeader]),
  );

  return {
    name: sample.name,
    description: sample.description,
    expected: sample.expected,
    proposed: Object.fromEntries(
      Object.keys(sample.expected).map((t) => [t, proposed[t] ?? null]),
    ),
    ...scoreCounts(countMappings(sample.expected, proposed)),
  };
};

const main = async (): Promise<void> => {
  const mode: EvalMode = process.argv.includes("--offline") ? "offline" : "llm";

  if (mode === "offline") stubLlm();
  else if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    throw new Error(
      "GOOGLE_GENERATIVE_AI_API_KEY is not set; use --offline to skip the LLM",
    );
  }

  const execute = await loadProposeStep();
  const samples = await loadDatasets();
  const sampleResults: Array<SampleResult> = [];
  for (const sample of samples) {
    sampleResults.push(await runSample(execute, sample));
  }

  const results = buildResults(
    mode,
    new Date().toISOString(),
    sampleResults,
    sumCounts(sampleResults),
  );

  console.log(formatConsoleTable(results));

  const resultsBaseName = mode === "offline" ? "latest-offline" : "latest";
  await mkdir(RESULTS_DIR, { recursive: true });
  await writeFile(
    join(RESULTS_DIR, `${resultsBaseName}.json`),
    JSON.stringify(results, null, 2),
    "utf-8",
  );
  await writeFile(
    join(RESULTS_DIR, `${resultsBaseName}.md`),
    formatMarkdown(results),
    "utf-8",
  );
};

await main();
