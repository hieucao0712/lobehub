import { parseLocalCliProvider } from '@lobechat/heterogeneous-agents/serviceModel';
import type { LocalCliExecutor, LocalCliResult } from '@lobechat/model-runtime';
import { getWorkingDirEffectivePath } from '@lobechat/types';

import { DeviceModel } from '@/database/models/device';
import type { LobeChatDatabase } from '@/database/type';
import { resolveExecutionPlan } from '@/helpers/executionTarget';
import { resolveSoleOnlineUnboundDevice } from '@/server/services/aiAgent/pipeline/heteroDispatch/unboundDevice';
import { resolveDeviceWorkingDirectoryConfig } from '@/server/services/aiAgent/resolveDeviceWorkingDirectory';
import { executeAuthorizedDeviceToolCall } from '@/server/services/deviceGateway/authorizedToolCall';
import { getScopedOnlineDevices } from '@/server/services/deviceGateway/scopedDevices';

import { resolveLocalCliConfig } from './localCliConfig';

export const createLocalCliDeviceExecutor =
  (
    db: LobeChatDatabase,
    userId: string,
    provider: string,
    workspaceId?: string,
  ): LocalCliExecutor =>
  async (request, signal) => {
    const target = parseLocalCliProvider(provider);
    if (!target) throw new Error('Invalid local CLI service model provider');
    if (signal?.aborted) throw new Error('Local CLI call aborted');
    const [devices, config] = await Promise.all([
      getScopedOnlineDevices(db, userId, workspaceId),
      resolveLocalCliConfig(db, userId, provider, workspaceId),
    ]);
    const fallback = await resolveSoleOnlineUnboundDevice(
      { db, userId, workspaceId },
      {
        agencyConfig: config.agencyConfig,
        canUseDevice: true,
      },
    );
    const plan = resolveExecutionPlan({
      agencyConfig: fallback
        ? { ...config.agencyConfig, boundDeviceId: fallback, executionTarget: 'local' }
        : config.agencyConfig,
      clientExecutionAvailable: true,
      isHetero: true,
      onlineDeviceIds: devices.filter((device) => device.online).map((device) => device.deviceId),
      sandboxExecutionAvailable: false,
    });
    if (plan.kind !== 'device')
      throw new Error('No online default device is available for the local CLI service model');
    const deviceId = plan.deviceId;
    const device = devices.find((device) => device.deviceId === deviceId);
    if (!device?.online) throw new Error('The local CLI driver device is offline');
    const deviceModel = new DeviceModel(db, userId, workspaceId);
    const row =
      (await deviceModel.findByDeviceId(deviceId)) ||
      (await deviceModel.findWorkspaceDeviceById(deviceId));
    const directory = resolveDeviceWorkingDirectoryConfig({
      deviceId,
      deviceDefaultCwd: row?.defaultCwd,
      devicePlatform: device.platform,
      workingDirByDevice: config.agencyConfig.workingDirByDevice,
    });
    if (signal?.aborted) throw new Error('Local CLI call aborted');
    const result = await executeAuthorizedDeviceToolCall(
      db,
      { deviceId, userId, workspaceId },
      {
        apiName: 'runLocalCliServiceModel',
        arguments: JSON.stringify({
          ...request,
          agentType: config.agencyConfig.heterogeneousProvider!.type,
          driver: config.agencyConfig.heterogeneousProvider,
          cwd:
            config.workingDirectory ||
            (directory ? getWorkingDirEffectivePath(directory) : undefined),
        }),
        identifier: 'lobe-local-cli-service-model',
      },
      240_000,
    );
    if (signal?.aborted) throw new Error('Local CLI call aborted');
    if (!result.success)
      throw new Error(result.error || result.content || 'Local CLI device call failed');
    const output = JSON.parse(result.content) as LocalCliResult;
    if (typeof output.text !== 'string') throw new Error('Invalid local CLI response');
    return output;
  };
