import type { GoalGraphSnapshot } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { problemKey } from './takeoverProblem';

const graph = () =>
  ({
    goal: { requirement: 'Build the current delivery' },
    nodes: [{ id: 'node-1', taskId: 'task-1' }],
    edges: [{ sourceNodeId: 'node-1', targetNodeId: 'gate-1', kind: 'leads_to' }],
    decisions: [],
  }) as unknown as GoalGraphSnapshot;
const problem = { taskId: 'task-1', reason: 'Task attempt budget was exhausted' };

describe('takeover problem identity', () => {
  it('invalidates a cached question after the owner answers its recovery gate', () => {
    const current = graph();
    const before = problemKey(problem, current);
    current.decisions.push({
      id: 'decision-1',
      nodeId: 'gate-1',
      status: 'resolved',
      resolvedOptionId: 'reuse',
      resolution: 'Reuse the existing screenshots',
    } as GoalGraphSnapshot['decisions'][number]);

    expect(problemKey(problem, current)).not.toBe(before);
  });

  it('invalidates a diagnosis after the requirement changes', () => {
    const current = graph();
    const before = problemKey(problem, current);
    current.goal.requirement = 'Build the revised delivery';
    expect(problemKey(problem, current)).not.toBe(before);
  });

  it('does not grant another recovery turn for bookkeeping or unrelated answers', () => {
    const current = graph();
    const before = problemKey(problem, current);
    current.decisions.push({
      id: 'other',
      nodeId: 'other-gate',
      status: 'resolved',
      resolvedOptionId: 'retry',
    } as GoalGraphSnapshot['decisions'][number]);
    current.nodes[0].updatedAt = new Date();
    expect(problemKey(problem, current)).toBe(before);
  });

  it('invalidates a diagnosis when the approved contract is explicitly revised', () => {
    const current = graph();
    current.goal.config = { acceptance: { criteriaIds: ['criterion-1'] } };
    const before = problemKey(problem, current);
    current.goal.config.acceptance!.contractUpdatedAt = '2026-12-23T10:00:00Z';
    expect(problemKey(problem, current)).not.toBe(before);
  });
});
