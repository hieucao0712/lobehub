import { randomUUID } from 'node:crypto';

import type { HeterogeneousProviderConfig } from '@lobechat/types';
import { z } from 'zod';

import { createCodexAgentHandle } from './adapters/codex/appServer';
import { resolveCodexOutputSchema } from './adapters/codex/outputSchema';
import { createPiRpcAgentHandle, preparePiRpcInput } from './adapters/pi/rpc';
import { getHeterogeneousAgentConfigOrThrow } from './config';
import { heteroAgentSupportsImageInput } from './imageInput';
import type { AgentContentBlock } from './protocol/types';
import { buildExtraArgs } from './runtimeArguments';
import { resolveHeteroSpawnCommand } from './spawn/resolveCliCommand';
import { spawnAgent, type SpawnAgentHandle } from './spawn/spawnAgent';
import { assertSpawnableWorkingDirectory, resolveHeteroSpawnCwd } from './spawn/workingDirectory';

export interface LocalCliServiceRequest {
  agentType: string;
  cwd?: string;
  driver?: HeterogeneousProviderConfig;
  images: { source: { data: string; media_type: string; type: 'base64' }; type: 'image' }[];
  jsonSchema?: Record<string, unknown>;
  model: string;
  prompt: string;
  systemPrompt: string;
}

const requestSchema = z.object({
  agentType: z.string(),
  cwd: z.string().optional(),
  driver: z
    .custom<HeterogeneousProviderConfig>((value) => !!value && typeof value === 'object')
    .optional(),
  images: z.array(
    z.object({
      source: z.object({ data: z.string(), media_type: z.string(), type: z.literal('base64') }),
      type: z.literal('image'),
    }),
  ),
  jsonSchema: z.record(z.string(), z.unknown()).optional(),
  model: z.string(),
  prompt: z.string(),
  systemPrompt: z.string(),
});

export const runLocalCliServiceModel = async (input: LocalCliServiceRequest) => {
  const request = requestSchema.parse(input);
  const config = getHeterogeneousAgentConfigOrThrow(request.agentType);
  if (request.images.length > 0 && !heteroAgentSupportsImageInput(config.type))
    throw new Error('The selected CLI driver does not support image input');
  const cwd = request.cwd || resolveHeteroSpawnCwd('') || process.cwd();
  assertSpawnableWorkingDirectory(cwd);
  const driver = request.driver;
  if (driver && driver.type !== request.agentType)
    throw new Error('Local CLI driver type mismatch');
  if (driver?.authMode === 'api')
    throw new Error('API-bound drivers require the agent API execution path');
  let handle: SpawnAgentHandle | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const abort = new AbortController();
  let cancelStartup: ((signal: NodeJS.Signals) => Promise<void>) | undefined;
  const onStartupControl = (control: { cancel: (signal: NodeJS.Signals) => Promise<void> }) => {
    cancelStartup = control.cancel;
    if (timedOut) void control.cancel('SIGKILL');
  };
  try {
    const resolved = await resolveHeteroSpawnCommand(
      config.type,
      driver?.command || config.defaultCommand,
    );
    const command = resolved.command;
    const env = {
      ...process.env,
      ...driver?.env,
      ...(resolved.pathEnv ? { PATH: resolved.pathEnv } : {}),
    };
    const instruction = [
      driver?.systemContext,
      request.systemPrompt,
      'Answer the supplied task only. Do not use tools or access files, the shell, or the network.',
      ...(request.jsonSchema
        ? [
            `Return only a JSON value matching this schema, without markdown fences: ${JSON.stringify(request.jsonSchema)}`,
          ]
        : []),
    ]
      .filter(Boolean)
      .join('\n\n');
    const prompt: AgentContentBlock[] = [
      { text: `${instruction}\n\n${request.prompt}`, type: 'text' },
      ...request.images.map(({ source }) => ({
        source: { data: source.data, mediaType: source.media_type, type: 'base64' as const },
        type: 'image' as const,
      })),
    ];
    const operationId = randomUUID();
    timeout = setTimeout(() => {
      timedOut = true;
      abort.abort();
      void cancelStartup?.('SIGKILL');
      handle?.kill('SIGKILL');
    }, 210_000);
    const extraArgs =
      buildExtraArgs({
        type: config.type,
        agentArg: driver?.args,
        model: driver?.model,
        effort: driver?.effort,
        mode: driver?.mode,
        speed: driver?.speed,
      }) || [];
    if (request.agentType === 'codex') {
      handle = await createCodexAgentHandle({
        args: [...extraArgs, '--sandbox', 'read-only', '--ask-for-approval', 'never'],
        clientVersion: 'service-model',
        commandPath: command,
        cwd,
        env,
        operationId,
        outputSchema: resolveCodexOutputSchema(request.jsonSchema),
        prompt,
        onStartupControl,
      });
    } else if (request.agentType === 'pi') {
      handle = await createPiRpcAgentHandle({
        ...(await preparePiRpcInput(prompt, { args: extraArgs, lobeHubContext: false })),
        commandPath: command,
        cwd,
        env,
        operationId,
        onStartupControl,
      });
    } else {
      handle = await spawnAgent({
        agentType: request.agentType,
        command,
        cwd,
        denyToolPermissions: true,
        extraArgs: request.agentType === 'claude-code' ? [...extraArgs, '--tools', ''] : extraArgs,
        env: { ...driver?.env, ...(resolved.pathEnv ? { PATH: resolved.pathEnv } : {}) },
        commandVersion: resolved.version,
        operationId,
        permissionMode: 'default',
        signal: abort.signal,
        prompt,
      });
    }
    if (timedOut) handle.kill('SIGKILL');
    let text = '';
    let failure: string | undefined;
    for await (const event of handle.events) {
      const data = event.data as {
        chunkType?: string;
        content?: string;
        message?: string;
        error?: unknown;
      };
      if (event.type === 'stream_chunk' && data.chunkType === 'text' && data.content)
        text += data.content;
      if (event.type === 'error') failure = data.message || JSON.stringify(data.error || data);
    }
    const exit = await handle.exit;
    if (timedOut) throw new Error('Local CLI service model timed out');
    if (failure || exit.code !== 0)
      throw new Error(failure || `Local CLI exited with code ${exit.code}`);
    if (!text.trim()) throw new Error('Local CLI returned an empty response');
    return { text };
  } finally {
    if (timeout) clearTimeout(timeout);
    handle?.kill();
  }
};

export const runLocalCliServiceModelTool = async (args: unknown) => {
  const result = await runLocalCliServiceModel(args as LocalCliServiceRequest);
  return { content: JSON.stringify(result), state: result, success: true };
};
