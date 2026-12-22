# AGENTS.md

You are a TypeScript developer experienced with the Mastra framework. You build AI agents, tools, workflows, and scorers. You follow strict TypeScript practices and always consult up-to-date Mastra documentation before making changes.

## CRITICAL: Load `mastra` skill

**BEFORE doing ANYTHING with Mastra, load the `mastra` skill FIRST.** Never rely on cached knowledge as Mastra's APIs change frequently between versions. Use the skill to read up-to-date documentation from `node_modules`.

## Project Overview

This is a **Mastra** project written in TypeScript. Mastra is a framework for building AI-powered applications and agents with a modern TypeScript stack. The Node.js runtime is `>=22.13.0`.

## Commands

```bash
bun run dev             # Start Mastra Studio at localhost:4111 (long-running, use a separate terminal)
bun run build           # Build a production-ready server
bun run test            # Run tests (isolated per file; no API key needed)
bun run test:coverage   # Tests with coverage thresholds
bun run typecheck       # tsc --noEmit
bun run lint            # oxlint
bun run fmt:check       # oxfmt check (bun run fmt to fix)
bun run eval --offline  # Mapping eval without an LLM
bun run cleanup:outputs # Delete stale intermediate CSVs (--older-than, default 7d)
```

## Project Structure

| Path                                                        | Description                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/mastra/index.ts`                                       | Mastra instance — registers `csvFieldMapperWorkflow`, scorers, and LibSQL storage (observability swapped to DuckDB) |
| `src/mastra/databaseLocation.ts`                            | LibSQL URL and DuckDB path from `MASTRA_STORAGE_URL` / `MASTRA_DUCKDB_PATH`                                         |
| `src/mastra/models.ts`                                      | `getModel()` factory: Gemini via `@ai-sdk/google`, id from `CSV_MAPPER_MODEL` (default `gemini-2.5-flash`)          |
| `src/mastra/server/`                                        | Optional bearer-token auth middleware for the HTTP API (`API_TOKEN`)                                                |
| `src/mastra/workflow/index.ts`                              | Workflow definition and step chain                                                                                  |
| `src/mastra/workflow/steps/analyze-csv-step/`               | Parse CSV, enforce size/encoding limits, extract headers                                                            |
| `src/mastra/workflow/steps/propose-column-mapping-step/`    | Alias dict lookup → LLM fallback for column mapping                                                                 |
| `src/mastra/workflow/steps/approve-column-mapping-step/`    | Suspend/resume for human review; supports approve/revise/abort                                                      |
| `src/mastra/workflow/steps/apply-column-mapping-step/`      | Rewrite CSV with approved column mappings                                                                           |
| `src/mastra/workflow/steps/validate-cell-values-step/`      | Per-cell validation + auto-fix via `fixerStrategy`                                                                  |
| `src/mastra/workflow/steps/propose-cell-values-fixes-step/` | LLM-assisted fix proposals for cells that couldn't be auto-fixed                                                    |
| `src/mastra/workflow/steps/approve-cell-values-fixes-step/` | Suspend/resume for human review of proposed cell fixes                                                              |
| `src/mastra/workflow/steps/apply-cell-values-fixes-step/`   | Apply approved cell fixes and write the final validated CSV                                                         |
| `src/mastra/workflow/steps/generate-metrics-report-step/`   | Build the metrics report at the end of the workflow                                                                 |
| `src/mastra/workflow/shared/schemas/`                       | Shared Zod schemas: template, mapping, rows, validation, workflow I/O                                               |
| `src/mastra/workflow/shared/storage/`                       | `FileStore` interface, `LocalFileStore`, input/output stores (`INPUT_DIR`, `OUTPUT_DIR`), `getProjectRoot`          |
| `src/mastra/workflow/shared/utils/`                         | Shared helpers: LLM retry, step logger, human-wait timing, bail outputs, intermediate file cleanup                  |
| `src/mastra/metrics/`                                       | Metrics recording, report, and scorers (mapping coverage, efficiency, HITL burden)                                  |
| `src/mastra/workflow/shared/testUtils/`                     | Scripted mock model, temp stores and workflow harness for tests                                                     |
| `src/mastra/workflow/__tests__/`                            | Cross-step specs; end-to-end ones in `integration/` (step specs live next to each step)                             |
| `evals/`                                                    | Labelled column-mapping datasets, scoring and committed results (`evals/results/latest.*`)                          |
| `scripts/`                                                  | `demo.ts`, `eval.ts`, `smoke.ts`, `cleanup-outputs.ts`                                                              |
| `outputs/`                                                  | Runtime output CSVs and metrics (gitignored, created at run time; see `OUTPUT_DIR`)                                 |
| `samples/`                                                  | Sample CSVs and `samples/templates/products.json`; also marks the project root for path resolution                  |

### Top-level files

| File            | Description                                                       |
| --------------- | ----------------------------------------------------------------- |
| `.env.example`  | Copy to `.env` and set `GOOGLE_GENERATIVE_AI_API_KEY`             |
| `package.json`  | Defines project metadata, dependencies, and available bun scripts |
| `tsconfig.json` | TypeScript configuration                                          |

## Boundaries

### Always do

- Load the `mastra` skill before any Mastra-related work
- Register new agents, tools, workflows, and scorers in `src/mastra/index.ts`
- Use schemas for tool inputs and outputs
- Run `bun run build` to verify changes compile

### Never do

- Never commit `.env` files or secrets
- Never modify `node_modules` or Mastra's database files directly
- Never hardcode API keys (always use environment variables)

## Resources

- [Mastra Documentation](https://mastra.ai/llms.txt)
- [Mastra .well-known skills discovery](https://mastra.ai/.well-known/skills/index.json)
