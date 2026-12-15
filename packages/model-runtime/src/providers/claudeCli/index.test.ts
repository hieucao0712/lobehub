import { describe, expect, it, vi } from 'vitest';

import {
  type ClaudeCliRequest,
  LobeClaudeCliAI,
  renderClaudeCliMessages,
  resolveClaudeCliModel,
} from './index';

const readStream = async (response: Response) => {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  return text;
};

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('resolveClaudeCliModel', () => {
  it('maps aliases and prefixed ids', () => {
    expect(resolveClaudeCliModel('claude-cli-haiku')).toBe('haiku');
    expect(resolveClaudeCliModel('claude-cli-claude-sonnet-5-5')).toBe('claude-sonnet-5-5');
    expect(resolveClaudeCliModel('opus')).toBe('opus');
    expect(resolveClaudeCliModel()).toBe('sonnet');
  });
});

describe('renderClaudeCliMessages', () => {
  it('splits system text, renders turns and extracts data uri images', async () => {
    const out = await renderClaudeCliMessages([
      { content: 'be brief', role: 'system' },
      {
        content: [
          { text: 'look', type: 'text' },
          { image_url: { url: `data:image/png;base64,${PNG_1PX}` }, type: 'image_url' },
        ],
        role: 'user',
      },
      {
        content: '',
        role: 'assistant',
        tool_calls: [{ function: { arguments: '{"a":1}', name: 'f' }, id: 'c1' }],
      },
      { content: 'ok', role: 'tool', tool_call_id: 'c1' },
    ]);
    expect(out.system).toBe('be brief');
    expect(out.images).toHaveLength(1);
    expect(out.images[0].source.media_type).toBe('image/png');
    expect(out.prompt).toContain('[image 1 attached]');
    expect(out.prompt).toContain('[tool_call id=c1 name=f] {"a":1}');
    expect(out.prompt).toContain('<tool_result id=c1>');
  });
});

describe('LobeClaudeCliAI', () => {
  it('streams plain text replies', async () => {
    const executor = vi.fn(async () => ({ text: 'hello', usage: { input_tokens: 3, output_tokens: 2 } }));
    const runtime = new LobeClaudeCliAI({ executor });
    const res = await runtime.chat({
      messages: [{ content: 'hi', role: 'user' }],
      model: 'claude-cli-sonnet',
      temperature: 0,
    } as any);
    const body = await readStream(res);
    expect(body).toContain('hello');
    expect((executor.mock.calls[0] as any)[0].model).toBe('sonnet');
  });

  it('turns an envelope into tool calls', async () => {
    const executor = vi.fn(async (req: ClaudeCliRequest) => {
      expect(req.jsonSchema).toBeDefined();
      expect(req.systemPrompt).toContain('get_weather');
      return {
        structuredOutput: {
          kind: 'tool_calls',
          tool_calls: [{ arguments_json: '{"city":"Hanoi"}', name: 'get_weather' }],
        },
        text: '',
      };
    });
    const runtime = new LobeClaudeCliAI({ executor });
    const res = await runtime.chat({
      messages: [{ content: 'weather?', role: 'user' }],
      model: 'claude-cli-haiku',
      temperature: 0,
      tools: [
        {
          function: {
            name: 'get_weather',
            parameters: { properties: { city: { type: 'string' } }, type: 'object' },
          },
          type: 'function',
        },
      ],
    } as any);
    const body = await readStream(res);
    expect(body).toContain('get_weather');
    expect(body).toContain('Hanoi');
  });

  it('returns structured objects from generateObject', async () => {
    const executor = vi.fn(async (req: ClaudeCliRequest) => {
      expect(req.jsonSchema).toEqual({ properties: { n: { type: 'number' } }, type: 'object' });
      return { structuredOutput: { n: 3 }, text: '{"n":3}' };
    });
    const runtime = new LobeClaudeCliAI({ executor });
    const result = await runtime.generateObject({
      messages: [{ content: 'give n', role: 'user' }],
      model: 'claude-cli-sonnet',
      schema: { name: 'x', schema: { properties: { n: { type: 'number' } }, type: 'object' } },
    });
    expect(result).toEqual({ n: 3 });
  });

  it('returns forced tool calls from generateObject with tools', async () => {
    const executor = vi.fn(async () => ({ structuredOutput: { q: 'x' }, text: '' }));
    const runtime = new LobeClaudeCliAI({ executor });
    const result = await runtime.generateObject({
      messages: [{ content: 'call', role: 'user' }],
      model: 'claude-cli-sonnet',
      tools: [
        {
          function: { name: 'search', parameters: { properties: {}, type: 'object' } },
          type: 'function',
        },
      ] as any,
    });
    expect(result).toEqual([{ arguments: { q: 'x' }, name: 'search' }]);
  });

  it('wraps executor failures as provider errors', async () => {
    const runtime = new LobeClaudeCliAI({
      executor: async () => {
        throw new Error('device offline');
      },
    });
    await expect(
      runtime.generateObject({
        messages: [{ content: 'x', role: 'user' }],
        model: 'claude-cli-sonnet',
        schema: { name: 'x', schema: { properties: {}, type: 'object' } },
      }),
    ).rejects.toMatchObject({ errorType: 'ProviderBizError' });
  });
});
