import { describe, expect, it, vi } from 'vitest';

import { UpdateGoalConfigRequestSchema } from './goal-advanced.type';
import { GoalConfigSchema, UpdateGoalRequestSchema } from './goal.type';

vi.mock('@lobechat/types', async () => ({
  ...(await import('../../../types/src/goal')),
  ...(await import('../../../types/src/goalReport')),
}));
vi.mock('../common/errors', () => ({ ApiException: class extends Error {} }));

describe.each([
  ['Goal update', UpdateGoalRequestSchema],
  ['Goal configuration update', UpdateGoalConfigRequestSchema],
] as const)('%s contract edits', (_name, schema) => {
  it('preserves explicitly reviewed criterion IDs with a requirement edit', () => {
    const patch = { requirement: 'Revised delivery', criteriaIds: ['approved-1'] };
    expect(schema.parse(patch)).toEqual(patch);
  });

  it('rejects a criterion confirmation without the corresponding requirement', () => {
    expect(
      schema.safeParse({ criteriaIds: ['approved-1'], budget: { maxRounds: 4 } }).success,
    ).toBe(false);
  });

  it('rejects empty criterion IDs', () => {
    expect(schema.safeParse({ requirement: 'Revised delivery', criteriaIds: [''] }).success).toBe(
      false,
    );
  });
});

it('retains the acceptance contract revision in Goal API responses', () => {
  const config = {
    acceptance: { criteriaIds: ['approved-1'], contractUpdatedAt: '2026-12-23T10:00:00Z' },
  };
  expect(GoalConfigSchema.parse(config)).toEqual(config);
});
