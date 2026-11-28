import { google } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export const DEFAULT_MODEL_ID = "gemini-2.5-flash";

export const getModel = (): LanguageModel =>
  google(process.env.CSV_MAPPER_MODEL || DEFAULT_MODEL_ID);
