import type { Mastra } from "@mastra/core";

export type LogData = Record<string, unknown>;

export interface StepLogger {
  debug(message: string, data?: LogData): void;
  info(message: string, data?: LogData): void;
  warn(message: string, data?: LogData): void;
  error(message: string, data?: LogData): void;
}

export const noopStepLogger: StepLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

export const getStepLogger = (
  mastra: Mastra | undefined,
  context: { step: string; runId?: string },
): StepLogger => {
  const logger = mastra?.getLogger();

  if (!logger) {
    return noopStepLogger;
  }

  const bind =
    (level: "debug" | "info" | "warn" | "error") =>
    (message: string, data?: LogData): void =>
      logger[level](message, { ...context, ...data });

  return {
    debug: bind("debug"),
    info: bind("info"),
    warn: bind("warn"),
    error: bind("error"),
  };
};
