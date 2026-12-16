import { CLAUDE_CLI_ENABLED } from 'model-bank';

import { type AiProviderSDKType } from '@/types/aiProvider';

export const CUSTOM_PROVIDER_SDK_OPTIONS = [
  { label: 'OpenAI', value: 'openai' },
  { label: 'Azure OpenAI', value: 'azure' },
  { label: 'Anthropic', value: 'anthropic' },
  { label: 'Google', value: 'google' },
  { label: 'Cloudflare', value: 'cloudflare' },
  { label: 'Qwen', value: 'qwen' },
  { label: 'Volcengine', value: 'volcengine' },
  { label: 'Ollama', value: 'ollama' },
  { label: 'New API', value: 'router' },
  ...(CLAUDE_CLI_ENABLED
    ? [{ label: 'Claude Code CLI (device)', value: 'claude-cli' as const }]
    : []),
] satisfies { label: string; value: AiProviderSDKType }[];
