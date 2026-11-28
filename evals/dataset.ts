import { readdir, readFile } from "fs/promises";
import { join } from "path";
import { z } from "zod";
import {
  aliasDictionarySchema,
  templateColumnsSchema,
} from "../src/mastra/workflow/shared/schemas/templateSchema";
import {
  rowSchema,
  rowsSchema,
} from "../src/mastra/workflow/shared/schemas/rowsSchema";

export const evalSampleSchema = z
  .object({
    name: z.string().min(1),
    description: z.string(),
    headerRow: rowSchema.min(1),
    sampleRows: rowsSchema,
    template: z.object({
      columns: templateColumnsSchema.min(1),
      aliasDictionary: aliasDictionarySchema.optional(),
    }),
    expected: z.record(z.string(), z.string().nullable()),
  })
  .superRefine((sample, ctx) => {
    const titles = new Set(sample.template.columns.map((c) => c.title));

    for (const title of titles) {
      if (!(title in sample.expected)) {
        ctx.addIssue({
          code: "custom",
          message: `expected is missing template column "${title}"`,
        });
      }
    }
    for (const title of Object.keys(sample.expected)) {
      if (!titles.has(title)) {
        ctx.addIssue({
          code: "custom",
          message: `expected references unknown template column "${title}"`,
        });
      }
    }
    for (const header of Object.values(sample.expected)) {
      if (header !== null && !sample.headerRow.includes(header)) {
        ctx.addIssue({
          code: "custom",
          message: `expected header "${header}" is not in headerRow`,
        });
      }
    }
  });

export type EvalSample = z.infer<typeof evalSampleSchema>;

export const DATASETS_DIR = join(import.meta.dir, "datasets");

export const loadDatasets = async (
  dir: string = DATASETS_DIR,
): Promise<Array<EvalSample>> => {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();

  return Promise.all(
    files.map(async (file) =>
      evalSampleSchema.parse(
        JSON.parse(await readFile(join(dir, file), "utf-8")),
      ),
    ),
  );
};
