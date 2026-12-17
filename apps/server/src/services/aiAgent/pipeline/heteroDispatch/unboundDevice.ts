import pMap from 'p-map';

import { getScopedOnlineDevices } from '@/server/services/deviceGateway/scopedDevices';

import type { ExecRunContext } from '../../types';
import type { HeteroDispatchDeps } from './types';

/**
 * Legacy desktop-connected agents created before `ConnectAgent` persisted
 * `boundDeviceId` / `executionTarget` store only `{ heterogeneousProvider }`.
 * On server-dispatched runs (Channels, group conversations, web) with no
 * explicit target or device pin, route to the caller's sole online device
 * rather than falling back to cloud sandbox or failing with "No bound device".
 * Never guesses across multiple online devices, never overrides explicit
 * `sandbox`/`none`/`device`/`local`/`auto` or account pool routing, and never
 * applies to share visitors.
 */
export const resolveSoleOnlineUnboundDevice = async (
  deps: Pick<HeteroDispatchDeps, 'db' | 'userId' | 'workspaceId'>,
  params: {
    agencyConfig?: ExecRunContext['agentConfig']['agencyConfig'];
    canUseDevice: boolean;
    localDeviceId?: string;
    requestedDeviceId?: string;
    shareGate?: ExecRunContext['shareGate'];
  },
): Promise<string | undefined> => {
  if (
    params.shareGate ||
    !params.canUseDevice ||
    params.requestedDeviceId ||
    params.localDeviceId ||
    params.agencyConfig?.executionTarget !== undefined ||
    params.agencyConfig?.boundDeviceId ||
    params.agencyConfig?.accountPoolId ||
    params.agencyConfig?.executionTargetSelectionPolicy === 'fixed'
  ) {
    return undefined;
  }

  const scopes = deps.workspaceId ? [deps.workspaceId, undefined] : [undefined];
  const pools = await pMap(
    scopes,
    (scope) => getScopedOnlineDevices(deps.db, deps.userId, scope).catch(() => []),
    { concurrency: 2 },
  );
  const onlineIds = new Set<string>();
  for (const devices of pools) {
    for (const device of devices) {
      if (device.online) onlineIds.add(device.deviceId);
    }
  }
  return onlineIds.size === 1 ? [...onlineIds][0] : undefined;
};
