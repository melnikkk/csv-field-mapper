import { describe, expect, it } from "bun:test";
import { workflowOutputSchema } from "../workflowOutputSchema";

const metrics = {
  metricsFileKey: "metrics.json",
  metricsFilePath: "/out/metrics.json",
};

const completed = {
  status: "completed",
  outputFileKey: "final.csv",
  outputFilePath: "/out/final.csv",
  ...metrics,
  autoFixed: [],
  appliedFixes: [],
  unresolved: [],
  approvedMappings: [],
};

const aborted = {
  status: "aborted",
  reason: "User aborted column mapping",
  ...metrics,
  abortedAt: "column-mapping",
};

const failed = {
  status: "failed",
  reason: "File too large",
  ...metrics,
  failedAt: "analyze-csv",
};

describe("workflowOutputSchema", () => {
  it.each([
    ["completed", completed],
    ["aborted", aborted],
    ["failed", failed],
  ])("parses the %s variant", (_label, value) => {
    expect(workflowOutputSchema.safeParse(value).success).toBe(true);
  });

  it("accepts both abort stages", () => {
    for (const abortedAt of ["column-mapping", "cell-fixes"]) {
      expect(
        workflowOutputSchema.safeParse({ ...aborted, abortedAt }).success,
      ).toBe(true);
    }
  });

  it("rejects an unknown status", () => {
    expect(
      workflowOutputSchema.safeParse({ ...failed, status: "bailed" }).success,
    ).toBe(false);
  });

  it("rejects a missing status", () => {
    const { status: _status, ...withoutStatus } = completed;
    expect(workflowOutputSchema.safeParse(withoutStatus).success).toBe(false);
  });

  it("rejects completed without output fields", () => {
    const { outputFileKey: _key, ...withoutKey } = completed;
    expect(workflowOutputSchema.safeParse(withoutKey).success).toBe(false);
  });

  it("rejects completed without the unresolved list", () => {
    const { unresolved: _unresolved, ...withoutList } = completed;
    expect(workflowOutputSchema.safeParse(withoutList).success).toBe(false);
  });

  it("rejects completed without metrics fields", () => {
    const { metricsFilePath: _path, ...withoutPath } = completed;
    expect(workflowOutputSchema.safeParse(withoutPath).success).toBe(false);
  });

  it("rejects aborted carrying failedAt instead of abortedAt", () => {
    const { abortedAt: _at, ...base } = aborted;
    expect(
      workflowOutputSchema.safeParse({ ...base, failedAt: "analyze-csv" })
        .success,
    ).toBe(false);
  });

  it("rejects failed carrying abortedAt instead of failedAt", () => {
    const { failedAt: _at, ...base } = failed;
    expect(
      workflowOutputSchema.safeParse({ ...base, abortedAt: "cell-fixes" })
        .success,
    ).toBe(false);
  });

  it("rejects an invalid stage value", () => {
    expect(
      workflowOutputSchema.safeParse({ ...aborted, abortedAt: "analyze-csv" })
        .success,
    ).toBe(false);
    expect(
      workflowOutputSchema.safeParse({ ...failed, failedAt: "nowhere" })
        .success,
    ).toBe(false);
  });

  it("rejects aborted without a reason", () => {
    const { reason: _reason, ...withoutReason } = aborted;
    expect(workflowOutputSchema.safeParse(withoutReason).success).toBe(false);
  });
});
