import { isLocalHeterogeneousType, type LocalHeterogeneousAgentType } from './config';

export const LOCAL_CLI_PROVIDER_PREFIX = 'local-cli:';

export const localCliProvider = (agentType: string) => `${LOCAL_CLI_PROVIDER_PREFIX}${agentType}`;

export const localCliAgentProvider = (agentId: string) =>
  `${LOCAL_CLI_PROVIDER_PREFIX}agent:${encodeURIComponent(agentId)}`;
export const localCliConfigProvider = (configId: string) =>
  `${LOCAL_CLI_PROVIDER_PREFIX}config:${encodeURIComponent(configId)}`;

export type LocalCliProviderRef =
  | { agentType: LocalHeterogeneousAgentType; kind: 'cli' }
  | { id: string; kind: 'agent' }
  | { id: string; kind: 'config' };

export const parseLocalCliProvider = (provider: string): LocalCliProviderRef | undefined => {
  if (!provider.startsWith(LOCAL_CLI_PROVIDER_PREFIX)) return;
  const agentType = provider.slice(LOCAL_CLI_PROVIDER_PREFIX.length);
  if (isLocalHeterogeneousType(agentType)) return { agentType, kind: 'cli' as const };
  const separator = agentType.indexOf(':');
  const kind = agentType.slice(0, separator);
  if (separator < 0 || (kind !== 'agent' && kind !== 'config')) return;
  try {
    const id = decodeURIComponent(agentType.slice(separator + 1));
    if (id) return { id, kind };
  } catch {
    return;
  }
};
