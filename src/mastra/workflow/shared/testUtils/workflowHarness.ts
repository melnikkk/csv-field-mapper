import { Mastra } from "@mastra/core";
import { LibSQLStore } from "@mastra/libsql";
import { csvFieldMapperWorkflow } from "../../index";
import {
  workflowOutputSchema,
  type WorkflowOutput,
} from "../schemas/workflowOutputSchema";
import type { WorkflowInputData } from "../schemas/workflowInputSchema";

const getWorkflow = (mastra: Mastra) =>
  mastra.getWorkflow("csvFieldMapperWorkflow");

type Run = Awaited<ReturnType<ReturnType<typeof getWorkflow>["createRun"]>>;
export type RunResult = Awaited<ReturnType<Run["start"]>>;

let storeCounter = 0;

export const createTestMastra = (): Mastra =>
  new Mastra({
    workflows: { csvFieldMapperWorkflow },
    storage: new LibSQLStore({
      id: `integration-${storeCounter++}`,
      url: "file::memory:",
    }),
    logger: false,
  });

export interface SuspendedStep {
  stepId: string;
  suspendPayload: unknown;
}

export const getSuspendedStep = (result: RunResult): SuspendedStep => {
  if (result.status !== "suspended") {
    throw new Error(`expected suspended run, got ${result.status}`);
  }
  const [stepPath] = result.suspended;
  const stepId = stepPath[stepPath.length - 1];

  return { stepId, suspendPayload: result.steps[stepId]?.suspendPayload };
};

export const startRun = async (
  input: Pick<WorkflowInputData, "fileKey" | "template">,
): Promise<{ run: Run; result: RunResult }> => {
  const run = await getWorkflow(createTestMastra()).createRun();
  const result = await run.start({ inputData: input });

  return { run, result };
};

export const resumeStep = (
  run: Run,
  step: string,
  resumeData: Record<string, unknown>,
): Promise<RunResult> => run.resume({ step, resumeData });

export const resumeUntilDone = async (
  run: Run,
  initial: RunResult,
  resumeData: Record<string, unknown> = { action: "approve" },
  maxResumes = 5,
): Promise<RunResult> => {
  let result = initial;

  for (let resumes = 0; result.status === "suspended"; resumes++) {
    if (resumes >= maxResumes) throw new Error("too many suspensions");
    result = await resumeStep(run, getSuspendedStep(result).stepId, resumeData);
  }

  return result;
};

export const parseOutput = (result: RunResult): WorkflowOutput => {
  if (result.status !== "success") {
    throw new Error(`expected success, got ${result.status}`);
  }
  const parsed = workflowOutputSchema.safeParse(result.result);
  if (!parsed.success) throw new Error(parsed.error.message);

  return parsed.data;
};
