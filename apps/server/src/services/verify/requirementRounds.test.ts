import { describe, expect, it } from 'vitest';

import { roundsForRequirement } from './requirementRounds';

const rounds = [
  { id: 'old', createdAt: new Date('2026-12-20T09:00:00Z') },
  { id: 'new', createdAt: new Date('2026-12-20T10:00:00Z') },
];

describe('rounds for the current requirement', () => {
  it('excludes frozen checks from the previous requirement without deleting history', () => {
    expect(roundsForRequirement(rounds, { requirementUpdatedAt: '2026-12-20T09:30:00Z' })).toEqual([
      rounds[1],
    ]);
    expect(rounds).toHaveLength(2);
  });

  it('retains all rounds when the requirement has not been revised', () => {
    expect(roundsForRequirement(rounds)).toBe(rounds);
  });

  it('does not silently discard evidence for a malformed revision timestamp', () => {
    expect(roundsForRequirement(rounds, { requirementUpdatedAt: 'invalid' })).toBe(rounds);
  });
});
