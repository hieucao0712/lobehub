// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { verifyResultRuntime } from './verifyResult';

const mocks = vi.hoisted(() => ({
  finalize: vi.fn(),
  findOperation: vi.fn(),
  findRun: vi.fn(),
  recompute: vi.fn(),
  updateResult: vi.fn(),
}));

vi.mock('@/database/models/agentOperation', () => ({
  AgentOperationModel: vi.fn(function () {
    return { findById: mocks.findOperation };
  }),
}));
vi.mock('@/database/models/verifyRun', () => ({
  VerifyRunModel: vi.fn(function () {
    return { findByOperation: mocks.findRun };
  }),
}));
vi.mock('@/database/models/verifyCheckResult', () => ({
  VerifyCheckResultModel: vi.fn(function () {
    return { updateByCheckItem: mocks.updateResult };
  }),
}));
vi.mock('@/server/services/verify', () => ({
  finalizeVerifyRun: mocks.finalize,
  VerifyStatusService: vi.fn(function () {
    return { recompute: mocks.recompute };
  }),
}));

const createRuntime = (operationId: string | undefined = 'verifier-op') =>
  verifyResultRuntime.factory({
    operationId,
    serverDB: {} as never,
    toolManifestMap: {},
    userId: 'user-1',
    workspaceId: 'workspace-1',
  });

describe('verifyResultRuntime', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.findOperation.mockResolvedValue({ parentOperationId: 'builder-op' });
    mocks.findRun.mockResolvedValue({ id: 'verify-run' });
  });

  it.each(['passed', 'failed', 'uncertain'] as const)(
    'ends the verifier after recording a %s verdict and settling the parent',
    async (verdict) => {
      const result = await createRuntime().submitVerifyResult({
        checkItemId: 'check-1',
        evidence: 'Captured output',
        verdict,
      });

      expect(mocks.findRun).toHaveBeenCalledWith('builder-op');
      expect(mocks.updateResult).toHaveBeenCalledWith(
        'verify-run',
        'check-1',
        expect.objectContaining({
          status: verdict === 'passed' ? 'passed' : 'failed',
          verdict,
        }),
      );
      expect(mocks.recompute).toHaveBeenCalledWith('builder-op');
      expect(mocks.finalize).toHaveBeenCalledWith(
        expect.anything(),
        'user-1',
        'builder-op',
        {},
        'workspace-1',
      );
      expect(result).toMatchObject({ stop: true, success: true });
    },
  );

  it('keeps the verifier recoverable when its verification session is missing', async () => {
    mocks.findRun.mockResolvedValue(null);

    const result = await createRuntime().submitVerifyResult({
      checkItemId: 'check-1',
      verdict: 'passed',
    });

    expect(result).toMatchObject({ error: 'NO_RUN', success: false });
    expect(result.stop).not.toBe(true);
    expect(mocks.updateResult).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it('does not report completion when the verdict cannot be saved', async () => {
    mocks.updateResult.mockRejectedValue(new Error('Database unavailable'));

    await expect(
      createRuntime().submitVerifyResult({ checkItemId: 'check-1', verdict: 'passed' }),
    ).rejects.toThrow('Database unavailable');
    expect(mocks.recompute).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it('does not report completion when parent settlement fails', async () => {
    mocks.finalize.mockRejectedValue(new Error('Settlement unavailable'));

    await expect(
      createRuntime().submitVerifyResult({ checkItemId: 'check-1', verdict: 'passed' }),
    ).rejects.toThrow('Settlement unavailable');
  });
});
