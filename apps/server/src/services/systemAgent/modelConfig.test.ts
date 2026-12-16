import { DEFAULT_SYSTEM_AGENT_CONFIG } from '@lobechat/const';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveSystemAgentModelConfig } from './modelConfig';

const { appEnvMock } = vi.hoisted(() => ({
  appEnvMock: { SYSTEM_AGENT: '' as string | undefined },
}));

vi.mock('@/envs/app', () => ({ appEnv: appEnvMock }));

describe('resolveSystemAgentModelConfig', () => {
  beforeEach(() => {
    appEnvMock.SYSTEM_AGENT = '';
  });

  it('should keep a configured LobeHub chat model', async () => {
    const result = await resolveSystemAgentModelConfig({
      taskConfig: {
        model: 'deepseek-v4-pro',
        provider: 'lobehub',
      },
      taskKey: 'topic',
    });

    expect(result).toEqual({ model: 'deepseek-v4-pro', provider: 'lobehub' });
  });

  it('should let runtime hooks resolve LobeHub model mapping', async () => {
    const result = await resolveSystemAgentModelConfig({
      taskConfig: {
        model: 'mapped-topic-model',
        provider: 'lobehub',
      },
      taskKey: 'topic',
    });

    expect(result).toEqual({ model: 'mapped-topic-model', provider: 'lobehub' });
  });

  it('should keep deprecated LobeHub model ids for runtime-level rejection', async () => {
    const result = await resolveSystemAgentModelConfig({
      taskConfig: {
        model: 'ag/gemini-3.1-pro-high',
        provider: 'lobehub',
      },
      taskKey: 'topic',
    });

    expect(result).toEqual({ model: 'ag/gemini-3.1-pro-high', provider: 'lobehub' });
  });

  it('should keep non-LobeHub provider model ids untouched', async () => {
    const result = await resolveSystemAgentModelConfig({
      taskConfig: {
        model: 'private-model',
        provider: 'openai-compatible',
      },
      taskKey: 'topic',
    });

    expect(result).toEqual({ model: 'private-model', provider: 'openai-compatible' });
  });

  it('should ignore disabled claudecli config and fall back to SYSTEM_AGENT or defaults', async () => {
    appEnvMock.SYSTEM_AGENT = 'goal=aihubmix/claude-haiku-5-5';

    await expect(
      resolveSystemAgentModelConfig({
        taskConfig: {
          model: 'claude-cli-sonnet',
          provider: 'claudecli',
        },
        taskKey: 'goal',
      }),
    ).resolves.toEqual({ model: 'claude-haiku-5-5', provider: 'aihubmix' });

    appEnvMock.SYSTEM_AGENT = '';
    await expect(
      resolveSystemAgentModelConfig({
        taskConfig: {
          model: 'claude-cli-sonnet',
          provider: 'claudecli',
        },
        taskKey: 'goal',
      }),
    ).resolves.toEqual(DEFAULT_SYSTEM_AGENT_CONFIG.goal);
  });
});
