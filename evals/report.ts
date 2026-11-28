import { scoreCounts, type MappingCounts, type MappingScore } from "./scoring";

export type EvalMode = "offline" | "llm";

export interface SampleResult extends MappingScore {
  name: string;
  description: string;
  proposed: Record<string, string | null>;
  expected: Record<string, string | null>;
}

export interface EvalResults {
  mode: EvalMode;
  timestamp: string;
  samples: Array<SampleResult>;
  overall: MappingScore;
}

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

const HEADERS = [
  "sample",
  "correct",
  "incorrect",
  "missed",
  "spurious",
  "precision",
  "recall",
];

const toRow = (label: string, s: MappingScore): Array<string> => [
  label,
  String(s.correct),
  String(s.incorrect),
  String(s.missed),
  String(s.spurious),
  pct(s.precision),
  pct(s.recall),
];

const rowsOf = (results: EvalResults): Array<Array<string>> => [
  ...results.samples.map((s) => toRow(s.name, s)),
  toRow("OVERALL (micro)", results.overall),
];

export const formatConsoleTable = (results: EvalResults): string => {
  const rows = [HEADERS, ...rowsOf(results)];
  const widths = HEADERS.map((_, i) =>
    Math.max(...rows.map((r) => r[i].length)),
  );
  const line = (row: Array<string>): string =>
    row.map((cell, i) => cell.padEnd(widths[i])).join("  ");

  return [
    `Mode: ${results.mode}`,
    line(HEADERS),
    widths.map((w) => "-".repeat(w)).join("  "),
    ...rowsOf(results).map(line),
  ].join("\n");
};

export const formatMarkdown = (results: EvalResults): string => {
  const table = [HEADERS, ...rowsOf(results)].map(
    (row) => `| ${row.join(" | ")} |`,
  );
  table.splice(1, 0, `| ${HEADERS.map(() => "---").join(" | ")} |`);

  const details = results.samples.flatMap((s) => [
    `### ${s.name}`,
    "",
    s.description,
    "",
    "| template column | expected | proposed |",
    "| --- | --- | --- |",
    ...Object.keys(s.expected).map(
      (title) =>
        `| ${title} | ${s.expected[title] ?? "_unmapped_"} | ${s.proposed[title] ?? "_unmapped_"} |`,
    ),
    "",
  ]);

  return [
    "# Column mapping evaluation",
    "",
    `- Mode: \`${results.mode}\`${results.mode === "offline" ? " (LLM not called; alias dictionary and title matching only)" : ""}`,
    `- Generated: ${results.timestamp}`,
    "",
    ...table,
    "",
    "## Per-sample detail",
    "",
    ...details,
  ].join("\n");
};

export const buildResults = (
  mode: EvalMode,
  timestamp: string,
  samples: Array<SampleResult>,
  overallCounts: MappingCounts,
): EvalResults => ({
  mode,
  timestamp,
  samples,
  overall: scoreCounts(overallCounts),
});
