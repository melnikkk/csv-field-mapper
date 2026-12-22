# CSV Mapping & Validation Workflow

[![CI](https://github.com/melnikkk/csv-field-mapper/actions/workflows/ci.yml/badge.svg)](https://github.com/melnikkk/csv-field-mapper/actions/workflows/ci.yml)

A Mastra workflow that accepts an arbitrary CSV, maps its columns to a known template, suspends for human confirmation when mappings are not fully confident, validates every cell, proposes AI-assisted fixes for cells that fail validation, and suspends again for human approval before writing the final output.

After each run a JSON metrics report is written alongside the output CSV and three Mastra scorers (mapping coverage, efficiency, HITL burden) persist scores to the database, providing the foundation for a fair comparison with a future agent implementation.

<!-- TODO: Studio suspend/resume GIF -->

## Quickstart

Requires Node.js `>=22.13.0` (see `engines.node` in `package.json`) and [Bun](https://bun.sh) as the package manager and script runner.

```shell
bun install
cp .env.example .env
# set GOOGLE_GENERATIVE_AI_API_KEY in .env

bun run demo
```

`bun run demo` (`scripts/demo.ts`) runs the workflow on `samples/products.csv` with `samples/templates/products.json`, prints each suspend payload, auto-approves it, and prints the final result.

To drive the workflow interactively, run `bun run dev` and open [http://localhost:4111](http://localhost:4111) for Mastra Studio.

| Script                    | Purpose                             |
| ------------------------- | ----------------------------------- |
| `bun run dev`             | Start Mastra Studio                 |
| `bun run build`           | Build a production server           |
| `bun run demo`            | End-to-end run on the sample CSV    |
| `bun run eval`            | Mapping-accuracy eval (`--offline`) |
| `bun run cleanup:outputs` | Delete stale intermediate CSVs      |
| `bun run test`            | Unit tests (`bun test --isolate`)   |
| `bun run test:coverage`   | Tests with coverage thresholds      |
| `bun run lint`            | oxlint                              |
| `bun run fmt:check`       | oxfmt check (`bun run fmt` to fix)  |
| `bun run typecheck`       | `tsc --noEmit`                      |

## Design decisions

**Workflow, not agent.** The execution path is deterministic: parse, map, [suspend], apply, validate, propose fixes, [suspend], write, report. The LLM is invoked at exactly two points (fuzzy column matching and cell fix suggestions), so no dynamic tool selection is needed. A workflow gives reproducible runs, typed step boundaries, and cheap, comparable metrics.

**Alias dictionary first, LLM fallback second.** Known synonyms resolve instantly and for free from the template's `aliasDictionary`. Only headers the dictionary cannot resolve go to Gemini Flash, which keeps token spend and nondeterminism limited to the genuinely ambiguous columns.

**Human-in-the-loop at two points.** Column mapping and cell fixes are the two places where a wrong guess silently corrupts data. The workflow suspends there only when needed: the mapping step skips suspension when every mapping is fully confident, and the fixes step skips it when there is nothing to review. Both support `approve`, `revise`, and `abort`.

## Workflow flow

```mermaid
flowchart TD
    A[analyze-csv] --> B[propose-column-mapping]
    B --> C{approve-column-mapping}
    C -- "not fully confident: suspend" --> H1([Human review])
    H1 -- "approve / revise" --> D
    H1 -- abort --> Z([Bail with reason])
    C -- "fully confident" --> D[apply-column-mapping]
    D --> E[validate-cell-values]
    E --> F[propose-cell-values-fixes]
    F --> G{approve-cell-values-fixes}
    G -- "fixes proposed: suspend" --> H2([Human review])
    H2 -- "approve / revise" --> I
    H2 -- abort --> Z
    G -- "no fixes" --> I[apply-cell-values-fixes]
    I --> J[generate-metrics-report]
```

## Workflow steps

**`analyze-csv`**: Looks up `fileKey` in the input store and bails if it is not an existing file inside `INPUT_DIR` (see Workflow Input). Then reads the CSV, bails on empty files, files over `maxFileSize`, non-UTF-8 content, malformed quotes and rows with more values than the header (empty surplus fields are ignored; short rows are padded and validated as empty cells), and extracts the header row, a sample of data rows, and the total row count.

**`propose-column-mapping`**: Alias dictionary lookup, then Gemini Flash for any headers still unresolved.

**`approve-column-mapping`** (suspend point 1): If any mapping is not fully confident, suspends and presents the proposed mappings. Resume actions: `approve`, `revise` (supply `correctedMappings`; the workflow continues with them and does not suspend again), or `abort`.

**`apply-column-mapping`**: Aborts with a descriptive message if any `required: true` template column has no mapped CSV header. Otherwise rewrites the CSV with template-aligned headers into an intermediate file. Unmapped non-required columns are dropped.

**`validate-cell-values`**: Runs the per-cell validators of each template column; `required: true` is checked even without validators. A column's `fixerStrategy` is applied to every non-empty value, including values that already pass and columns without validators. When the result differs and is valid it is written and recorded in `autoFixed` (with empty `failedRules` for values that were already valid); remaining failures are `needs-review`. `stripNonNumeric` extracts the value's single number (`$1,234.56` to `1234.56`, `Rs.100` to `100`, `-5 kg` to `-5`) and leaves anything ambiguous untouched, so that it goes to review if invalid: no number, several numbers (`12 items (box of 6)`, `1e3`), a decimal comma (`1,5`), a magnitude suffix (`1.5k`, `2 million`), or a detached sign or brackets (`(5)`). `autoFixed` counts feed the `cellValidation` metrics only; they do not affect any score, since no human is involved.

**`propose-cell-values-fixes`**: Calls Gemini Flash to suggest corrected values for `needs-review` cells. The model may only derive a value from the original (formatting, casing, typos, units, transpositions) and returns `null` when it cannot; cell values are JSON-encoded in the prompt as untrusted data. Null, empty and rule-breaking proposals are discarded, and blank cells are never sent to the model since there is nothing to derive from. With no `needs-review` cells, no LLM call is made.

**`approve-cell-values-fixes`** (suspend point 2): If any cell needs review, suspends and presents `proposedFixes` (cells with a proposed value), `unresolved` (cells without one) and `autoFixed`. Resume actions: `approve` (unresolved cells keep their original value), `revise` (supply `correctedFixes` for either list; no further suspension), or `abort`.

**`apply-cell-values-fixes`**: Applies approved fixes by row index and column name and writes the final CSV. Steps never delete their input files, so they are safe to retry.

**`generate-metrics-report`**: Assembles `RunMetrics`, runs the three scorers, and writes `csv-mapper-metrics-<runId>.json`, then deletes the intermediate mapped and validated CSVs (the same cleanup runs when the user aborts cell value fixes).

Output files (intermediate and final CSVs, metrics JSON) are written to the output store, the directory given by `OUTPUT_DIR` (default `outputs/` under the project root; gitignored). Steps pass output-store keys (`mappedFileKey`, `validatedFileKey`, `outputFileKey`) rather than absolute paths.

Runs that crash or are abandoned leave their intermediate CSVs behind. `bun run cleanup:outputs` deletes intermediate files (`csv-mapper-<uuid>.csv` and `csv-mapper-validated-<uuid>.csv`) in `OUTPUT_DIR` whose last modification is older than `--older-than` (`s`, `m`, `h` or `d`; default `7d`), e.g. `bun run cleanup:outputs --older-than 30d`. Final CSVs and metrics JSON are never deleted. Cleanup never runs automatically: a suspended run may be resumed days later and needs these files, so pick an age longer than your longest review.

## Workflow output

The workflow result is a discriminated union on `status` (`WorkflowOutput`, exported from `src/mastra/workflow/shared/schemas/workflowOutputSchema.ts`). The Mastra run status is `success` for all three variants; branch on `result.status` to tell them apart. A metrics file is written for every variant.

`completed`: the final CSV was written. `unresolved` lists cells that still fail validation and kept their original value; check it before consuming the file.

```json
{
  "status": "completed",
  "outputFileKey": "csv-mapper-final-5b1f.csv",
  "outputFilePath": "/abs/path/outputs/csv-mapper-final-5b1f.csv",
  "metricsFileKey": "csv-mapper-metrics-8c2d.json",
  "metricsFilePath": "/abs/path/outputs/csv-mapper-metrics-8c2d.json",
  "autoFixed": [],
  "appliedFixes": [],
  "unresolved": [],
  "approvedMappings": []
}
```

`aborted`: the user chose `abort` at a review step. `abortedAt` is `"column-mapping"` or `"cell-fixes"`.

```json
{
  "status": "aborted",
  "reason": "User aborted column mapping",
  "abortedAt": "column-mapping",
  "metricsFileKey": "csv-mapper-metrics-8c2d.json",
  "metricsFilePath": "/abs/path/outputs/csv-mapper-metrics-8c2d.json"
}
```

`failed`: a guard or validation stopped the run (missing or unreadable file, oversize, non-UTF-8, empty file, malformed quotes, rows with more values than the header, duplicate headers, invalid `revise` payload, required columns left unmapped). `failedAt` is the step: `"analyze-csv"`, `"approve-column-mapping"`, `"apply-column-mapping"` or `"approve-cell-values-fixes"`.

```json
{
  "status": "failed",
  "reason": "Required columns not mapped: SKU",
  "failedAt": "apply-column-mapping",
  "metricsFileKey": "csv-mapper-metrics-8c2d.json",
  "metricsFilePath": "/abs/path/outputs/csv-mapper-metrics-8c2d.json"
}
```

## Suspend / resume payloads

Payloads below are illustrative, based on `samples/products.csv`; `template` objects are shortened to their title for readability.

Suspend payload of `approve-column-mapping-step` (`mappingResults`, one entry per template column):

```json
{
  "mappingResults": [
    {
      "templateColumn": { "title": "name", "required": true, "...": "..." },
      "csvHeader": "Product Name",
      "confidence": 1
    },
    {
      "templateColumn": { "title": "price", "required": true, "...": "..." },
      "csvHeader": "Price (retail)",
      "confidence": 0.95
    }
  ]
}
```

Suspend payload of `approve-cell-values-fixes-step`:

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
      "rowIndex": 1,
      "columnTitle": "name",
      "originalValue": "  Widget   B ",
      "fixedValue": "Widget B",
      "status": "auto-fixed",
      "failedRules": []
    },
    {
      "rowIndex": 0,
      "columnTitle": "currency",
      "originalValue": "usd",
      "fixedValue": "USD",
      "status": "auto-fixed",
      "failedRules": ["Must be one of: USD, EUR, GBP"]
    }
  ]
}
```

Resume data (a discriminated union on `action`):

```ts
await run.resume({
  step: "approve-column-mapping-step",
  resumeData: { action: "approve" },
});

await run.resume({
  step: "approve-cell-values-fixes-step",
  resumeData: {
    action: "revise",
    correctedFixes: [
      { rowIndex: 3, columnTitle: "Email", fixedValue: "a@b.com" },
    ],
  },
});

await run.resume({
  step: "approve-column-mapping-step",
  resumeData: { action: "abort" },
});
```

`revise` on the mapping step takes `correctedMappings: Array<{ templateColumnTitle: string; csvHeader: string | null }>` (`null` leaves the column unmapped). Entries are applied over the proposal with confidence 1; unmentioned columns keep their proposed mapping.

`revise` on the fixes step takes `correctedFixes: Array<{ rowIndex, columnTitle, fixedValue }>`. Cells must appear in `proposedFixes` or `unresolved` and values must pass the column's validators; unmentioned proposals keep the LLM value. Invalid revisions end the run with a `failed` output carrying a `reason`.

## Template Schema

The workflow is driven by a `Template` object passed as workflow input:

```ts
{
  maxFileSize: number,           // bytes
  columns: Array<{
    title: string,
    required: boolean,           // if true, workflow fails when no CSV header maps to this column
    description?: string,
    validators?: ValidatorRule[],  // required, minLength, maxLength, regex, numeric, integer, date, boolean, enum, email, url
    fixerStrategy?: 'trim' | 'trimAndLower' | 'trimAndUpper' | 'normalizeWhitespace' | 'stripNonNumeric'
  }>,
  aliasDictionary?: Record<string, string[]>  // templateColumnTitle → [csv header aliases]
}
```

## Metrics

Each run produces a `csv-mapper-metrics-<runId>.json` file alongside the output CSV:

```json
{
  "runId": "…",
  "timestamp": "…",
  "implementation": "workflow",
  "scores": {
    "mappingCoverage": 0.91,
    "efficiency": 0.78,
    "hitlBurden": 0.83
  },
  "metrics": {
    "accuracy": {
      "columnMapping": { … },
      "cellValidation": {
        "totalCellsChecked": 6,
        "autoFixed": 3,
        "llmFixed": 1,
        "humanFixed": 1,
        "unresolved": 1
      }
    },
    "efficiency": { "totalDurationMs": 3200, "llmCalls": { … }, … },
    "hitl": { … }
  }
}
```

`llmFixed` counts model proposals the reviewer accepted, `humanFixed` counts values the reviewer typed on `revise` that differ from the proposal, and `unresolved` counts cells left with their original value.

The same scores are also stored via Mastra's scorer infrastructure, queryable through Mastra Studio. The `src/mastra/metrics/` module is designed to be reused by the future agent implementation without modification.

## Model

The LLM steps use Google Gemini via the AI SDK. Set `CSV_MAPPER_MODEL` (e.g. `gemini-2.5-pro`) to switch models with no code change; it defaults to `gemini-2.5-flash` and is read each time a step runs. `getModel()` in `src/mastra/models.ts` is the single factory the steps call. Each LLM call has a 30 second timeout and up to two retries with backoff; API errors the AI SDK marks as non-retryable (such as an invalid key or a bad request) fail immediately.

## Workflow Input

`fileKey` and `template` are required. `fileKey` is a path relative to the input directory given by the `INPUT_DIR` environment variable (default `samples`), e.g. `products.csv`. Relative `INPUT_DIR` and `OUTPUT_DIR` values are resolved against the project root, found by walking up from the process working directory to the first ancestor containing a `samples/` directory (falling back to the working directory). This keeps them working under `mastra dev` (cwd `src/mastra/public`) and `mastra start` (cwd `.mastra/output`); absolute values are used as-is. Both are read at call time. Absolute keys, `..` traversal, symlinks that resolve outside `INPUT_DIR`, directories and missing files end the workflow with a `failed` output and a `reason`. Files are accessed through the `FileStore` interface (`src/mastra/workflow/shared/storage/`), implemented locally by `LocalFileStore`; swapping in another backend means providing another implementation. `startedAt` (ISO timestamp) defaults to the time the run starts; it is persisted across suspend/resume cycles so total duration is calculated accurately.

## Databases

`MASTRA_STORAGE_URL` (default `file:./mastra.db`) is the LibSQL database that holds workflow snapshots and scores. Relative `file:` paths are resolved against the project root, like `INPUT_DIR`, so `bun run demo`, `mastra dev` (cwd `src/mastra/public`) and `mastra start` (cwd `.mastra/output`) share one database, and suspended runs are not lost when a build recreates `.mastra/output`. Absolute paths and `:memory:` are used as-is, and the parent directory must exist. A deployment that does not include `samples/` should set an absolute path.

`MASTRA_DUCKDB_PATH` sets the DuckDB observability file, resolved the same way. Unset, it is `mastra.duckdb` in the process working directory: DuckDB lets only one process open a file, and separate defaults keep the demo runnable while Studio is open.

Earlier versions created `mastra.db` in the working directory, so runs suspended under Studio are in `src/mastra/public/mastra.db`, and under `mastra start` in `.mastra/output/mastra.db`. Point `MASTRA_STORAGE_URL` at that file to resume them.

## Logging

Mastra is configured with a `PinoLogger` (name `csv-field-mapper`). Set `LOG_LEVEL` (`debug`, `info`, `warn`, `error`; default `info`) to change verbosity. Each step emits one structured line per decision (counts, auto-approve vs suspend, resume action, LLM skipped or called, retries and failures) tagged with `step` and `runId`. Metrics reports record a failed LLM call by error name only, since provider messages can echo prompt data. Logs never contain cell values, sample rows, CSV header names, LLM prompts or outputs, or file contents; only counts and template column titles.

## Deployment

### Running in production with Docker

The image builds the server with `mastra build` and runs `.mastra/output` with Node 22 as a non-root user (uid 1000).

```shell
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

#### Authentication

The API is unauthenticated unless `API_TOKEN` is set, and the server logs a warning at startup when it is not. To enable bearer-token authentication, export a token before `docker run` (`-e API_TOKEN` passes it through; it is not baked into the image):

```shell
export API_TOKEN="$(openssl rand -hex 32)"
```

Every request must then send `Authorization: Bearer <token>`, and gets a `401` otherwise. `GET /health` stays public for the container health check. Mastra Studio cannot send the header on page load, so leave `API_TOKEN` unset for `bun run dev`.

This is a single shared secret with no expiry, roles or rate limiting, sent in clear text over plain HTTP. Keep the server on a private network or behind a TLS-terminating proxy even with a token.

The check is a `server.middleware` rather than Mastra's `server.auth`: in Mastra 1.32 the latter guards only `/api/*` and leaves `/api` and `/api/auth/*` public.

| Variable                       | Default in the image           | Description                                           |
| ------------------------------ | ------------------------------ | ----------------------------------------------------- |
| `GOOGLE_GENERATIVE_AI_API_KEY` | none                           | Required for the LLM steps                            |
| `API_TOKEN`                    | none                           | Bearer token; unset disables authentication           |
| `CSV_MAPPER_MODEL`             | `gemini-2.5-flash`             | Gemini model                                          |
| `CELL_FIX_MAX_CELLS`           | `500`                          | Most failing cells sent to the LLM per run            |
| `PORT`                         | `4111`                         | HTTP port                                             |
| `MASTRA_HOST`                  | `0.0.0.0`                      | Bind address (Mastra reads `MASTRA_HOST`, not `HOST`) |
| `INPUT_DIR`                    | `/data/input`                  | Directory that `fileKey` is resolved against          |
| `OUTPUT_DIR`                   | `/data/output`                 | Final CSVs and metrics JSON                           |
| `MASTRA_STORAGE_URL`           | `file:/data/storage/mastra.db` | LibSQL database URL (workflow snapshots, scores)      |
| `MASTRA_DUCKDB_PATH`           | `/data/storage/mastra.duckdb`  | DuckDB observability file                             |
| `LOG_LEVEL`                    | `info`                         | `debug`, `info`, `warn` or `error`                    |

| Volume          | Contents                                                            |
| --------------- | ------------------------------------------------------------------- |
| `/data/input`   | CSVs to process; can be mounted read-only                           |
| `/data/output`  | Results and intermediate files                                      |
| `/data/storage` | `mastra.db` (workflow runs, scores) and `mastra.duckdb` (telemetry) |

Suspended runs are persisted in the storage database, and a run can stay suspended until someone reviews it, so `/data/storage` and `/data/output` (which holds the intermediate CSVs) must both outlive the container. Bind mounts for them must be writable by uid 1000.

The container health check calls `GET /health`.

### Running without Docker

```shell
bun run build
bun run start
```

`bun run start` runs the server from `.mastra/output`. The LibSQL database defaults to `mastra.db` in the project root, so suspended runs survive a rebuild. The DuckDB telemetry file defaults to the working directory (`.mastra/output`) and is recreated by each build (see Databases).

### Smoke test

`bun run smoke [baseUrl]` (default `http://localhost:4111`) starts a real run over the HTTP API on `samples/products-clean.csv` and expects a `completed` result. The fixture needs no LLM call and no review, so no API key is required. The server's `INPUT_DIR` must contain the fixture. If `SMOKE_API_TOKEN` or `API_TOKEN` is set, the script sends it and first checks that a request without it gets a `401`. Set `SMOKE_OUTPUT_DIR` to the server's output directory to also check that the files exist, when both run on the same machine.

## Tech Stack

| Layer              | Choice                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| Language           | TypeScript                                                                                           |
| Workflow framework | Mastra (`@mastra/core`)                                                                              |
| LLM                | Google Gemini 2.5 Flash (via AI SDK)                                                                 |
| CSV parsing        | PapaParse                                                                                            |
| Schema validation  | Zod                                                                                                  |
| Runtime            | Node.js `>=22.13.0`; Bun for scripts and tests                                                       |
| Storage            | LibSQL (`mastra.db`, see Databases); observability and metrics queries via DuckDB (`@mastra/duckdb`) |

`src/mastra/index.ts` swaps DuckDB's observability store into the LibSQL storage because the LibSQL observability store does not implement metric aggregation queries.

The `mappingCoverage` score only measures how many template columns received a mapping, not whether the mapping is right. Correctness is measured by the offline evaluation below.

## Evaluation

`bun run eval` measures column-mapping correctness against labelled datasets in `evals/datasets/*.json`. Each sample holds a CSV header row, sample rows, a template (columns and optional alias dictionary) and an `expected` map from every template column title to its correct CSV header, or `null` if it must stay unmapped. Datasets are validated with a Zod schema (`evals/dataset.ts`).

The twelve samples cover easy baselines and harder failure modes:

| Sample               | What it probes                                                                     |
| -------------------- | ---------------------------------------------------------------------------------- |
| `exact-titles`       | headers equal the template titles, in another order and casing                     |
| `alias-hits`         | every header is in the alias dictionary                                            |
| `semantic-names`     | names only an LLM can resolve (`Unit Cost` to `price`)                             |
| `distractor-columns` | unrelated columns that must stay unmapped                                          |
| `missing-optional`   | an optional template column with no counterpart                                    |
| `erp-abbreviations`  | terse ERP headers (`ITM_DESC`, `QTY_OH`, `CUR_CD`)                                 |
| `competing-columns`  | near-duplicates (`List Price`, `Cost Price`, `Price Incl. VAT`; several dates)     |
| `noisy-headers`      | mojibake BOM, emoji, punctuation, irregular spacing                                |
| `german-headers`     | non-English headers with purchase and selling price                                |
| `spanish-contacts`   | a CRM domain in Spanish, with competing phone and date columns                     |
| `wide-shop-export`   | 27 columns, six relevant, several lookalikes (`Title` vs `SEO Title`)              |
| `lookalike-traps`    | `Email Opt-In`, `Phone Type`, `Discount Code` must not fill email, phone, discount |

For each sample the real `proposeColumnMappingStep` runs and each template column is classified:

| Outcome   | Meaning                                        |
| --------- | ---------------------------------------------- |
| correct   | mapped to the expected header                  |
| incorrect | mapped to a header other than the expected one |
| missed    | expected a header but left unmapped            |
| spurious  | expected `null` but mapped to some header      |

- precision = correct / (correct + incorrect + spurious)
- recall = correct / (correct + incorrect + missed)

Overall figures are micro-averaged: counts are summed across samples before the ratios are taken. A ratio with an empty denominator is reported as 100%.

```shell
bun run eval            # LLM mode: needs GOOGLE_GENERATIVE_AI_API_KEY, calls Gemini
bun run eval --offline  # no network: alias dictionary and title matching only
```

Offline mode stubs the LLM call, so semantic samples score 0% recall; it is a floor for the deterministic part of the pipeline. LLM runs overwrite the committed `evals/results/latest.json` and [`evals/results/latest.md`](evals/results/latest.md). Offline runs write `evals/results/latest-offline.{json,md}` instead, which is gitignored, so CI and local offline runs never overwrite the committed LLM results.

## Project Structure

```
src/mastra/
├── index.ts                          # Mastra instance: workflow, storage, scorers
├── models.ts                         # Shared LLM model definitions
├── metrics/                          # RunMetrics schemas, record.ts, report.ts, scorers/
└── workflow/
    ├── index.ts                      # Workflow definition and step chain
    ├── shared/                       # Zod schemas, FileStore (input/output stores), utils
    └── steps/                        # One directory per step (see Workflow steps)
samples/                              # Sample CSVs and samples/templates/products.json
scripts/demo.ts                       # bun run demo
scripts/eval.ts                       # bun run eval
scripts/cleanup-outputs.ts            # bun run cleanup:outputs
evals/                                # Mapping-accuracy datasets, scoring, results
```

## License

MIT. See `LICENSE`.

## Learn More

- [Mastra Docs — Workflows](https://mastra.ai/docs/workflows)
- [Mastra Docs — Suspend & Resume](https://mastra.ai/docs/workflows/suspend-and-resume)
- [Mastra Docs — Human-in-the-loop](https://mastra.ai/docs/workflows/human-in-the-loop)
