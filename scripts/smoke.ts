import { stat } from "fs/promises";
import { join, resolve } from "path";
import { z } from "zod";
import { templateSchema } from "../src/mastra/workflow/shared/schemas/templateSchema";
import { workflowOutputSchema } from "../src/mastra/workflow/shared/schemas/workflowOutputSchema";
import { CSV_FIELD_MAPPER_WORKFLOW_ID } from "../src/mastra/workflow/shared/constants";

const BASE_URL = (process.argv[2] ?? "http://localhost:4111").replace(
  /\/$/,
  "",
);
const WORKFLOW_URL = `${BASE_URL}/api/workflows/${CSV_FIELD_MAPPER_WORKFLOW_ID}`;
const FIXTURE_FILE_KEY = "products-clean.csv";
const TEMPLATE_PATH = resolve(
  import.meta.dir,
  "../samples/templates/products.json",
);
const HEALTH_TIMEOUT_MS = 60_000;
const HEALTH_POLL_MS = 500;
const REQUEST_TIMEOUT_MS = 30_000;
const API_TOKEN = (
  process.env.SMOKE_API_TOKEN || process.env.API_TOKEN
)?.trim();

const createRunResponseSchema = z.object({ runId: z.string() });
const startResponseSchema = z.object({
  status: z.string(),
  result: z.unknown(),
  error: z.unknown().optional(),
});

const isHealthy = async (): Promise<boolean> => {
  try {
    const response = await fetch(`${BASE_URL}/health`, {
      signal: AbortSignal.timeout(HEALTH_POLL_MS * 4),
    });

    return response.ok;
  } catch {
    return false;
  }
};

const waitForHealth = async (): Promise<void> => {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;

  while (!(await isHealthy())) {
    if (Date.now() > deadline) {
      throw new Error(
        `Server at ${BASE_URL} not healthy after ${HEALTH_TIMEOUT_MS} ms`,
      );
    }

    await Bun.sleep(HEALTH_POLL_MS);
  }
};

const sendPost = (
  url: string,
  body: unknown,
  token: string | undefined,
): Promise<Response> =>
  fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

const assertRejectsAnonymous = async (url: string): Promise<void> => {
  const response = await sendPost(url, {}, undefined);

  if (response.status !== 401) {
    throw new Error(
      `POST ${url} without a token returned ${response.status}, expected 401`,
    );
  }
};

const post = async (url: string, body: unknown): Promise<unknown> => {
  const response = await sendPost(url, body, API_TOKEN);

  if (!response.ok) {
    throw new Error(
      `POST ${url} returned ${response.status}: ${await response.text()}`,
    );
  }

  return response.json();
};

const assertFilesExist = async (
  outputDir: string,
  keys: string[],
): Promise<void> => {
  for (const key of keys) {
    const path = join(outputDir, key);

    if (!(await stat(path)).isFile()) {
      throw new Error(`Expected an output file at ${path}`);
    }
  }
};

const main = async (): Promise<void> => {
  const template = templateSchema.parse(await Bun.file(TEMPLATE_PATH).json());

  await waitForHealth();

  if (API_TOKEN) {
    await assertRejectsAnonymous(`${WORKFLOW_URL}/create-run`);
    console.log("Request without a token was rejected with 401");
  }

  const { runId } = createRunResponseSchema.parse(
    await post(`${WORKFLOW_URL}/create-run`, {}),
  );
  const run = startResponseSchema.parse(
    await post(`${WORKFLOW_URL}/start-async?runId=${runId}`, {
      inputData: { fileKey: FIXTURE_FILE_KEY, template },
    }),
  );

  if (run.status !== "success") {
    throw new Error(
      `Run ${runId} ended with status "${run.status}": ${JSON.stringify(run.error ?? null)}`,
    );
  }

  const output = workflowOutputSchema.parse(run.result);

  if (output.status !== "completed") {
    throw new Error(
      `Workflow ${output.status}, expected completed: ${output.reason}`,
    );
  }

  const outputDir = process.env.SMOKE_OUTPUT_DIR;

  if (outputDir) {
    await assertFilesExist(outputDir, [
      output.outputFileKey,
      output.metricsFileKey,
    ]);
  }

  console.log(`Smoke test passed: run ${runId} wrote ${output.outputFilePath}`);
};

try {
  await main();
} catch (error) {
  console.error(
    `Smoke test failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
