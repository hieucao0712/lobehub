import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setAcceptanceCriteria, updateRequirement } from './requirement';
import type { GoalServiceContext } from './types';

const mocks = vi.hoisted(() => ({
  findGoal: vi.fn(),
  updateGoal: vi.fn(),
  graph: vi.fn(),
  updateNode: vi.fn(),
  tasks: vi.fn(),
  updateTask: vi.fn(),
  comment: vi.fn(),
  criteria: vi.fn(),
  acceptance: vi.fn(),
  updateAcceptance: vi.fn(),
  patchMetadata: vi.fn(),
}));
vi.mock('@/database/models/goal', () => ({
  GoalModel: class {
    findByIdForUpdate = mocks.findGoal;
    update = mocks.updateGoal;
  },
}));
vi.mock('@/database/models/goalGraph', () => ({
  GoalGraphModel: class {
    getGraph = mocks.graph;
    updateNodeDescription = mocks.updateNode;
  },
}));
vi.mock('@/database/models/task', () => ({
  TaskModel: class {
    findByIds = mocks.tasks;
    update = mocks.updateTask;
    addComment = mocks.comment;
  },
}));
vi.mock('@/database/models/verifyCriterion', () => ({
  VerifyCriterionModel: class {
    findByIds = mocks.criteria;
  },
}));
vi.mock('@/database/models/acceptance', () => ({
  AcceptanceModel: class {
    findBySubject = mocks.acceptance;
    update = mocks.updateAcceptance;
    patchMetadata = mocks.patchMetadata;
  },
}));

const previous = () => ({
  id: 'goal-1',
  requirement: 'Original requirement',
  config: { acceptance: { criteriaIds: ['approved-1'] }, recovery: { maxAttemptsPerTask: 3 } },
});
const ctx = {
  db: { transaction: async (run: (tx: object) => Promise<unknown>) => run({}) },
  userId: 'owner',
  buildTaskAcceptanceRequirement: (graph: { goal: { requirement: string } }) =>
    graph.goal.requirement,
} as unknown as GoalServiceContext;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findGoal.mockResolvedValue(previous());
  mocks.updateGoal.mockImplementation(async (_id, patch) => ({ ...previous(), ...patch }));
  mocks.criteria.mockResolvedValue([{ id: 'approved-1' }]);
  mocks.graph.mockResolvedValue({
    goal: previous(),
    nodes: [
      {
        id: 'terminal',
        title: 'Complete full Goal acceptance',
        kind: 'task',
        status: 'active',
        taskId: 'task-1',
        description: 'Prove Original requirement',
      },
      { id: 'done', title: 'Finished work', kind: 'task', status: 'resolved', taskId: 'done-task' },
    ],
  });
  mocks.tasks.mockResolvedValue([
    { id: 'task-1', status: 'paused', instruction: 'Follow Original requirement' },
  ]);
  mocks.acceptance.mockResolvedValue({
    id: 'acceptance-1',
    status: 'active',
    config: { enabled: true },
    metadata: { title: 'Existing evidence' },
  });
});

describe('editing a Goal requirement', () => {
  it('refuses a text-only edit when approved criteria need explicit review', async () => {
    await expect(updateRequirement(ctx, 'goal-1', 'New requirement')).rejects.toThrow(
      'explicitly confirm',
    );
    expect(mocks.updateGoal).not.toHaveBeenCalled();
    expect(mocks.updateAcceptance).not.toHaveBeenCalled();
  });

  it('keeps approved criteria and synchronizes the next terminal attempt', async () => {
    await updateRequirement(ctx, 'goal-1', 'New requirement', ['approved-1']);

    expect(mocks.updateGoal).toHaveBeenCalledWith('goal-1', {
      requirement: 'New requirement',
      config: {
        ...previous().config,
        acceptance: { criteriaIds: ['approved-1'], contractUpdatedAt: expect.any(String) },
      },
    });
    expect(mocks.updateTask).toHaveBeenCalledWith('task-1', {
      instruction: 'Follow New requirement',
    });
    expect(mocks.updateNode).toHaveBeenCalledWith('goal-1', 'terminal', 'Prove New requirement');
    expect(mocks.updateAcceptance).toHaveBeenCalledWith('acceptance-1', {
      requirement: 'New requirement',
      config: { enabled: true, verifyCriteriaIds: ['approved-1'] },
    });
    expect(mocks.patchMetadata).toHaveBeenCalledWith('acceptance-1', {
      requirementUpdatedAt: expect.any(String),
    });
    expect(mocks.comment).toHaveBeenCalledTimes(1);
  });

  it('does not change an in-flight terminal contract', async () => {
    mocks.tasks.mockResolvedValue([{ id: 'task-1', status: 'running' }]);
    await expect(
      updateRequirement(ctx, 'goal-1', 'New requirement', ['approved-1']),
    ).rejects.toThrow('Finish or cancel');
    expect(mocks.updateGoal).not.toHaveBeenCalled();
  });

  it('rejects inaccessible criteria before making any changes', async () => {
    mocks.criteria.mockResolvedValue([]);
    await expect(
      updateRequirement(ctx, 'goal-1', 'New requirement', ['other-owner']),
    ).rejects.toThrow('not found');
    expect(mocks.updateGoal).not.toHaveBeenCalled();
  });

  it('does not invalidate evidence for an unchanged requirement', async () => {
    await updateRequirement(ctx, 'goal-1', 'Original requirement');
    expect(mocks.updateGoal).not.toHaveBeenCalled();
    expect(mocks.updateAcceptance).not.toHaveBeenCalled();
  });

  it('does not require criterion IDs for a Goal without structured criteria', async () => {
    mocks.findGoal.mockResolvedValue({ ...previous(), config: {} });
    await updateRequirement(ctx, 'goal-1', 'New requirement');
    expect(mocks.updateGoal).toHaveBeenCalledWith('goal-1', {
      requirement: 'New requirement',
      config: { acceptance: { contractUpdatedAt: expect.any(String) } },
    });
  });

  it('revises only the criterion binding without overwriting the requirement', async () => {
    await setAcceptanceCriteria(ctx, 'goal-1', ['approved-1']);
    expect(mocks.updateGoal).toHaveBeenCalledWith('goal-1', {
      config: {
        ...previous().config,
        acceptance: { criteriaIds: ['approved-1'], contractUpdatedAt: expect.any(String) },
      },
    });
    expect(mocks.updateTask).not.toHaveBeenCalled();
    expect(mocks.patchMetadata).toHaveBeenCalledOnce();
  });

  it('keeps the current contract when criteria are edited during terminal execution', async () => {
    mocks.tasks.mockResolvedValue([{ id: 'task-1', status: 'running' }]);
    await expect(setAcceptanceCriteria(ctx, 'goal-1', ['approved-1'])).rejects.toThrow(
      'Finish or cancel',
    );
    expect(mocks.updateGoal).not.toHaveBeenCalled();
  });

  it('does not rewrite the acceptance contract of an ended Goal', async () => {
    mocks.findGoal.mockResolvedValue({ ...previous(), status: 'achieved' });
    await expect(
      updateRequirement(ctx, 'goal-1', 'New requirement', ['approved-1']),
    ).rejects.toThrow('Reopen');
    expect(mocks.updateGoal).not.toHaveBeenCalled();
  });

  it('rejects duplicate criterion IDs instead of creating repeated checks', async () => {
    await expect(
      updateRequirement(ctx, 'goal-1', 'New requirement', ['approved-1', 'approved-1']),
    ).rejects.toThrow('must not repeat');
    expect(mocks.updateGoal).not.toHaveBeenCalled();
  });

  it('preserves completed task instructions and accepted deliveries', async () => {
    mocks.tasks.mockResolvedValue([
      { id: 'task-1', status: 'completed', instruction: 'Original requirement' },
    ]);
    await updateRequirement(ctx, 'goal-1', 'New requirement', ['approved-1']);
    expect(mocks.updateTask).not.toHaveBeenCalled();
    expect(mocks.updateAcceptance).not.toHaveBeenCalled();
  });
});
