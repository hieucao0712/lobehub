import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createLocalCliDeviceExecutor } from './localCliDevice';

const { devices, dispatch, defaults } = vi.hoisted(() => ({
  devices: vi.fn(),
  dispatch: vi.fn(),
  defaults: vi.fn(),
}));
vi.mock('@/database/models/device', () => ({
  DeviceModel: class {
    findByDeviceId = async () => null;
    findWorkspaceDeviceById = async () => null;
  },
}));
vi.mock('./localCliConfig', () => ({
  resolveLocalCliConfig: async () => ({
    agencyConfig: {
      ...(await defaults())?.config?.agencyConfig,
      heterogeneousProvider: { type: 'codex' },
    },
  }),
}));
vi.mock('@/server/services/deviceGateway/scopedDevices', () => ({
  getScopedOnlineDevices: devices,
}));
vi.mock('@/server/services/deviceGateway/authorizedToolCall', () => ({
  executeAuthorizedDeviceToolCall: dispatch,
}));

const request = { images: [], model: 'local-cli-codex', prompt: 'Title this', systemPrompt: '' };
const own = (deviceId: string) => ({ deviceId, online: true, scope: 'personal' });
const execute = () => createLocalCliDeviceExecutor({} as any, 'user', 'local-cli:codex');

beforeEach(() => {
  vi.clearAllMocks();
  defaults.mockResolvedValue(undefined);
  devices.mockResolvedValue([own('device')]);
  dispatch.mockResolvedValue({ content: '{"text":"A title"}', success: true });
});

describe('local CLI device executor', () => {
  it('uses the sole own device and forwards the existing schema', async () => {
    const jsonSchema = { type: 'object' };
    expect(await execute()({ ...request, jsonSchema })).toEqual({ text: 'A title' });
    expect(dispatch).toHaveBeenCalledWith(
      {},
      { deviceId: 'device', userId: 'user', workspaceId: undefined },
      {
        apiName: 'runLocalCliServiceModel',
        arguments: JSON.stringify({
          ...request,
          jsonSchema,
          agentType: 'codex',
          driver: { type: 'codex' },
        }),
        identifier: 'lobe-local-cli-service-model',
      },
      240_000,
    );
  });

  it('honors the default agent bound device even with several online devices', async () => {
    defaults.mockResolvedValue({ config: { agencyConfig: { boundDeviceId: 'second' } } });
    devices.mockResolvedValue([own('first'), own('second')]);
    await execute()(request);
    expect(dispatch.mock.calls[0][1].deviceId).toBe('second');
  });

  it.each([[], [own('first'), own('second')]].map((rows) => [rows]))(
    'fails when no default device can be resolved',
    async (rows) => {
      devices.mockResolvedValue(rows);
      await expect(execute()(request)).rejects.toThrow('No online default device');
      expect(dispatch).not.toHaveBeenCalled();
    },
  );

  it('does not switch devices when the bound device is offline', async () => {
    defaults.mockResolvedValue({ config: { agencyConfig: { boundDeviceId: 'offline' } } });
    await expect(execute()(request)).rejects.toThrow('No online default device');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('reports device errors and malformed responses', async () => {
    dispatch.mockResolvedValueOnce({ error: 'CLI not found', success: false });
    await expect(execute()(request)).rejects.toThrow('CLI not found');
    dispatch.mockResolvedValueOnce({ content: '{}', success: true });
    await expect(execute()(request)).rejects.toThrow('Invalid local CLI response');
  });

  it('does not dispatch an already cancelled call', async () => {
    await expect(execute()(request, AbortSignal.abort())).rejects.toThrow('aborted');
    expect(dispatch).not.toHaveBeenCalled();
  });
});
