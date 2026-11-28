import { describe, expect, it } from "bun:test";
import { countMappings, scoreCounts, sumCounts } from "../scoring";

describe("countMappings", () => {
  it("classifies correct, incorrect, missed and spurious", () => {
    const counts = countMappings(
      { a: "A", b: "B", c: "C", d: null, e: null },
      { a: "A", b: "X", c: undefined, d: "D", e: undefined },
    );

    expect(counts).toEqual({
      correct: 1,
      incorrect: 1,
      missed: 1,
      spurious: 1,
    });
  });

  it("treats a missing proposal key as unmapped", () => {
    expect(countMappings({ a: "A", b: null }, {})).toEqual({
      correct: 0,
      incorrect: 0,
      missed: 1,
      spurious: 0,
    });
  });
});

describe("scoreCounts", () => {
  it("computes precision and recall", () => {
    const score = scoreCounts({
      correct: 6,
      incorrect: 1,
      missed: 1,
      spurious: 1,
    });

    expect(score.precision).toBeCloseTo(6 / 8);
    expect(score.recall).toBeCloseTo(6 / 8);
  });

  it("penalises spurious in precision only and missed in recall only", () => {
    expect(
      scoreCounts({ correct: 2, incorrect: 0, missed: 0, spurious: 2 }),
    ).toMatchObject({ precision: 0.5, recall: 1 });
    expect(
      scoreCounts({ correct: 2, incorrect: 0, missed: 2, spurious: 0 }),
    ).toMatchObject({ precision: 1, recall: 0.5 });
  });

  it("returns 1 when a denominator is empty", () => {
    expect(
      scoreCounts({ correct: 0, incorrect: 0, missed: 0, spurious: 0 }),
    ).toMatchObject({ precision: 1, recall: 1 });
  });

  it("returns 0 when nothing is correct but something was proposed", () => {
    expect(
      scoreCounts({ correct: 0, incorrect: 2, missed: 0, spurious: 0 }),
    ).toMatchObject({ precision: 0, recall: 0 });
  });
});

describe("sumCounts", () => {
  it("micro-averages by summing counts", () => {
    const total = sumCounts([
      { correct: 1, incorrect: 0, missed: 1, spurious: 0 },
      { correct: 3, incorrect: 1, missed: 0, spurious: 2 },
    ]);

    expect(total).toEqual({ correct: 4, incorrect: 1, missed: 1, spurious: 2 });
  });
});
