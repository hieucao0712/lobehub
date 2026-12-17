import type { DeviceListItem, ServiceModelDriverConfig } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { resolveServiceDriverCatalogTarget, selectServiceDriverModel } from './serviceDriverModels';

const device = (deviceId: string, online = true): DeviceListItem =>
  ({
    deviceId,
    online,
    defaultCwd: '/device-default',
    channels: [],
    scope: 'personal',
  }) as DeviceListItem;
const config: ServiceModelDriverConfig = {
  agencyConfig: { heterogeneousProvider: { type: 'codex' } },
};

describe('service driver catalog target', () => {
  it('discovers on the same sole online default device as service model execution', () => {
    expect(
      resolveServiceDriverCatalogTarget(config, [device('host'), device('offline', false)]),
    ).toEqual({
      cwd: '/device-default',
      deviceId: 'host',
      targetReady: true,
    });
  });

  it('does not guess when multiple devices are online', () => {
    expect(
      resolveServiceDriverCatalogTarget(config, [device('one'), device('two')]).targetReady,
    ).toBe(false);
  });

  it('counts a device shared in multiple scopes only once', () => {
    expect(
      resolveServiceDriverCatalogTarget(config, [device('host'), device('host')]).deviceId,
    ).toBe('host');
  });

  it('does not discover against stale presence or an offline pinned device', () => {
    expect(
      resolveServiceDriverCatalogTarget(config, [{ ...device('host'), onlineUnknown: true }])
        .targetReady,
    ).toBe(false);
    const pinned = {
      agencyConfig: {
        ...config.agencyConfig,
        executionTarget: 'device' as const,
        boundDeviceId: 'offline',
      },
    };
    expect(
      resolveServiceDriverCatalogTarget(pinned, [device('other'), device('offline', false)])
        .targetReady,
    ).toBe(false);
  });

  it('honors explicit targets and the directory used by the native invocation', () => {
    const pinned: ServiceModelDriverConfig = {
      agencyConfig: {
        ...config.agencyConfig,
        executionTarget: 'device',
        boundDeviceId: 'two',
        workingDirByDevice: { two: '/agent-directory' },
      },
    };
    expect(resolveServiceDriverCatalogTarget(pinned, [device('one'), device('two')])).toEqual({
      cwd: '/agent-directory',
      deviceId: 'two',
      targetReady: true,
    });
    expect(
      resolveServiceDriverCatalogTarget({ ...pinned, workingDirectory: ' /override ' }, [
        device('two'),
      ]).cwd,
    ).toBe('/override');
  });

  it('does not override sandbox or account-pool routing with this machine', () => {
    expect(
      resolveServiceDriverCatalogTarget(
        { agencyConfig: { ...config.agencyConfig, executionTarget: 'sandbox' } },
        [device('host')],
      ).targetReady,
    ).toBe(false);
    expect(
      resolveServiceDriverCatalogTarget(
        { agencyConfig: { ...config.agencyConfig, accountPoolId: 'pool' } },
        [device('host')],
      ).targetReady,
    ).toBe(false);
  });
});

describe('service driver model selection', () => {
  it('uses the chosen model and removes competing native model arguments', () => {
    expect(
      selectServiceDriverModel(
        { type: 'codex', args: ['--model', 'old', '-c', 'model="old"', '--quiet'] },
        'new',
      ),
    ).toEqual({ model: 'new', args: ['--quiet'] });
  });

  it('restores the actual CLI default instead of passing the default sentinel as a model', () => {
    expect(
      selectServiceDriverModel(
        { type: 'claude-code', model: 'sonnet', args: ['--model=opus', '--verbose'] },
        'default',
      ),
    ).toEqual({ model: undefined, args: ['--verbose'] });
  });
});
