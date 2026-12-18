import { existsSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { runLocalCliServiceModel } from './serviceModelRunner';

const { spawn, codex, pi, kill, resolve, preparePi } = vi.hoisted(() => ({
  spawn: vi.fn(),
  codex: vi.fn(),
  pi: vi.fn(),
  kill: vi.fn(),
  resolve: vi.fn(),
  preparePi: vi.fn(),
}));
vi.mock('./spawn/spawnAgent', () => ({ spawnAgent: spawn }));
vi.mock('./adapters/codex/appServer', () => ({ createCodexAgentHandle: codex }));
vi.mock('./adapters/pi/rpc', () => ({ createPiRpcAgentHandle: pi, preparePiRpcInput: preparePi }));
vi.mock('./spawn/resolveCliCommand', () => ({ resolveHeteroSpawnCommand: resolve }));

const request = {
  agentType: 'claude-code',
  images: [],
  model: 'local-cli-claude-code',
  prompt: 'Generate a title',
  systemPrompt: 'Be concise',
};
const handle = (
  events: unknown[] = [{ type: 'stream_chunk', data: { chunkType: 'text', content: 'A title' } }],
  code = 0,
) => ({
  events: (async function* () {
    for (const event of events) yield event;
  })(),
  exit: Promise.resolve({ code, signal: null }),
  kill,
});

beforeEach(() => {
  vi.clearAllMocks();
  resolve.mockResolvedValue({ command: '/bin/native-cli', pathEnv: '/bin', version: '1.0.0' });
  for (const runner of [spawn, codex, pi]) runner.mockImplementation(async () => handle());
  preparePi.mockImplementation(async (prompt) => ({ args: [], prompt }));
});

describe('local CLI service model execution', () => {
  it('enforces the service response schema in the native Codex turn', async () => {
    const jsonSchema = {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
    };
    await runLocalCliServiceModel({ ...request, agentType: 'codex', jsonSchema });
    expect(codex).toHaveBeenCalledWith(
      expect.objectContaining({ outputSchema: { ...jsonSchema, additionalProperties: false } }),
    );
  });

  it('keeps optional fields on the prompt schema instead of making them required', async () => {
    const jsonSchema = { type: 'object', properties: { optional: { type: 'string' } } };
    await runLocalCliServiceModel({ ...request, agentType: 'codex', jsonSchema });
    const options = codex.mock.calls[0][0];
    expect(options.outputSchema).toBeUndefined();
    expect(options.prompt[0].text).toContain(JSON.stringify(jsonSchema));
  });

  it('passes task instructions and schema to the native harness and preserves the working directory', async () => {
    const result = await runLocalCliServiceModel({ ...request, jsonSchema: { type: 'object' } });
    expect(result).toEqual({ text: 'A title' });
    const options = spawn.mock.calls[0][0];
    expect(options.prompt[0].text).toContain('Be concise');
    expect(options.prompt[0].text).toContain('{"type":"object"}');
    expect(options.prompt[0].text).toContain('Generate a title');
    expect(options.extraArgs).toEqual(['--tools', '']);
    expect(existsSync(options.cwd)).toBe(true);
  });

  it('uses native Codex with its existing login and default model', async () => {
    await runLocalCliServiceModel({ ...request, agentType: 'codex' });
    expect(codex).toHaveBeenCalledWith(
      expect.objectContaining({
        commandPath: '/bin/native-cli',
        args: ['--sandbox', 'read-only', '--ask-for-approval', 'never'],
      }),
    );
    expect(spawn).not.toHaveBeenCalled();
  });

  it('uses the Pi RPC transport', async () => {
    await runLocalCliServiceModel({ ...request, agentType: 'pi' });
    expect(pi).toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('forwards image blocks and ignores reasoning chunks', async () => {
    spawn.mockResolvedValue(
      handle([
        { type: 'stream_chunk', data: { chunkType: 'reasoning', content: 'hidden' } },
        { type: 'stream_chunk', data: { chunkType: 'text', content: 'visible' } },
      ]),
    );
    expect(
      await runLocalCliServiceModel({
        ...request,
        images: [
          { type: 'image', source: { type: 'base64', data: 'png', media_type: 'image/png' } },
        ],
      }),
    ).toEqual({ text: 'visible' });
    expect(spawn.mock.calls[0][0].prompt[1]).toEqual({
      type: 'image',
      source: { type: 'base64', data: 'png', mediaType: 'image/png' },
    });
  });

  it.each([
    { events: [], code: 0, error: 'empty response' },
    { events: [], code: 1, error: 'code 1' },
    {
      events: [{ type: 'error', data: { message: 'Sign in required' } }],
      code: 0,
      error: 'Sign in required',
    },
  ])('rejects unsuccessful native runs: $error', async ({ events, code, error }) => {
    spawn.mockResolvedValue(handle(events, code));
    await expect(runLocalCliServiceModel(request)).rejects.toThrow(error);
    expect(existsSync(spawn.mock.calls[0][0].cwd)).toBe(true);
  });

  it('preserves the working directory when the CLI fails to start', async () => {
    spawn.mockRejectedValue(new Error('CLI not found'));
    await expect(runLocalCliServiceModel(request)).rejects.toThrow('CLI not found');
    expect(existsSync(spawn.mock.calls[0][0].cwd)).toBe(true);
  });

  it('rejects external agents and malformed input before spawning', async () => {
    await expect(runLocalCliServiceModel({ ...request, agentType: 'openclaw' })).rejects.toThrow(
      'Unknown local',
    );
    await expect(runLocalCliServiceModel({} as any)).rejects.toThrow();
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe('local CLI service deadlines', () => {
  it('terminates a stalled native run and preserves its working directory', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    let stopped!: () => void;
    const done = new Promise<void>((resolve) => {
      stopped = resolve;
    });
    kill.mockImplementation(() => stopped());
    spawn.mockImplementation(async () => {
      started();
      return {
        events: (async function* () {
          await done;
          yield { type: 'stream_end', data: {} };
        })(),
        exit: Promise.resolve({ code: null, signal: 'SIGKILL' }),
        kill,
      };
    });
    try {
      const result = runLocalCliServiceModel(request);
      const assertion = expect(result).rejects.toThrow('timed out');
      await ready;
      await vi.advanceTimersByTimeAsync(210_000);
      await assertion;
      expect(kill).toHaveBeenCalledWith('SIGKILL');
      expect(existsSync(spawn.mock.calls[0][0].cwd)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('configured local CLI driver', () => {
  it('uses the shared command, arguments, model, environment, and context', async () => {
    await runLocalCliServiceModel({
      ...request,
      cwd: process.cwd(),
      driver: {
        type: 'claude-code',
        command: '/custom/claude',
        args: ['--verbose'],
        model: 'sonnet',
        env: { CUSTOM_LOGIN: 'work' },
        systemContext: 'Shared driver context',
      },
    });
    expect(resolve).toHaveBeenCalledWith('claude-code', '/custom/claude');
    const options = spawn.mock.calls[0][0];
    expect(options.extraArgs).toEqual(['--verbose', '--model', 'sonnet', '--tools', '']);
    expect(options.env).toMatchObject({ CUSTOM_LOGIN: 'work' });
    expect(options.cwd).toBe(process.cwd());
    expect(options.prompt[0].text).toContain('Shared driver context');
  });
});

describe('changed agent driver capabilities', () => {
  it('rejects a vision task if the referenced agent now uses a text-only CLI', async () => {
    await expect(
      runLocalCliServiceModel({
        ...request,
        agentType: 'cursor',
        images: [
          { type: 'image', source: { type: 'base64', data: 'png', media_type: 'image/png' } },
        ],
      }),
    ).rejects.toThrow('does not support image input');
    expect(spawn).not.toHaveBeenCalled();
  });
});
