// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getServerDB } from '@/database/core/db-adaptor';
import { initModelRuntimeFromDB } from '@/server/modules/ModelRuntime';
import { createFtsSearchRepo } from '@/server/services/ftsSearch';

import { userMemoriesRouter } from '.';

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: vi.fn() }));
vi.mock('@/server/modules/ModelRuntime', () => ({ initModelRuntimeFromDB: vi.fn() }));
vi.mock('@/server/globalConfig', () => ({
  getServerDefaultFilesConfig: () => ({ embeddingModel: { model: 'embed', provider: 'openai' } }),
}));
vi.mock('@/database/repositories/userMemory', () => ({
  UserMemoryTopicRepository: class {
    getUserMessagesQueryForTopic = async () => 'Stored conversation';
  },
}));
vi.mock('@/server/services/ftsSearch', () => ({ createFtsSearchRepo: vi.fn() }));

describe('disabled memory search', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getServerDB).mockResolvedValue({
      query: {
        userSettings: { findFirst: vi.fn().mockResolvedValue({ memory: { enabled: false } }) },
      },
    } as any);
  });

  it('rejects memory writes before initializing an API runtime', async () => {
    const caller = userMemoriesRouter.createCaller({ userId: 'cli-user' } as any);
    await expect(caller.reEmbedMemories()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(initModelRuntimeFromDB).not.toHaveBeenCalled();
  });

  it.each(['searchMemory', 'toolSearchMemory', 'retrieveMemoryForTopic'] as const)(
    '%s never initializes an API runtime when memory is disabled',
    async (method) => {
      const caller = userMemoriesRouter.createCaller({ userId: 'cli-user' } as any);
      const result =
        method === 'retrieveMemoryForTopic'
          ? await caller[method]({ topicId: 'topic' })
          : await caller[method]({ queries: ['Stored conversation'] });

      expect(initModelRuntimeFromDB).not.toHaveBeenCalled();
      expect(createFtsSearchRepo).not.toHaveBeenCalled();
      expect(result).toMatchObject({ contexts: [], identities: [], preferences: [] });
    },
  );
});
