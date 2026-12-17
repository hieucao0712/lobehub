import type {
  DeviceListItem,
  HeterogeneousProviderConfig,
  ServiceModelDriverConfig,
} from '@lobechat/types';
import {
  applyHeteroSelection,
  getWorkingDirEffectivePath,
  HETEROGENEOUS_AGENT_DEFAULT_SELECTION,
} from '@lobechat/types';

import { resolveExecutionPlan } from '@/helpers/executionTarget';

/** Mirror the server's default-device rule instead of discovering on an unrelated Desktop. */
export const resolveServiceDriverCatalogTarget = (
  config: ServiceModelDriverConfig,
  devices: DeviceListItem[],
) => {
  const agencyConfig = config.agencyConfig;
  const online = devices.filter((device) => device.online && !device.onlineUnknown);
  const unbound =
    agencyConfig.executionTarget === undefined &&
    !agencyConfig.boundDeviceId &&
    !agencyConfig.accountPoolId &&
    agencyConfig.executionTargetSelectionPolicy !== 'fixed';
  const onlineIds = [...new Set(online.map((device) => device.deviceId))];
  const soleId = unbound && onlineIds.length === 1 ? onlineIds[0] : undefined;
  const plan = resolveExecutionPlan({
    agencyConfig: soleId
      ? { ...agencyConfig, boundDeviceId: soleId, executionTarget: 'local' }
      : agencyConfig,
    clientExecutionAvailable: true,
    isHetero: true,
    onlineDeviceIds: onlineIds,
    sandboxExecutionAvailable: false,
  });
  const device =
    plan.kind === 'device' ? online.find((item) => item.deviceId === plan.deviceId) : undefined;
  const directory = device && agencyConfig.workingDirByDevice?.[device.deviceId];
  return {
    cwd:
      config.workingDirectory?.trim() ||
      (directory
        ? getWorkingDirEffectivePath(
            typeof directory === 'string' ? { path: directory } : directory,
          )
        : device?.defaultCwd || undefined),
    deviceId: device?.deviceId,
    targetReady: !!device,
  };
};

export const selectServiceDriverModel = (provider: HeterogeneousProviderConfig, model: string) => ({
  ...applyHeteroSelection(provider, { model }),
  // The one-shot runner accepts an absent model, not the selector's sentinel.
  model: model === HETEROGENEOUS_AGENT_DEFAULT_SELECTION ? undefined : model,
});
