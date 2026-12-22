import { MockLanguageModelV3 } from "ai/test";

export type ScriptedResponse = Record<string, unknown> | Error;

export interface ScriptedModel {
  model: MockLanguageModelV3;
  callCount: () => number;
  prompts: () => Array<string>;
}

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

export const createScriptedModel = (
  responses: Array<ScriptedResponse> = [],
  fallback: ScriptedResponse = new Error("unscripted LLM call"),
): ScriptedModel => {
  const queue = [...responses];
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      const next = queue.shift() ?? fallback;

      if (next instanceof Error) throw next;

      return {
        content: [{ type: "text", text: JSON.stringify(next) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      };
    },
  });

  return {
    model,
    callCount: () => model.doGenerateCalls.length,
    prompts: () =>
      model.doGenerateCalls.map((call) => JSON.stringify(call.prompt)),
  };
};

export const mappingProposal = (
  mappings: Array<{
    csvHeader: string;
    templateColumnTitle: string | null;
    confidence: number;
  }>,
): ScriptedResponse => ({ mappings });

export const cellFixProposal = (
  fixes: Array<{
    columnTitle: string;
    rowIndex: number;
    proposedValue: string | null;
  }>,
): ScriptedResponse => ({ fixes });
