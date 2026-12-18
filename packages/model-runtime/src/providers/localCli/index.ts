import type OpenAI from 'openai';
import { z } from 'zod';

import type { LobeRuntimeAI } from '../../core/BaseAI';
import { transformResponseToStream } from '../../core/openaiCompatible';
import { OpenAIStream } from '../../core/protocols/openaiChatCompletions/stream';
import type {
  ChatMethodOptions,
  ChatStreamPayload,
  GenerateObjectOptions,
  GenerateObjectPayload,
} from '../../types';
import { AgentRuntimeErrorType } from '../../types/error';
import { AgentRuntimeError } from '../../utils/createError';
import { StreamingResponse } from '../../utils/response';

export const LOCAL_CLI_PROVIDER = 'local-cli';

export interface LocalCliImageBlock {
  source: { data: string; media_type: string; type: 'base64' };
  type: 'image';
}

export interface LocalCliRequest {
  images: LocalCliImageBlock[];
  jsonSchema?: Record<string, unknown>;
  model: string;
  prompt: string;
  systemPrompt: string;
}

export interface LocalCliUsage {
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
}

export interface LocalCliResult {
  structuredOutput?: unknown;
  text: string;
  usage?: LocalCliUsage;
}

export type LocalCliExecutor = (
  request: LocalCliRequest,
  signal?: AbortSignal,
) => Promise<LocalCliResult>;

export interface LobeLocalCliAIParams {
  executor: LocalCliExecutor;
  id?: string;
}

interface ToolLike {
  function?: { description?: string; name: string; parameters?: Record<string, unknown> };
  type?: string;
}

interface ParsedToolCall {
  arguments: string;
  name: string;
}

const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const ENVELOPE_SCHEMA = {
  additionalProperties: false,
  properties: {
    content: { type: 'string' },
    kind: { enum: ['message', 'tool_calls'], type: 'string' },
    tool_calls: {
      items: {
        additionalProperties: false,
        properties: { arguments_json: { type: 'string' }, name: { type: 'string' } },
        required: ['name', 'arguments_json'],
        type: 'object',
      },
      type: 'array',
    },
  },
  required: ['kind', 'content', 'tool_calls'],
  type: 'object',
};

const sniffMediaType = (bytes: Uint8Array): string | undefined => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
};

const loadImage = async (url: string): Promise<LocalCliImageBlock> => {
  let bytes: Uint8Array;
  let mediaType: string | undefined;
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',');
    const header = url.slice(5, comma);
    const payload = url.slice(comma + 1);
    mediaType = header.split(';')[0];
    bytes = header.includes(';base64')
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8');
  } else if (/^https?:\/\//.test(url)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    bytes = new Uint8Array(await res.arrayBuffer());
    mediaType = res.headers.get('content-type')?.split(';')[0]?.trim();
  } else {
    throw new Error('unsupported image url');
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('image too large');
  if (!mediaType || !IMAGE_MEDIA_TYPES.has(mediaType)) mediaType = sniffMediaType(bytes);
  if (!mediaType) throw new Error('unsupported image type');
  return {
    source: { data: Buffer.from(bytes).toString('base64'), media_type: mediaType, type: 'base64' },
    type: 'image',
  };
};

const imageUrlOf = (part: any): string | undefined => {
  const value = part?.image_url ?? part?.url;
  if (typeof value === 'string') return value;
  if (value && typeof value.url === 'string') return value.url;
};

const partsToText = async (content: unknown, images: LocalCliImageBlock[]) => {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return String(content);
  const out: string[] = [];
  for (const part of content) {
    if (typeof part === 'string') {
      out.push(part);
      continue;
    }
    if (part?.type === 'text') {
      out.push(part.text ?? '');
      continue;
    }
    if (part?.type === 'image_url' || part?.type === 'image' || part?.type === 'input_image') {
      const index = images.length + 1;
      try {
        const url = imageUrlOf(part);
        if (!url) throw new Error('missing url');
        images.push(await loadImage(url));
        out.push(`[image ${index} attached]`);
      } catch (error) {
        throw new Error(
          `Local CLI image ${index} could not be loaded: ${(error as Error).message}`,
          { cause: error },
        );
      }
    }
  }
  return out.join('\n');
};

export const renderLocalCliMessages = async (messages: any[]) => {
  const system: string[] = [];
  const turns: string[] = [];
  const images: LocalCliImageBlock[] = [];
  for (const message of messages ?? []) {
    const text = await partsToText(message?.content, images);
    switch (message?.role) {
      case 'system':
      case 'developer': {
        system.push(text);
        break;
      }
      case 'assistant': {
        let block = text;
        for (const call of message.tool_calls ?? []) {
          block += `\n[tool_call id=${call.id} name=${call.function?.name}] ${call.function?.arguments ?? ''}`;
        }
        turns.push(`<assistant>\n${block.trim()}\n</assistant>`);
        break;
      }
      case 'tool': {
        turns.push(`<tool_result id=${message.tool_call_id}>\n${text}\n</tool_result>`);
        break;
      }
      default: {
        turns.push(`<user>\n${text}\n</user>`);
      }
    }
  }
  return { images, prompt: turns.join('\n\n'), system: system.join('\n\n') };
};

const describeTools = (tools: ToolLike[], required: boolean) => {
  const lines = ['You can call tools. Available tools (JSON Schema parameters):'];
  for (const tool of tools) {
    const fn = tool.function ?? (tool as any);
    lines.push(
      JSON.stringify({
        description: fn.description ?? '',
        name: fn.name,
        parameters: fn.parameters ?? {},
      }),
    );
  }
  lines.push(
    "Reply with kind='tool_calls' and a list of calls (arguments_json is a JSON object string matching the tool parameters) when a tool is needed, otherwise kind='message' with the reply in content.",
  );
  if (required) lines.push('You must call at least one tool.');
  return lines.join('\n');
};

const normalizeArguments = (raw: unknown) => {
  if (typeof raw !== 'string') return JSON.stringify(raw ?? {});
  try {
    return JSON.stringify(JSON.parse(raw));
  } catch {
    return raw;
  }
};

const toolName = (tool: ToolLike) => tool.function?.name ?? (tool as any).name;

const parseStructured = (result: LocalCliResult, schema?: Record<string, unknown>) => {
  try {
    const value =
      result.structuredOutput ??
      JSON.parse(result.text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, '$1'));
    return schema ? z.fromJSONSchema(schema).parse(value) : value;
  } catch (error) {
    throw AgentRuntimeError.chat({
      error: {
        message: `Local CLI returned invalid structured output: ${(error as Error).message}`,
      },
      errorType: AgentRuntimeErrorType.ProviderBizError,
      provider: LOCAL_CLI_PROVIDER,
    });
  }
};

const toUsage = (usage?: LocalCliUsage) => {
  const prompt =
    (usage?.input_tokens ?? 0) +
    (usage?.cache_read_input_tokens ?? 0) +
    (usage?.cache_creation_input_tokens ?? 0);
  const completion = usage?.output_tokens ?? 0;
  return {
    completion_tokens: completion,
    prompt_tokens: prompt,
    total_tokens: prompt + completion,
  };
};

export class LobeLocalCliAI implements LobeRuntimeAI {
  private executor: LocalCliExecutor;
  private id: string;

  constructor({ executor, id = LOCAL_CLI_PROVIDER }: LobeLocalCliAIParams) {
    this.executor = executor;
    this.id = id;
  }

  private async run(request: LocalCliRequest, signal?: AbortSignal) {
    try {
      return await this.executor(request, signal);
    } catch (error) {
      if ((error as any)?.errorType) throw error;
      throw AgentRuntimeError.chat({
        error: { message: (error as Error)?.message ?? String(error) },
        errorType: AgentRuntimeErrorType.ProviderBizError,
        provider: this.id,
      });
    }
  }

  private async callTools(
    base: Omit<LocalCliRequest, 'jsonSchema'>,
    tools: ToolLike[],
    choice: unknown,
    signal?: AbortSignal,
  ): Promise<{ calls: ParsedToolCall[]; content: string; usage?: LocalCliUsage }> {
    const forced =
      choice && typeof choice === 'object' ? (choice as any).function?.name : undefined;
    if (forced || (choice === 'required' && tools.length === 1)) {
      const target = tools.find((tool) => toolName(tool) === (forced ?? toolName(tools[0])));
      if (!target) throw new Error(`Unknown requested tool: ${forced}`);
      const name = toolName(target);
      const result = await this.run(
        {
          ...base,
          jsonSchema: (target?.function?.parameters as Record<string, unknown>) ?? {
            type: 'object',
          },
          prompt: `${base.prompt}\n\nRespond by producing the arguments for the function '${name}'.`,
        },
        signal,
      );
      return {
        calls: [
          { arguments: JSON.stringify(parseStructured(result, target.function?.parameters)), name },
        ],
        content: '',
        usage: result.usage,
      };
    }
    const result = await this.run(
      {
        ...base,
        jsonSchema: ENVELOPE_SCHEMA,
        systemPrompt: [base.systemPrompt, describeTools(tools, choice === 'required')]
          .filter(Boolean)
          .join('\n\n'),
      },
      signal,
    );
    const validated = z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('message'), content: z.string().trim().min(1) }),
        z.object({
          kind: z.literal('tool_calls'),
          tool_calls: z
            .array(z.object({ name: z.string().min(1), arguments_json: z.string() }))
            .min(1),
          content: z.string().optional(),
        }),
      ])
      .safeParse(parseStructured(result));
    if (!validated.success)
      throw AgentRuntimeError.chat({
        error: {
          message: `Local CLI returned an invalid tool response: ${validated.error.message}`,
        },
        errorType: AgentRuntimeErrorType.ProviderBizError,
        provider: this.id,
      });
    const envelope = validated.data;
    const calls: ParsedToolCall[] =
      envelope.kind === 'tool_calls'
        ? envelope.tool_calls.map((call) => ({
            arguments: normalizeArguments(call.arguments_json),
            name: call.name,
          }))
        : [];
    for (const call of calls) {
      if (!tools.some((tool) => toolName(tool) === call.name))
        throw new Error(`Local CLI returned an unknown tool: ${call.name}`);
      const tool = tools.find((tool) => toolName(tool) === call.name)!;
      parseStructured({ text: call.arguments }, tool.function?.parameters);
    }
    if (choice === 'required' && calls.length === 0)
      throw new Error('Local CLI returned no required tool calls');
    return { calls, content: envelope.content ?? '', usage: result.usage };
  }

  async chat(payload: ChatStreamPayload, options?: ChatMethodOptions) {
    const model = payload.model;
    const { images, prompt, system } = await renderLocalCliMessages(payload.messages as any[]);
    const base = { images, model, prompt, systemPrompt: system };
    const tools = ((payload as any).tools ?? []) as ToolLike[];
    const choice = (payload as any).tool_choice;
    const responseFormat = (payload as any).response_format;

    let content = '';
    let calls: ParsedToolCall[] = [];
    let usage: LocalCliUsage | undefined;

    if (tools.length > 0 && choice !== 'none') {
      const out = await this.callTools(base, tools, choice, options?.signal);
      calls = out.calls;
      content = out.content;
      usage = out.usage;
    } else if (responseFormat?.type === 'json_schema') {
      const result = await this.run(
        {
          ...base,
          jsonSchema: responseFormat.json_schema?.schema ?? { type: 'object' },
        },
        options?.signal,
      );
      content = JSON.stringify(parseStructured(result, responseFormat.json_schema?.schema));
      usage = result.usage;
    } else {
      const result = await this.run(base, options?.signal);
      content = result.text;
      usage = result.usage;
    }

    const completion = {
      choices: [
        {
          finish_reason: calls.length > 0 ? 'tool_calls' : 'stop',
          index: 0,
          logprobs: null,
          message: {
            content: content || null,
            refusal: null,
            role: 'assistant',
            ...(calls.length > 0
              ? {
                  tool_calls: calls.map((call, index) => ({
                    function: { arguments: call.arguments, name: call.name },
                    id: `call_${Date.now().toString(36)}_${index}`,
                    type: 'function',
                  })),
                }
              : {}),
          },
        },
      ],
      created: Math.floor(Date.now() / 1000),
      id: `chatcmpl-local-cli-${Date.now().toString(36)}`,
      model: payload.model,
      object: 'chat.completion',
      usage: toUsage(usage),
    } as unknown as OpenAI.ChatCompletion;

    const stream = transformResponseToStream(completion);
    return StreamingResponse(
      OpenAIStream(stream, { callbacks: options?.callback, enableStreaming: false }),
      { headers: options?.headers },
    );
  }

  async generateObject(payload: GenerateObjectPayload, options?: GenerateObjectOptions) {
    const model = payload.model;
    const { images, prompt, system } = await renderLocalCliMessages(payload.messages as any[]);
    const base = { images, model, prompt, systemPrompt: system };

    if (payload.schema) {
      const result = await this.run(
        { ...base, jsonSchema: payload.schema.schema as Record<string, unknown> },
        options?.signal,
      );
      return parseStructured(result, payload.schema.schema);
    }

    if (payload.tools?.length) {
      const out = await this.callTools(
        base,
        payload.tools as ToolLike[],
        'required',
        options?.signal,
      );
      if (out.calls.length === 0) {
        throw AgentRuntimeError.chat({
          error: { message: 'Local CLI returned no tool calls' },
          errorType: AgentRuntimeErrorType.ProviderBizError,
          provider: this.id,
        });
      }
      return out.calls.map((call) => ({ arguments: JSON.parse(call.arguments), name: call.name }));
    }

    const result = await this.run(base, options?.signal);
    return parseStructured(result);
  }

  async models() {
    return [];
  }
}
