import { DEFAULT_SYSTEM_AGENT_CONFIG } from '@lobechat/const';
import type { SystemAgentItem, UserSystemAgentConfigKey } from '@lobechat/types';
import { isDisabledClaudeCliRef } from 'model-bank/aiProvider';

import { appEnv } from '@/envs/app';
import { parseSystemAgent } from '@/server/globalConfig/parseSystemAgent';

interface ResolveSystemAgentModelConfigParams {
  override?: Partial<Pick<SystemAgentItem, 'model' | 'provider'>>;
  taskConfig?: Partial<SystemAgentItem>;
  taskKey: UserSystemAgentConfigKey;
}

export const resolveSystemAgentModelConfig = async ({
  override,
  taskConfig,
  taskKey,
}: ResolveSystemAgentModelConfigParams): Promise<{ model: string; provider: string }> => {
  const usableOverride = isDisabledClaudeCliRef(override) ? undefined : override;
  const usableTaskConfig = isDisabledClaudeCliRef(taskConfig) ? undefined : taskConfig;
  const rawEnvDefault = parseSystemAgent(appEnv.SYSTEM_AGENT)[taskKey];
  const envDefault = isDisabledClaudeCliRef(rawEnvDefault) ? undefined : rawEnvDefault;
  const defaults = DEFAULT_SYSTEM_AGENT_CONFIG[taskKey];

  const model =
    usableOverride?.model || usableTaskConfig?.model || envDefault?.model || defaults.model;
  const provider =
    usableOverride?.provider ||
    usableTaskConfig?.provider ||
    envDefault?.provider ||
    defaults.provider;

  return { model, provider };
};
