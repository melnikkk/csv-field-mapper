export type ExpectedMapping = Record<string, string | null>;
export type ProposedMapping = Record<string, string | undefined>;

export interface MappingCounts {
  correct: number;
  incorrect: number;
  missed: number;
  spurious: number;
}

export interface MappingScore extends MappingCounts {
  precision: number;
  recall: number;
}

const ratio = (numerator: number, denominator: number): number =>
  denominator === 0 ? 1 : numerator / denominator;

export const countMappings = (
  expected: ExpectedMapping,
  proposed: ProposedMapping,
): MappingCounts => {
  const counts: MappingCounts = {
    correct: 0,
    incorrect: 0,
    missed: 0,
    spurious: 0,
  };

  for (const [title, expectedHeader] of Object.entries(expected)) {
    const proposedHeader = proposed[title];

    if (expectedHeader === null) {
      if (proposedHeader !== undefined) counts.spurious++;
    } else if (proposedHeader === undefined) {
      counts.missed++;
    } else if (proposedHeader === expectedHeader) {
      counts.correct++;
    } else {
      counts.incorrect++;
    }
  }

  return counts;
};

export const scoreCounts = (counts: MappingCounts): MappingScore => ({
  ...counts,
  precision: ratio(
    counts.correct,
    counts.correct + counts.incorrect + counts.spurious,
  ),
  recall: ratio(
    counts.correct,
    counts.correct + counts.incorrect + counts.missed,
  ),
});

export const sumCounts = (all: Array<MappingCounts>): MappingCounts =>
  all.reduce<MappingCounts>(
    (total, c) => ({
      correct: total.correct + c.correct,
      incorrect: total.incorrect + c.incorrect,
      missed: total.missed + c.missed,
      spurious: total.spurious + c.spurious,
    }),
    { correct: 0, incorrect: 0, missed: 0, spurious: 0 },
  );
