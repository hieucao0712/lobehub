import { randomUUID } from 'node:crypto';

import { LocalSystemApiName, LocalSystemIdentifier } from '@lobechat/builtin-tool-local-system';
import type { ClaudeCliExecutor, ClaudeCliRequest, ClaudeCliResult } from '@lobechat/model-runtime';
import debug from 'debug';

import type { LobeChatDatabase } from '@/database/type';
import { deviceGateway } from '@/server/services/deviceGateway';
import { executeAuthorizedDeviceToolCall } from '@/server/services/deviceGateway/authorizedToolCall';

const log = debug('lobe-server:claude-cli-device');

const UPLOAD_CHUNK_CHARS = 200_000;
const READ_CHUNK_CHARS = 15_000;
const STEP_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 2000;
const RUN_DEADLINE_MS = Number(process.env.CLAUDE_CLI_TIMEOUT_MS) || 600_000;
const WORK_ROOT = process.env.CLAUDE_CLI_WORK_ROOT || '/tmp/lobehub-claude-cli';

const RUN_SCRIPT = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:$HOME/.claude/local:/opt/homebrew/bin:/usr/local/bin:$PATH"
BIN="\${CLAUDE_CLI_BIN:-claude}"
MODEL="$(cat model.txt)"
if [ -f schema.json ]; then
  "$BIN" -p --input-format stream-json --output-format stream-json --verbose --tools "" --no-session-persistence --model "$MODEL" --system-prompt "$(cat sys.txt)" --json-schema "$(cat schema.json)" < in.jsonl > out.jsonl 2> err.txt
else
  "$BIN" -p --input-format stream-json --output-format stream-json --verbose --tools "" --no-session-persistence --model "$MODEL" --system-prompt "$(cat sys.txt)" < in.jsonl > out.jsonl 2> err.txt
fi
code=$?
grep '"type":"result"' out.jsonl | tail -n 1 > result.json
base64 < result.json | tr -d '\\n' > result.b64
printf '%s %s\\n' "$code" "$(wc -c < result.b64 | tr -d ' ')" > done.tmp && mv done.tmp done
`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

interface DeviceTarget {
  deviceId: string;
  userId: string;
  workspaceId?: string;
}

const resolveDevice = async (userId: string, workspaceId?: string): Promise<DeviceTarget> => {
  const pinned = process.env.CLAUDE_CLI_DEVICE_ID;
  if (pinned) return { deviceId: pinned, userId, workspaceId };
  const devices = await deviceGateway.queryDeviceList(userId, workspaceId);
  const online = devices.filter((device) => device.online !== false && !device.managed);
  const preferred =
    online.find((device) => device.channels?.some((c) => c.channel === 'desktop')) ?? online[0];
  if (!preferred) {
    throw new Error(
      'Claude CLI provider needs an online device: open the LobeHub desktop app or run `lh connect`.',
    );
  }
  return { deviceId: preferred.deviceId, userId, workspaceId };
};

const outputOf = (result: { content?: string; state?: unknown }) => {
  const state = result.state as Record<string, unknown> | undefined;
  const fromState = state?.output ?? state?.stdout;
  return typeof fromState === 'string' ? fromState : (result.content ?? '');
};

const createShell = (db: LobeChatDatabase, target: DeviceTarget) => {
  return async (command: string, options: { background?: boolean; timeout?: number } = {}) => {
    const timeout = options.timeout ?? STEP_TIMEOUT_MS;
    const result = await executeAuthorizedDeviceToolCall(
      db,
      target,
      {
        apiName: LocalSystemApiName.runCommand,
        arguments: JSON.stringify({
          command,
          description: 'Claude CLI model call',
          run_in_background: options.background ?? false,
          timeout,
        }),
        identifier: LocalSystemIdentifier,
      },
      timeout + 15_000,
    );
    if (!result.success) {
      throw new Error(`Device command failed: ${result.error ?? result.content ?? 'unknown error'}`);
    }
    return outputOf(result);
  };
};

export const createClaudeCliDeviceExecutor = (params: {
  db: LobeChatDatabase;
  userId: string;
  workspaceId?: string;
}): ClaudeCliExecutor => {
  return async (request: ClaudeCliRequest, signal?: AbortSignal): Promise<ClaudeCliResult> => {
    const target = await resolveDevice(params.userId, params.workspaceId);
    const shell = createShell(params.db, target);
    const dir = `${WORK_ROOT}/${randomUUID()}`;
    const qdir = quote(dir);
    const started = Date.now();

    const files: Record<string, string> = {
      'in.jsonl': `${JSON.stringify({
        message: {
          content: [{ text: request.prompt || '(empty)', type: 'text' }, ...request.images],
          role: 'user',
        },
        type: 'user',
      })}\n`,
      'model.txt': request.model.replaceAll(/[^\w.-]/g, ''),
      'run.sh': RUN_SCRIPT,
      'sys.txt': request.systemPrompt || 'You are a helpful assistant.',
    };
    if (request.jsonSchema) files['schema.json'] = JSON.stringify(request.jsonSchema);

    try {
      await shell(`mkdir -p ${qdir}`);
      for (const [name, text] of Object.entries(files)) {
        const encoded = Buffer.from(text, 'utf8').toString('base64');
        for (let offset = 0; offset < encoded.length || offset === 0; offset += UPLOAD_CHUNK_CHARS) {
          const chunk = encoded.slice(offset, offset + UPLOAD_CHUNK_CHARS);
          const op = offset === 0 ? '>' : '>>';
          await shell(`printf '%s' '${chunk}' ${op} ${qdir}/${name}.b64`);
          if (encoded.length === 0) break;
        }
      }
      await shell(
        `cd ${qdir} && for f in ${Object.keys(files).join(' ')}; do base64 --decode < "$f.b64" > "$f"; done && echo ready`,
      );
      await shell(`sh ${qdir}/run.sh`, { background: true, timeout: 5000 });

      let done = '';
      while (!done) {
        if (signal?.aborted) throw new Error('Claude CLI call aborted');
        if (Date.now() - started > RUN_DEADLINE_MS) throw new Error('Claude CLI call timed out');
        await sleep(POLL_INTERVAL_MS);
        done = (await shell(`cat ${qdir}/done 2>/dev/null || true`)).trim();
      }

      const [codeText, sizeText] = done.split(/\s+/);
      const size = Number(sizeText) || 0;
      if (size === 0) {
        const stderr = await shell(`tail -c 1500 ${qdir}/err.txt 2>/dev/null || true`);
        throw new Error(`Claude CLI exited ${codeText} without a result: ${stderr.trim()}`);
      }

      let encoded = '';
      for (let start = 1; start <= size; start += READ_CHUNK_CHARS) {
        const end = Math.min(start + READ_CHUNK_CHARS - 1, size);
        encoded += (await shell(`cut -c ${start}-${end} ${qdir}/result.b64`)).trim();
      }
      const event = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
      log('claude cli done in %dms on %s', Date.now() - started, target.deviceId);
      if (event.is_error) {
        throw new Error(`Claude CLI error: ${String(event.result ?? event.subtype ?? 'unknown')}`);
      }
      return {
        structuredOutput: event.structured_output,
        text: typeof event.result === 'string' ? event.result : '',
        usage: event.usage,
      };
    } finally {
      shell(`rm -rf ${qdir}`).catch(() => undefined);
    }
  };
};
