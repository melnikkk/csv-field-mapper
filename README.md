# CSV Field Mapper

[![CI](https://github.com/melnikkk/csv-field-mapper/actions/workflows/ci.yml/badge.svg)](https://github.com/melnikkk/csv-field-mapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A [Mastra](https://mastra.ai) workflow that turns an arbitrary CSV into one that matches your template: it maps columns, validates and repairs cells with deterministic rules and an LLM, and stops for human approval where a wrong guess would corrupt data.

<!-- TODO: Studio suspend/resume GIF -->

## Highlights

- **Two human-in-the-loop checkpoints.** The run suspends for column mapping and for cell fixes, only when there is something to decide. Resume with a typed `approve`, `revise` or `abort`.
- **Deterministic first, LLM second.** Template titles and aliases are matched locally; only unresolved headers and failing cells reach Gemini.
- **Conservative repairs.** The model is told never to invent a value, its proposals must pass the column's validators, and whatever cannot be fixed is reported as `unresolved` instead of being hidden.
- **Safe number normalization.** `$1,234.56` becomes `1234.56`; `1,5`, `1.5k` and `(5)` are left for a human.
- **Measured mapping quality.** A labelled [evaluation](#evaluation) reports precision and recall, and drove fixes to the prompt.
- **Durable suspensions.** Snapshots are persisted and step ids are stable, so a run can be resumed after a server restart.
- **Hardened edges.** A file store that rejects path traversal and escaping symlinks, logs without cell values, optional bearer auth.
- **Tested without an API key.** 99% line coverage using scripted mock models, plus an HTTP smoke test against both the built server and the Docker image in CI.

## Quickstart

Requires Node.js `>=22.13.0`, [Bun](https://bun.sh) and a Google Generative AI API key.

```shell
bun install
cp .env.example .env   # set GOOGLE_GENERATIVE_AI_API_KEY
bun run demo
```

`bun run demo` processes [`samples/products.csv`](samples/products.csv) against [`samples/templates/products.json`](samples/templates/products.json), prints each suspend payload, approves it, and writes the result to `outputs/`.

To review runs interactively, start Mastra Studio with `bun run dev` and open [http://localhost:4111](http://localhost:4111).

For the sample file, a run turns this

```csv
Product Name,Price (retail),Item Code,Qty,Curr,Supplier Notes
Widget A,$9.99,wgt-001,100,usd,Preferred vendor
  Widget   B ,14.99, WGT-002 ,50,EUR,Backorder risk
Widget C,4.99,WGT-003,200 units,gbp,
Widget D,abc,WGT-4,10,USD,Bad price and SKU
```

into this (the [golden test](src/mastra/workflow/__tests__/integration/golden.integration.spec.ts) pins it with a scripted model):

```csv
name,price,sku,quantity,currency
Widget A,9.99,WGT-001,100,USD
Widget B,14.99,WGT-002,50,EUR
Widget C,4.99,WGT-003,200,GBP
Widget D,abc,WGT-004,10,USD
```

`WGT-4` was proposed as `WGT-004` and approved. `abc` has no derivable price, so it is kept and listed as unresolved.

## How it works

```mermaid
flowchart TD
    A[analyze-csv] --> B[propose-column-mapping]
    B --> C{approve-column-mapping}
    C -- "not fully confident" --> H1([suspend: human review])
    H1 -- "approve / revise" --> D[apply-column-mapping]
    C -- "fully confident" --> D
    D --> E[validate-cell-values]
    E --> F[propose-cell-values-fixes]
    F --> G{approve-cell-values-fixes}
    G -- "cells to review" --> H2([suspend: human review])
    H2 -- "approve / revise" --> I[apply-cell-values-fixes]
    G -- "nothing to review" --> I
    I --> J[generate-metrics-report]
    J --> OK([completed])

    H1 -- abort --> X([aborted])
    H2 -- abort --> X
    A -- "unreadable or invalid file" --> Y([failed])
    H1 -- "invalid revision" --> Y
    D -- "required column unmapped" --> Y
    H2 -- "invalid revision" --> Y
```

The step chain is defined in [`src/mastra/workflow/index.ts`](src/mastra/workflow/index.ts).

| Step                        | What it does                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `analyze-csv`               | Checks the file exists in the input directory, is within `maxFileSize`, is UTF-8, has well-formed quotes, unique headers and no overflowing rows. Extracts headers and 5 rows. |
| `propose-column-mapping`    | Matches titles and `aliasDictionary` entries case-insensitively, then asks the LLM about the rest. Suggestions below 0.4 confidence or reusing a header are dropped.           |
| `approve-column-mapping`    | Suspends unless every mapped column has confidence 1 (alias or exact title; LLM mappings are capped at 0.99) and no required column is unmapped.                               |
| `apply-column-mapping`      | Rewrites the CSV with template column titles. Unmapped optional columns, and CSV columns nothing maps to, are dropped.                                                         |
| `validate-cell-values`      | Runs each column's validators and applies its `fixerStrategy`.                                                                                                                 |
| `propose-cell-values-fixes` | Sends failing, non-blank cells to the LLM in batches of 100, at most `CELL_FIX_MAX_CELLS` per run. Proposals that are empty or break a validator are discarded.                |
| `approve-cell-values-fixes` | Suspends if any cell still needs review.                                                                                                                                       |
| `apply-cell-values-fixes`   | Writes the final CSV. Input files are not modified, so the step is safe to retry.                                                                                              |
| `generate-metrics-report`   | Writes the metrics JSON, records scores and deletes the intermediate CSVs.                                                                                                     |

Each LLM call has a 30 s timeout and up to two retries with exponential backoff; errors the AI SDK marks as non-retryable fail at once. A failed LLM call does not fail the run: mapping falls back to the alias matches, and the affected cells go to review without a proposal.

## Input

The workflow takes a `fileKey`, a `template`, and an optional `startedAt` ISO timestamp (defaults to now; used for duration metrics).

`fileKey` is a path relative to the input directory (`INPUT_DIR`, default `samples/`). Absolute paths, `..` traversal, symlinks that resolve outside the directory, directories and missing files produce a `failed` result.

```ts
interface Template {
  maxFileSize: number; // bytes
  columns: Array<{
    title: string;
    required: boolean;
    description?: string; // also shown to the LLM
    validators?: ValidatorRule[];
    fixerStrategy?:
      | "trim"
      | "trimAndLower"
      | "trimAndUpper"
      | "normalizeWhitespace"
      | "stripNonNumeric";
  }>;
  aliasDictionary?: Record<string, string[]>; // column title -> CSV header aliases
}
```

Validator types: `required`, `minLength`, `maxLength`, `regex`, `numeric`, `integer`, `date`, `boolean`, `enum`, `email`, `url`. See [`templateSchema.ts`](src/mastra/workflow/shared/schemas/templateSchema.ts) for their parameters.

## Human review

A suspended run is resumed by step id:

```ts
const run = await workflow.createRun({ runId });

await run.resume({
  step: "approve-column-mapping-step",
  resumeData: {
    action: "revise",
    correctedMappings: [
      { templateColumnTitle: "price", csvHeader: "Price (retail)" },
    ],
  },
});
```

Over HTTP the same body goes to `POST /api/workflows/csv-field-mapper-workflow/resume-async?runId=<runId>`.

### Column mapping: `approve-column-mapping-step`

Suspend payload, one entry per template column (`templateColumn` abbreviated):

```json
{
  "mappingResults": [
    {
      "templateColumn": { "title": "price", "required": true },
      "csvHeader": "Price (retail)",
      "confidence": 0.95
    }
  ]
}
```

| `action`  | Extra data                                                                        | Effect                                                                                           |
| --------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `approve` | none                                                                              | Uses the proposal. An unmapped required column then fails the run.                               |
| `revise`  | `correctedMappings: { templateColumnTitle: string; csvHeader: string \| null }[]` | Overrides the listed columns (`null` unmaps). Unknown names or a header used twice fail the run. |
| `abort`   | none                                                                              | Ends with `aborted`.                                                                             |

### Cell fixes: `approve-cell-values-fixes-step`

Suspend payload (`autoFixed` abbreviated to one entry):

```json
{
  "proposedFixes": [
    {
      "rowIndex": 3,
      "columnTitle": "sku",
      "originalValue": "WGT-4",
      "fixedValue": "WGT-004",
      "status": "needs-review",
      "failedRules": ["Must look like ABC-123"]
    }
  ],
  "unresolved": [
    {
      "rowIndex": 3,
      "columnTitle": "price",
      "originalValue": "abc",
      "status": "needs-review",
      "failedRules": ["Must be a number"]
    }
  ],
  "autoFixed": [
    {
      "rowIndex": 2,
      "columnTitle": "currency",
      "originalValue": "gbp",
      "fixedValue": "GBP",
      "status": "auto-fixed",
      "failedRules": ["Must be one of: USD, EUR, GBP"]
    }
  ]
}
```

| `action`  | Extra data                                                                        | Effect                                                                                                                              |
| --------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `approve` | none                                                                              | Applies proposals; unresolved cells keep their original value.                                                                      |
| `revise`  | `correctedFixes: { rowIndex: number; columnTitle: string; fixedValue: string }[]` | Sets values for cells in either list; other proposals are applied as is. A cell not under review or an invalid value fails the run. |
| `abort`   | none                                                                              | Ends with `aborted`.                                                                                                                |

`rowIndex` is zero-based and excludes the header row.

## Output

The result is a union discriminated on `status` ([`workflowOutputSchema.ts`](src/mastra/workflow/shared/schemas/workflowOutputSchema.ts)). The Mastra run status is `success` for all three, so branch on `result.status`. Each variant also carries `metricsFileKey` and `metricsFilePath`.

```jsonc
// completed: check `unresolved` before consuming the file
{
  "status": "completed",
  "outputFileKey": "csv-mapper-final-<uuid>.csv",
  "outputFilePath": "/abs/path/outputs/csv-mapper-final-<uuid>.csv",
  "autoFixed": [],
  "appliedFixes": [],
  "unresolved": [],
  "approvedMappings": []
}

// aborted: abortedAt is "column-mapping" or "cell-fixes"
{ "status": "aborted", "reason": "User aborted column mapping", "abortedAt": "column-mapping" }

// failed
{ "status": "failed", "reason": "Required columns not mapped: sku", "failedAt": "apply-column-mapping" }
```

| `failedAt`                  | Reasons                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `analyze-csv`               | Missing or disallowed `fileKey`, file too large, not UTF-8, empty, malformed quotes, duplicate headers, rows wider than header |
| `approve-column-mapping`    | Invalid `revise` payload                                                                                                       |
| `apply-column-mapping`      | Required columns not mapped                                                                                                    |
| `approve-cell-values-fixes` | Invalid `revise` payload                                                                                                       |

## Data quality rules

- A column's `fixerStrategy` runs on every non-empty value, including values that already pass. A change is written only if the result is valid, and is listed in `autoFixed`.
- `required: true` is enforced even without validators. Blank cells are never sent to the LLM, since there is nothing to derive a value from.
- `stripNonNumeric` extracts the single number in a value: `$1,234.56` to `1234.56`, `Rs.100` to `100`, `-5 kg` to `-5`. It leaves the value untouched when that would be a guess:

| Left for review       | Example                      |
| --------------------- | ---------------------------- |
| Several numbers       | `12 items (box of 6)`, `1e3` |
| Decimal comma         | `1,5`                        |
| Magnitude suffix      | `1.5k`, `2 million`          |
| Detached sign or `()` | `(5)`                        |

- The LLM may only derive a value from the original (formatting, casing, typos, units, transpositions) and returns `null` otherwise. Cell values are JSON-encoded in the prompt and declared untrusted data.
- The LLM receives unresolved headers with up to 3 sample values each, and the failing cell values. Do not point it at data you may not send to Google.

## Evaluation

`bun run eval` runs the real mapping step over 12 labelled datasets in [`evals/datasets/`](evals/datasets) and scores it against the expected mapping: 48 columns that must be mapped and 5 that must stay empty.

| Dataset              | What it probes                                                              |
| -------------------- | --------------------------------------------------------------------------- |
| `exact-titles`       | Headers equal to template titles, reordered and recased                     |
| `alias-hits`         | Every header in the alias dictionary                                        |
| `semantic-names`     | Names only a model can resolve (`Unit Cost` to `price`)                     |
| `distractor-columns` | Unrelated columns that must stay unmapped                                   |
| `missing-optional`   | An optional column with no counterpart                                      |
| `erp-abbreviations`  | Terse ERP headers (`ITM_DESC`, `QTY_OH`)                                    |
| `competing-columns`  | Near-duplicates (`List Price`, `Cost Price`, `Price Incl. VAT`)             |
| `noisy-headers`      | Mojibake BOM, emoji, punctuation, irregular spacing                         |
| `german-headers`     | German headers with purchase and selling price                              |
| `spanish-contacts`   | A Spanish CRM export with competing phone and date columns                  |
| `wide-shop-export`   | 27 columns, 6 relevant, several lookalikes                                  |
| `lookalike-traps`    | `Email Opt-In`, `Phone Type`, `Discount Code` must not fill similar columns |

Latest committed run with `gemini-2.5-flash` ([full report](evals/results/latest.md)):

| Correct | Incorrect | Missed | Spurious | Precision | Recall |
| ------- | --------- | ------ | -------- | --------- | ------ |
| 48      | 0         | 0      | 0        | 100%      | 100%   |

**Eval-driven prompt fixes.** Writing the harder datasets showed that column descriptions never reached the mapping prompt, so they were added. The first real run on the new datasets then scored 94.1% precision: lookalike headers such as `Phone Type`, `Company Size` and `Discount Code` were mapped to `phone`, `company` and `discount_percent`. A prompt rule to judge by sample values, not shared words, fixed it. This is a single run on a small set; model output may vary.

Precision is `correct / (correct + incorrect + spurious)`, recall is `correct / (correct + incorrect + missed)`, micro-averaged over all datasets.

```shell
bun run eval            # calls Gemini, rewrites evals/results/latest.{json,md}
bun run eval --offline  # no network: title and alias matching only
```

Offline mode is the floor for the deterministic part and writes to the gitignored `latest-offline.{json,md}`.

## Testing

```shell
bun run test            # unit, integration, golden and restart tests
bun run test:coverage   # 99% of lines and functions
```

No test needs an API key.

| Layer                | What it covers                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| Unit                 | Each step, validators and fixers, schemas, file store, auth, metrics, eval scoring              |
| Workflow integration | The full chain with a scripted `MockLanguageModelV3`: review decisions, LLM failure, edge cases |
| Golden output        | `samples/products.csv` against a committed expected CSV                                         |
| Restart              | A suspended run resumed by a freshly loaded workflow on the same database                       |
| Server smoke         | `bun run smoke` over HTTP against the built server (with auth) and the Docker image             |

[CI](.github/workflows/ci.yml) also runs lint, format check, type check and the offline eval, and asserts that no LLM key is present. The coverage threshold is 85% because Bun applies it to each file separately, not to the total.

## Deployment

### Docker

The image runs the built server on Node 22 as a non-root user, with a health check on `GET /health`.

```shell
export API_TOKEN="$(openssl rand -hex 32)"

docker build -t csv-field-mapper .
docker run -d --name csv-field-mapper \
  -p 127.0.0.1:4111:4111 \
  -e GOOGLE_GENERATIVE_AI_API_KEY \
  -e API_TOKEN \
  -v "$PWD/samples:/data/input:ro" \
  -v csv-mapper-output:/data/output \
  -v csv-mapper-storage:/data/storage \
  csv-field-mapper
```

| Volume          | Contents                                                |
| --------------- | ------------------------------------------------------- |
| `/data/input`   | CSVs to process; can be read-only                       |
| `/data/output`  | Final CSVs, metrics JSON and intermediate files         |
| `/data/storage` | `mastra.db` (run snapshots, scores) and `mastra.duckdb` |

A run can stay suspended for days, so `/data/output` and `/data/storage` must outlive the container. Bind mounts for them must be writable by uid 1000.

### Without Docker

```shell
bun run build
bun run start
```

### Configuration

| Variable                       | Default                                                                         | Description                                |
| ------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------ |
| `GOOGLE_GENERATIVE_AI_API_KEY` | none                                                                            | Required for the LLM steps                 |
| `CSV_MAPPER_MODEL`             | `gemini-2.5-flash`                                                              | Gemini model id                            |
| `CELL_FIX_MAX_CELLS`           | `500`                                                                           | Most failing cells sent to the LLM per run |
| `LLM_RETRY_BACKOFF_MS`         | `500`                                                                           | Base delay between LLM retries             |
| `INPUT_DIR`                    | `samples` (image: `/data/input`)                                                | Directory `fileKey` is resolved against    |
| `OUTPUT_DIR`                   | `outputs` (image: `/data/output`)                                               | Where results and intermediate files go    |
| `MASTRA_STORAGE_URL`           | `file:./mastra.db` (image: `file:/data/storage/mastra.db`)                      | LibSQL database                            |
| `MASTRA_DUCKDB_PATH`           | `mastra.duckdb` in the working directory (image: `/data/storage/mastra.duckdb`) | DuckDB observability file                  |
| `API_TOKEN`                    | unset                                                                           | Bearer token for the HTTP API              |
| `LOG_LEVEL`                    | `info`                                                                          | `debug`, `info`, `warn` or `error`         |
| `PORT`                         | `4111`                                                                          | HTTP port                                  |
| `MASTRA_HOST`                  | unset (image: `0.0.0.0`)                                                        | Bind address                               |

Relative directories and `file:` paths are resolved against the project root (the nearest ancestor of the working directory containing `samples/`), so `demo`, `dev` and `start` share the same files. Outside a checkout, use absolute paths. The DuckDB default stays relative to the working directory because only one process can open the file, which keeps the demo runnable while Studio is open.

### Authentication

The API is open unless `API_TOKEN` is set, and the server warns about it at startup. With a token, every request except `GET /health` needs `Authorization: Bearer <token>`. Leave it unset for `bun run dev`: Studio cannot send the header on page load.

It is a single shared secret without expiry, roles or rate limiting. Keep the server on a private network or behind a TLS-terminating proxy.

### Maintenance

Crashed or abandoned runs leave intermediate CSVs behind. `bun run cleanup:outputs --older-than 30d` removes those older than the given age (`s`, `m`, `h`, `d`; default `7d`) and never touches final CSVs or metrics. It is manual on purpose: pick an age longer than your longest review.

### Smoke test

`bun run smoke [baseUrl]` runs `samples/products-clean.csv` through a live server over HTTP and expects `completed`; it needs no API key. The server's `INPUT_DIR` must contain that file. With `SMOKE_API_TOKEN` or `API_TOKEN` set it also checks that anonymous requests get `401`, and with `SMOKE_OUTPUT_DIR` that the output files exist.

## Observability

- **Logs** are structured (Pino), one line per decision, tagged with `step` and `runId`. They carry counts, outcomes, error names and template column titles, never cell values, CSV headers, prompts or model output. Run snapshots in the database do contain data.
- **Metrics** are written per run to `csv-mapper-metrics-<runId>.json`: mapping and cell-fix counts (`autoFixed`, `llmFixed`, `humanFixed`, `unresolved`), token usage, processing time separated from human wait, and review activity.
- **Scores** are saved to Mastra's scores store:

| Score             | Meaning                                                       |
| ----------------- | ------------------------------------------------------------- |
| `mappingCoverage` | Share of template columns that got a mapping, not correctness |
| `efficiency`      | Token use against a budget of 10,000 per run                  |
| `hitlBurden`      | Higher means fewer suspensions and revisions                  |

## Design decisions

- **Workflow, not agent.** The path is fixed and the LLM is used at two known points, so dynamic tool selection would add cost and nondeterminism for nothing. Typed step boundaries also make runs comparable.
- **Alias dictionary first.** Known synonyms resolve for free and repeatably.
- **Never invent a value.** A visible `unresolved` cell is cheaper than a plausible wrong price in a downstream system.
- **Scores saved explicitly.** Metrics are recorded from every exit path, including aborted and failed runs that never reach the last step, so the three scorers are run there and persisted with `saveScore`. A scoring failure is logged and does not fail the run.
- **DuckDB for the observability store.** Mastra's LibSQL observability store does not implement metric aggregation queries, so DuckDB's is swapped in. No trace exporter is configured yet (see roadmap).
- **The LLM never auto-approves a mapping.** Its self-reported confidence is capped at 0.99, so only alias and exact-title matches (confidence 1) can skip the mapping review.
- **Auth as server middleware.** In Mastra 1.32, `server.auth` guards `/api/*` but leaves `/api` and `/api/auth/*` public.
- **`FileStore` interface.** Steps pass store keys, not paths, so another backend only needs a new implementation.

## Limitations and roadmap

- With `stripNonNumeric`, `1,234` is read as US thousands (`1234`), even if the source meant a decimal.
- The delimiter of an uploaded file is auto-detected and cannot be set.
- Cells that were auto-fixed cannot be overridden during review.
- The template is trusted input: the caller controls `maxFileSize` and the validator regexes. Files are processed in memory.
- Storage is local and single-tenant, with no per-user isolation.
- `API_TOKEN` cannot be combined with Studio.
- The evaluation is small and reflects a single run; it does not cover cell-fix quality.
- No trace exporter is configured, so Mastra tracing is not collected yet.

## Project layout

```
src/mastra/
├── index.ts              Mastra instance: workflow, storage, scorers, auth
├── models.ts             Model selection
├── databaseLocation.ts   Database paths
├── server/               Bearer-token middleware
├── metrics/              Run metrics, report and scorers
└── workflow/
    ├── index.ts          Step chain
    ├── steps/            One directory per step
    └── shared/           Schemas, file store, utilities, test utilities
evals/                    Datasets, scoring, committed results
scripts/                  demo, eval, smoke, cleanup-outputs
samples/                  Sample CSVs and template
```

## Scripts

| Script                    | Purpose                                 |
| ------------------------- | --------------------------------------- |
| `bun run dev`             | Start Mastra Studio                     |
| `bun run build`           | Build the production server             |
| `bun run start`           | Run the built server                    |
| `bun run demo`            | End-to-end run on the sample CSV        |
| `bun run eval`            | Mapping evaluation (`--offline`)        |
| `bun run smoke`           | HTTP smoke test against a live server   |
| `bun run cleanup:outputs` | Delete stale intermediate CSVs          |
| `bun run test`            | Tests (`bun run test:coverage`)         |
| `bun run lint`            | oxlint (`bun run lint:fix`)             |
| `bun run fmt`             | Format with oxfmt (`bun run fmt:check`) |
| `bun run typecheck`       | `tsc --noEmit`                          |

## Tech stack

TypeScript, [Mastra](https://mastra.ai/docs/workflows) (workflows, [suspend and resume](https://mastra.ai/docs/workflows/suspend-and-resume)), Google Gemini via the AI SDK, Zod, PapaParse, LibSQL, DuckDB, Pino. Bun for scripts and tests, Node.js for the server.

## License

[MIT](LICENSE)
