import { isLocalHeterogeneousType } from '@lobechat/heterogeneous-agents';
import { parseLocalCliProvider } from '@lobechat/heterogeneous-agents/serviceModel';
import type { ServiceModelDriverConfig, UserDefaultAgent, UserSettings } from '@lobechat/types';

import { UserModel } from '@/database/models/user';
import type { LobeChatDatabase } from '@/database/type';
import { AgentService } from '@/server/services/agent';

export const resolveLocalCliConfig = async (
  db: LobeChatDatabase,
  userId: string,
  provider: string,
  workspaceId?: string,
): Promise<ServiceModelDriverConfig> => {
  const target = parseLocalCliProvider(provider);
  if (!target) throw new Error('Invalid local CLI service model provider');
  if (target.kind === 'agent') {
    const agent = await new AgentService(db, userId, workspaceId).getAgentConfig(target.id);
    const cli = agent?.agencyConfig?.heterogeneousProvider;
    if (!agent || !cli || !isLocalHeterogeneousType(cli.type))
      throw new Error('The selected agent is unavailable or no longer uses a local CLI driver');
    return { agencyConfig: agent.agencyConfig! };
  }
  const user = new UserModel(db, userId);
  if (target.kind === 'config') {
    const settings = await user.getUserSettings();
    const stored = settings?.systemAgent as Partial<UserSettings['systemAgent']> | undefined;
    const driver = stored?.drivers?.[target.id];
    if (
      !driver?.agencyConfig?.heterogeneousProvider ||
      !isLocalHeterogeneousType(driver.agencyConfig.heterogeneousProvider.type)
    )
      throw new Error('The service model driver configuration is missing or invalid');
    return driver;
  }
  const defaults = (await user.getUserSettingsDefaultAgentConfig()) as
    Partial<UserDefaultAgent> | undefined;
  return {
    agencyConfig: {
      ...defaults?.config?.agencyConfig,
      heterogeneousProvider: { type: target.agentType },
    },
  };
};
