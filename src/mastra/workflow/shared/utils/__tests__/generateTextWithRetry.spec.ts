import { beforeEach, describe, expect, mock, it } from "bun:test";

const mockGenerateText = mock(
  (_args?: unknown): Promise<unknown> => Promise.resolve({ output: "ok" }),
);

const { APICallError } = await import("@ai-sdk/provider");

mock.module("ai", () => ({
  APICallError,
  generateText: mockGenerateText,
}));

const { generateTextWithRetry } = await import("../generateTextWithRetry");

const params = { model: "m", prompt: "p" } as never;

describe("generateTextWithRetry", () => {
  beforeEach(() => mockGenerateText.mockReset());

  it("returns the result on first success", async () => {
    mockGenerateText.mockResolvedValue({ output: "ok" });
    expect(await generateTextWithRetry(params, { backoffMs: 0 })).toEqual({
      output: "ok",
    } as never);
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
  });

  it("retries a transient failure and then succeeds", async () => {
    mockGenerateText
      .mockRejectedValueOnce(new Error("503"))
      .mockResolvedValueOnce({ output: "ok" });
    expect(await generateTextWithRetry(params, { backoffMs: 0 })).toEqual({
      output: "ok",
    } as never);
    expect(mockGenerateText).toHaveBeenCalledTimes(2);
  });

  const apiError = (statusCode: number) =>
    new APICallError({
      message: "secret request echo",
      url: "https://example.test",
      requestBodyValues: {},
      statusCode,
    });

  it.each([400, 401, 403, 404])(
    "does not retry a non-retryable %i API error",
    async (statusCode) => {
      mockGenerateText.mockRejectedValue(apiError(statusCode));
      const logger = {
        debug: mock(),
        info: mock(),
        warn: mock(),
        error: mock(),
      };

      await expect(
        generateTextWithRetry(params, { backoffMs: 0, logger }),
      ).rejects.toBeInstanceOf(APICallError);
      expect(mockGenerateText).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        "LLM call failed with a non-retryable error",
        { attempts: 1, errorName: "AI_APICallError", statusCode },
      );
    },
  );

  it.each([408, 429, 500, 503])(
    "retries a retryable %i API error",
    async (statusCode) => {
      mockGenerateText
        .mockRejectedValueOnce(apiError(statusCode))
        .mockResolvedValueOnce({ output: "ok" });

      await generateTextWithRetry(params, { backoffMs: 0 });
      expect(mockGenerateText).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["TimeoutError", "AbortError"])("retries a %s", async (name) => {
    mockGenerateText
      .mockRejectedValueOnce(new DOMException("aborted", name))
      .mockResolvedValueOnce({ output: "ok" });

    await generateTextWithRetry(params, { backoffMs: 0 });
    expect(mockGenerateText).toHaveBeenCalledTimes(2);
  });

  it("passes a per-attempt abort signal and disables SDK retries", async () => {
    mockGenerateText.mockResolvedValue({ output: "ok" });
    await generateTextWithRetry(params, { backoffMs: 0 });
    const args = mockGenerateText.mock.calls[0]![0] as {
      maxRetries: number;
      abortSignal: AbortSignal;
    };
    expect(args.maxRetries).toBe(0);
    expect(args.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("throws the last error after exhausting retries", async () => {
    mockGenerateText.mockRejectedValue(new Error("down"));
    await expect(
      generateTextWithRetry(params, { maxRetries: 2, backoffMs: 0 }),
    ).rejects.toThrow("down");
    expect(mockGenerateText).toHaveBeenCalledTimes(3);
  });

  it("logs each retry and the final failure without the error message", async () => {
    mockGenerateText.mockRejectedValue(new Error("secret prompt echo"));
    const logger = {
      debug: mock(),
      info: mock(),
      warn: mock(),
      error: mock(),
    };
    await expect(
      generateTextWithRetry(params, { maxRetries: 2, backoffMs: 0, logger }),
    ).rejects.toThrow();
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith("LLM call failed, retrying", {
      attempt: 1,
      maxRetries: 2,
      errorName: "Error",
    });
    expect(logger.error).toHaveBeenCalledWith("LLM call failed after retries", {
      attempts: 3,
      errorName: "Error",
    });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain("secret");
  });
});
