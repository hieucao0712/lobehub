import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveLocalCliConfig } from './localCliConfig';

const { agent, settings, defaults, constructor } = vi.hoisted(() => ({
  agent: vi.fn(),
  settings: vi.fn(),
  defaults: vi.fn(),
  constructor: vi.fn(),
}));
vi.mock('@/server/services/agent', () => ({
  AgentService: class {
    constructor(...args: unknown[]) {
      constructor(...args);
    }
    getAgentConfig = agent;
  },
}));
vi.mock('@/database/models/user', () => ({
  UserModel: class {
    getUserSettings = settings;
    getUserSettingsDefaultAgentConfig = defaults;
  },
}));

const config = {
  agencyConfig: {
    boundDeviceId: 'device',
    workingDirByDevice: { device: '/work' },
    heterogeneousProvider: {
      type: 'codex',
      command: '/custom/codex',
      env: { LOGIN: 'work' },
      model: 'gpt-model',
    },
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  defaults.mockResolvedValue(undefined);
  settings.mockResolvedValue({ systemAgent: { drivers: { private: config } } });
  agent.mockResolvedValue(config);
});

describe('shared service model drivers', () => {
  it('loads the selected agent through the scope-aware agent service on each call', async () => {
    expect(
      await resolveLocalCliConfig({} as any, 'user', 'local-cli:agent:agent-1', 'workspace'),
    ).toEqual(config);
    expect(constructor).toHaveBeenCalledWith({}, 'user', 'workspace');
    expect(agent).toHaveBeenCalledWith('agent-1');
    agent.mockResolvedValue({ agencyConfig: { heterogeneousProvider: { type: 'claude-code' } } });
    expect(
      (await resolveLocalCliConfig({} as any, 'user', 'local-cli:agent:agent-1')).agencyConfig
        .heterogeneousProvider?.type,
    ).toBe('claude-code');
  });

  it.each([
    null,
    { agencyConfig: {} },
    { agencyConfig: { heterogeneousProvider: { type: 'openclaw' } } },
  ])('rejects deleted, inaccessible, or changed non-CLI agents', async (value) => {
    agent.mockResolvedValue(value);
    await expect(
      resolveLocalCliConfig({} as any, 'user', 'local-cli:agent:agent-1'),
    ).rejects.toThrow('unavailable');
  });

  it('loads the independent driver without changing or reading the agent', async () => {
    expect(await resolveLocalCliConfig({} as any, 'user', 'local-cli:config:private')).toEqual(
      config,
    );
    expect(agent).not.toHaveBeenCalled();
  });

  it('does not fall back to a different driver when a saved configuration is missing', async () => {
    await expect(
      resolveLocalCliConfig({} as any, 'user', 'local-cli:config:missing'),
    ).rejects.toThrow('missing or invalid');
    expect(defaults).not.toHaveBeenCalled();
  });
});
