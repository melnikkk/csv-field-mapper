import { readFile } from "fs/promises";
import { resolve } from "path";
import { mastra } from "../src/mastra";
import { templateSchema } from "../src/mastra/workflow/shared/schemas/templateSchema";
import type { WorkflowOutput } from "../src/mastra/workflow/shared/schemas/workflowOutputSchema";
import type { WorkflowInputData } from "../src/mastra/workflow/shared/schemas/workflowInputSchema";

const SAMPLE_FILE_KEY = "products.csv";
const TEMPLATE_PATH = resolve(
  import.meta.dir,
  "../samples/templates/products.json",
);
const MAX_RESUMES = 5;

const print = (label: string, value: unknown): void => {
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(value, null, 2));
};

const printOutput = (output: WorkflowOutput): void => {
  switch (output.status) {
    case "completed":
      print("Completed", {
        outputFilePath: output.outputFilePath,
        metricsFilePath: output.metricsFilePath,
        autoFixed: output.autoFixed.length,
        appliedFixes: output.appliedFixes.length,
        unresolved: output.unresolved.length,
      });
      break;
    case "aborted":
      print(`Aborted at ${output.abortedAt}`, {
        reason: output.reason,
        metricsFilePath: output.metricsFilePath,
      });
      process.exitCode = 1;
      break;
    case "failed":
      print(`Failed at ${output.failedAt}`, {
        reason: output.reason,
        metricsFilePath: output.metricsFilePath,
      });
      process.exitCode = 1;
      break;
  }
};

const main = async (): Promise<void> => {
  const template = templateSchema.parse(
    JSON.parse(await readFile(TEMPLATE_PATH, "utf-8")),
  );
  const inputData: Omit<WorkflowInputData, "startedAt"> = {
    fileKey: SAMPLE_FILE_KEY,
    template,
  };

  const workflow = mastra.getWorkflow("csvFieldMapperWorkflow");
  const run = await workflow.createRun();

  let result = await run.start({ inputData: inputData as WorkflowInputData });

  for (let resumes = 0; result.status === "suspended"; resumes++) {
    if (resumes >= MAX_RESUMES) {
      throw new Error(`Still suspended after ${MAX_RESUMES} resumes`);
    }

    const [stepPath] = result.suspended;
    const stepId = stepPath[stepPath.length - 1];
    print(`Suspended at ${stepId}`, result.steps[stepId]?.suspendPayload);

    result = await run.resume({
      step: stepId,
      resumeData: { action: "approve" },
    });
  }

  if (result.status !== "success") {
    print(`Run ended with status: ${result.status}`, result);
    process.exitCode = 1;
    return;
  }

  printOutput(result.result);
};

await main();
