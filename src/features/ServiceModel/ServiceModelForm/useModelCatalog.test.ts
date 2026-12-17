import {
  heteroAgentSupportsImageInput,
  HETEROGENEOUS_AGENT_CONFIGS,
} from '@lobechat/heterogeneous-agents';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useModelOptions } from './useModelCatalog';

const { agents, guard, state } = vi.hoisted(() => ({
  agents: {
    current: [] as { id: string; heterogeneousType: string; name?: string; title?: string }[],
  },
  guard: { current: {} as { isModelHidden?: (model: string, provider: string) => boolean } },
  state: {
    aiProviderRuntimeConfig: {},
    enabledAiModels: [],
    enabledAiProviders: [],
    enabledChatModelList: [
      {
        children: [
          { abilities: { vision: true }, displayName: 'Mini', id: 'mini' },
          { abilities: { vision: true }, displayName: 'Opus', id: 'opus' },
        ],
        id: 'lobehub',
        name: 'LobeHub',
      },
      { children: [{ abilities: {}, id: 'gpt' }], id: 'openai', name: 'OpenAI' },
    ],
  },
}));

vi.mock('../useServiceModelAgents', () => ({ useServiceModelAgents: () => agents.current }));
vi.mock('@/store/user', () => ({
  useUserStore: (selector: any) => selector({ settings: { systemAgent: {} } }),
}));

vi.mock('@/store/aiInfra', () => ({
  aiProviderSelectors: { enabledAsrModelList: () => [], enabledEmbeddingModelList: () => [] },
  useAiInfraStore: (selector: (s: typeof state) => unknown) => selector(state),
}));
vi.mock('@/business/client/hooks/useBusinessModelListGuard', () => ({
  useBusinessModelListGuard: () => guard.current,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./ModelLabel', () => ({ default: () => null }));

const values = (kind: 'asr' | 'chat' | 'decision' | 'embedding' | 'vision') => {
  const { result } = renderHook(() => useModelOptions(kind));
  return (result.current.groups as { options: { value: string }[] }[]).flatMap((group) =>
    group.options.map((option) => option.value),
  );
};

const cliValues = (vision = false) =>
  HETEROGENEOUS_AGENT_CONFIGS.filter(
    (agent) => !vision || heteroAgentSupportsImageInput(agent.type),
  ).map((agent) => `local-cli:${agent.type}/local-cli-${agent.type}`);

describe('useModelOptions', () => {
  beforeEach(() => {
    guard.current = {};
    agents.current = [];
  });

  it('offers every enabled chat model without a hiding policy', () => {
    expect(values('chat')).toEqual(['lobehub/mini', 'lobehub/opus', 'openai/gpt', ...cliValues()]);
  });

  it('leaves out chat and vision models the business policy hides', () => {
    guard.current = {
      isModelHidden: (model, provider) => provider === 'lobehub' && model === 'opus',
    };

    expect(values('chat')).toEqual(['lobehub/mini', 'openai/gpt', ...cliValues()]);
    expect(values('vision')).toEqual(['lobehub/mini', ...cliValues(true)]);
  });
});

describe('local CLI model kinds', () => {
  it('does not offer CLI agents for embeddings or speech recognition', () => {
    expect(values('embedding')).toEqual([]);
    expect(values('asr')).toEqual([]);
  });

  it('offers CLI agents for emulated decisions without API providers', () => {
    expect(values('decision')).toEqual(cliValues());
  });
});

describe('existing agent driver choices', () => {
  it('offers references to configured agents alongside independent CLI choices', () => {
    agents.current = [
      { id: 'agent-1', heterogeneousType: 'codex', name: 'Work Codex' },
      { id: 'agent-2', heterogeneousType: 'cursor', name: 'Cursor' },
    ];
    expect(values('chat')).toContain('local-cli:agent:agent-1/local-cli-codex');
    expect(values('vision')).toContain('local-cli:agent:agent-1/local-cli-codex');
    expect(values('vision')).not.toContain('local-cli:agent:agent-2/local-cli-cursor');
    agents.current = [];
  });
});
