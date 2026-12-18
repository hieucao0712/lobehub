// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPGlite, readPGliteSnapshot } from '../src/core/pgliteSnapshot';

const sql = readFileSync(
  path.join(__dirname, '../migrations/0243_align_legacy_cli_with_codex.sql'),
  'utf8',
);
const oldProvider = 'local-cli:config:migrated-claude-cli-sonnet';
const codex = { model: 'local-cli-codex', provider: 'local-cli:config:main' };

describe('Codex CLI reconciliation', () => {
  let client: PGlite;
  beforeAll(async () => {
    client = createPGlite(readPGliteSnapshot());
    await client.exec("INSERT INTO users(id) VALUES ('codex-user'), ('claude-user')");
    const settings = {
      drivers: {
        'main': {
          agencyConfig: { heterogeneousProvider: { type: 'codex', model: 'gpt-current' } },
        },
        'migrated-claude-cli-sonnet': {
          agencyConfig: { heterogeneousProvider: { type: 'claude-code' } },
        },
        'explicit': { agencyConfig: { heterogeneousProvider: { type: 'claude-code' } } },
      },
      goal: { provider: oldProvider, model: 'claude-cli-sonnet' },
      verify: { provider: oldProvider, model: 'claude-cli-sonnet' },
      followUpAction: { provider: oldProvider, model: 'claude-cli-haiku', enabled: false },
      tiers: {
        main: codex,
        flash: { ...codex, provider: 'local-cli:config:flash' },
        verify: { ...codex, provider: 'local-cli:config:verify' },
      },
    };
    await client.query('INSERT INTO user_settings(id, system_agent, memory) VALUES ($1,$2,$3)', [
      'codex-user',
      JSON.stringify(settings),
      '{"effort":"low"}',
    ]);
    await client.query('INSERT INTO user_settings(id, system_agent) VALUES ($1,$2)', [
      'claude-user',
      JSON.stringify({ goal: settings.goal, drivers: settings.drivers }),
    ]);
    await client.query(
      'INSERT INTO agents(id,user_id,provider,model) VALUES ($1,$2,$3,$4),($5,$2,$6,$7),($8,$9,$3,$4)',
      [
        'old-agent',
        'codex-user',
        oldProvider,
        'claude-cli-sonnet',
        'explicit-agent',
        'claude-code',
        'sonnet',
        'untouched-agent',
        'claude-user',
      ],
    );
    await client.query('INSERT INTO topics(id,user_id,provider,model) VALUES ($1,$2,$3,$4)', [
      'old-topic',
      'codex-user',
      oldProvider,
      'claude-cli-sonnet',
    ]);
    await client.query(
      'INSERT INTO messages(id,user_id,role,provider,model,content) VALUES ($1,$2,$3,$4,$5,$6)',
      ['historical', 'codex-user', 'assistant', oldProvider, 'claude-cli-sonnet', 'Saved'],
    );
    await client.exec(`BEGIN; ${sql} COMMIT;`);
  }, 30_000);
  afterAll(async () => {
    await client?.close();
  });

  it('moves only obsolete agent and topic references onto the chosen Codex tier', async () => {
    const agents = (await client.query<any>('SELECT id,provider,model FROM agents ORDER BY id'))
      .rows;
    expect(agents.find((a) => a.id === 'old-agent')).toMatchObject(codex);
    expect(agents.find((a) => a.id === 'explicit-agent')).toMatchObject({
      provider: 'claude-code',
      model: 'sonnet',
    });
    expect(agents.find((a) => a.id === 'untouched-agent')?.provider).toBe(oldProvider);
    expect(
      (await client.query<any>("SELECT provider,model FROM topics WHERE id='old-topic'")).rows[0],
    ).toEqual(codex);
  });

  it('respects per-task tiers and existing disabled flags, removing only generated drivers', async () => {
    const s = (
      await client.query<any>("SELECT system_agent,memory FROM user_settings WHERE id='codex-user'")
    ).rows[0];
    expect(s.system_agent.goal).toEqual(codex);
    expect(s.system_agent.verify.provider).toBe('local-cli:config:verify');
    expect(s.system_agent.followUpAction).toEqual({
      ...codex,
      provider: 'local-cli:config:flash',
      enabled: false,
    });
    expect(Object.keys(s.system_agent.drivers).sort()).toEqual(['explicit', 'main']);
    expect(s.memory).toEqual({ enabled: false, effort: 'low' });
    expect(s.system_agent.channelRouting.enabled).toBe(false);
    expect(s.system_agent.asr).toEqual({ model: '', provider: '' });
  });

  it('preserves historical attribution and is safe to run again', async () => {
    expect(
      (await client.query<any>("SELECT provider FROM messages WHERE id='historical'")).rows[0]
        .provider,
    ).toBe(oldProvider);
    const before = await client.query('SELECT * FROM user_settings ORDER BY id');
    await client.exec(`BEGIN; ${sql} COMMIT;`);
    expect((await client.query('SELECT * FROM user_settings ORDER BY id')).rows).toEqual(
      before.rows,
    );
  });
});
