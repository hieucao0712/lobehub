import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LobeChatDatabase } from '@/database/type';

import { instantiateVerifyPlanOnStart } from './planInstantiation';

const mocks = vi.hoisted(() => ({
  task: vi.fn(),
  acceptance: vi.fn(),
  run: vi.fn(),
  ensure: vi.fn(),
  setPlan: vi.fn(),
  confirm: vi.fn(),
  metadata: vi.fn(),
  generate: vi.fn(),
  rounds: vi.fn(),
  attach: vi.fn(),
  release: vi.fn(),
}));
vi.mock('@/database/models/acceptanceReview', () => ({ AcceptanceReviewModel: class {} }));
vi.mock('@/database/models/goal', () => ({
  GoalModel: class {
    findByGraphTask = async () => ({ id: 'goal-1' });
  },
}));
vi.mock('@/database/models/task', () => ({
  TaskModel: class {
    findById = mocks.task;
  },
}));
vi.mock('@/database/models/verifyRun', () => ({
  VerifyRunModel: class {
    findByOperation = mocks.run;
    ensureForOperation = mocks.ensure;
    setPlan = mocks.setPlan;
    confirmPlan = mocks.confirm;
    setMetadata = mocks.metadata;
  },
}));
vi.mock('@/server/services/acceptanceReview/reviewPlan', () => ({ buildReviewPlanItems: vi.fn() }));
vi.mock('@/server/services/acceptanceReview/roundContext', () => ({
  reviewIdOfTask: () => undefined,
}));
vi.mock('./acceptanceService', async () => ({
  ...(await import('@lobechat/utils/verify/acceptanceCheckUnion')),
  AcceptanceService: class {
    loadRounds = mocks.rounds;
    attachPolicyRun = mocks.attach;
  },
}));
vi.mock('./planGenerator', () => ({
  VerifyPlanGeneratorService: class {
    generateDraftPlan = mocks.generate;
  },
}));
vi.mock('./taskAcceptance', () => ({
  resolveTaskAcceptance: mocks.acceptance,
  attachTaskRunToAcceptance: mocks.attach,
}));
vi.mock('./undeliveredRound', () => ({ releaseUndeliveredRound: mocks.release }));

const check = {
  id: 'old-check',
  index: 0,
  required: true,
  onFail: 'manual',
  title: 'Old pass condition',
  verifierType: 'agent',
  verifierConfig: {},
};
const db = {} as LobeChatDatabase;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.task.mockResolvedValue({ id: 'task-1', instruction: 'Current task' });
  mocks.acceptance.mockResolvedValue({
    acceptance: { id: 'acceptance-1' },
    config: { enabled: true },
    requirement: 'Current requirement',
  });
  mocks.run.mockResolvedValueOnce(undefined).mockResolvedValue({ id: 'new-run', plan: [check] });
  mocks.ensure.mockResolvedValue({ id: 'new-run' });
  mocks.rounds.mockResolvedValue({
    runs: [
      { id: 'old-run', roundIndex: 1, createdAt: new Date('2026-12-20T09:00:00Z'), plan: [check] },
    ],
    results: [],
  });
});

describe('task verification plan after a contract edit', () => {
  it('does not copy old pass conditions into the revised requirement', async () => {
    mocks.acceptance.mockResolvedValue({
      acceptance: {
        id: 'acceptance-1',
        metadata: { requirementUpdatedAt: '2026-12-20T10:00:00Z' },
      },
      config: { enabled: true },
      requirement: 'Current requirement',
    });

    await instantiateVerifyPlanOnStart(db, 'owner', { operationId: 'op-1', taskId: 'task-1' });

    expect(mocks.setPlan).not.toHaveBeenCalled();
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.confirm).toHaveBeenCalledWith('new-run');
    expect(mocks.attach).toHaveBeenCalledWith('new-run', 'acceptance-1');
  });

  it('reuses the existing checks when the acceptance contract has not changed', async () => {
    await instantiateVerifyPlanOnStart(db, 'owner', { operationId: 'op-1', taskId: 'task-1' });

    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.setPlan).toHaveBeenCalledWith('new-run', [check]);
    expect(mocks.confirm).toHaveBeenCalledWith('new-run');
  });
});
