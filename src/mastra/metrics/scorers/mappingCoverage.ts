import { createScorer } from "@mastra/core/evals";
import { z } from "zod";
import { runMetricsSchema } from "../schemas";
import { computeScores } from "../report";

export const mappingCoverageScorer = createScorer({
  id: "mapping-coverage",
  description:
    "Scores how many template columns received a CSV column mapping (coverage, not correctness)",
  type: {
    input: z.undefined(),
    output: runMetricsSchema,
  },
}).generateScore(({ run }) => computeScores(run.output).mappingCoverage);
