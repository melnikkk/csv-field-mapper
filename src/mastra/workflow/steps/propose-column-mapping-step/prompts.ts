import { TemplateColumns } from "../../shared/schemas/templateSchema";

export interface CsvHeaderWithSamples {
  header: string;
  samples: Array<string>;
}

export const buildColumnMappingPrompt = (
  unresolvedHeadersWithsSamples: Array<CsvHeaderWithSamples>,
  templateColumns: TemplateColumns,
): string => {
  const headersText = unresolvedHeadersWithsSamples
    .map(({ header, samples }) => {
      const samplesString = samples.length
        ? ` (samples: ${samples.map((sample) => `"${sample}"`).join(", ")})`
        : "";

      return `- "${header}"${samplesString}`;
    })
    .join("\n");

  const schemaText = templateColumns
    .map(
      (column) =>
        `- ${column.title}${column.required ? " (required)" : ""}${column.description ? `: ${column.description}` : ""}`,
    )
    .join("\n");

  return [
    "Map each CSV header to the most appropriate template column.",
    "Set templateColumnTitle to null if no confident match exists (confidence < 0.4).",
    "Judge by the sample values as well as the header: map a header only if its values are the data the template column describes. A header that merely shares a word with a column (e.g. a phone type next to a phone number column) must map to null.",
    "",
    "CSV headers to resolve:",
    headersText,
    "",
    "Template schema:",
    schemaText,
  ].join("\n");
};
