// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { type PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import journal from '../migrations/meta/_journal.json';
import { createPGlite, readPGliteSnapshot } from '../src/core/pgliteSnapshot';

const folder = path.join(__dirname, '../migrations');
const tag = '0242_migrate_legacy_claude_cli';
const migrationPath = path.join(folder, `${tag}.sql`);
const entry = journal.entries.find((item) => item.tag === tag);

describe('Legacy Claude CLI migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = createPGlite(readPGliteSnapshot());
    if (entry) {
      await client.query('DELETE FROM drizzle.__drizzle_migrations WHERE created_at >= $1', [
        entry.when,
      ]);
    }
    await client.exec(`
      INSERT INTO users (id) VALUES ('legacy-cli-user'), ('legacy-cli-agent-only'), ('unrelated-user');
      INSERT INTO user_settings (id, system_agent, default_agent) VALUES
        ('legacy-cli-user', '{"goal":{"provider":"claudecli","model":"claude-cli-sonnet","enabled":true},"tiers":{"flash":{"provider":"claudecli","model":"claude-cli-haiku"}},"drivers":{"keep":{"agencyConfig":{"heterogeneousProvider":{"type":"codex"}}}}}',
         '{"config":{"provider":"claudecli","model":"claude-cli-opus","params":{"temperature":0.5}},"label":"claudecli"}'),
        ('unrelated-user', '{"goal":{"provider":"lobebase","model":"existing"}}', null);
      INSERT INTO agents (id, user_id, provider, model, chat_config) VALUES
        ('legacy-cli-agent', 'legacy-cli-user', 'claudecli', 'claude-cli-sonnet',
          '{"items":[{"provider":"claudecli","model":"custom-model","enabled":false}]}'),
        ('legacy-cli-agent-only', 'legacy-cli-agent-only', 'claudecli', null, null);
      INSERT INTO topics (id, user_id, provider, model, metadata) VALUES
        ('legacy-cli-topic', 'legacy-cli-user', 'claudecli', 'claude-cli-haiku',
          '{"selection":{"provider":"claudecli","model":"claude-cli-haiku"},"note":"claudecli"}');
      INSERT INTO messages (id, user_id, role, content, provider, model) VALUES
        ('legacy-cli-message', 'legacy-cli-user', 'assistant', 'Saved response', 'claudecli', 'claude-cli-sonnet');
      INSERT INTO ai_providers (id, user_id, enabled) VALUES
        ('claudecli', 'legacy-cli-user', true), ('anthropic', 'legacy-cli-user', true);
      INSERT INTO ai_models (id, provider_id, user_id, enabled) VALUES
        ('claude-cli-sonnet', 'claudecli', 'legacy-cli-user', true),
        ('claude-cli-haiku', 'claudecli', 'legacy-cli-user', true),
        ('claude-cli-sonnet', 'anthropic', 'legacy-cli-user', true);
    `);
  }, 30_000);

  afterAll(async () => {
    await client?.close();
  });

  it('registers the migration in the normal startup migration sequence', () => {
    const migrations = readMigrationFiles({ migrationsFolder: folder });
    expect(entry).toBeDefined();
    expect(migrations.find((item) => item.folderMillis === entry?.when)?.sql.join('\n')).toContain(
      'migrate_legacy_claude_cli',
    );
  });

  it('converts active references, preserves native model choices and removes the obsolete catalog', async () => {
    await migrate(drizzle({ client }), { migrationsFolder: folder });
    expect(
      (
        await client.query('SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = $1', [
          entry!.when,
        ])
      ).rows,
    ).toHaveLength(1);
    const { rows } = await client.query<any>(`
      SELECT system_agent, default_agent FROM user_settings WHERE id='legacy-cli-user'
    `);
    const settings = rows[0];
    const provider = settings.system_agent.goal.provider;
    expect(provider).toMatch(/^local-cli:config:migrated-claude-cli-/);
    const driver = settings.system_agent.drivers[provider.split(':').at(-1)];
    expect(driver.agencyConfig.heterogeneousProvider).toEqual({
      type: 'claude-code',
      model: 'sonnet',
    });
    expect(settings.system_agent.goal.enabled).toBe(true);
    expect(settings.system_agent.drivers.keep.agencyConfig.heterogeneousProvider.type).toBe(
      'codex',
    );
    const flashProvider = settings.system_agent.tiers.flash.provider;
    expect(
      settings.system_agent.drivers[flashProvider.split(':').at(-1)].agencyConfig
        .heterogeneousProvider.model,
    ).toBe('haiku');
    const defaultProvider = settings.default_agent.config.provider;
    expect(
      settings.system_agent.drivers[defaultProvider.split(':').at(-1)].agencyConfig
        .heterogeneousProvider.model,
    ).toBe('opus');
    expect(settings.default_agent.config.params).toEqual({ temperature: 0.5 });
    expect(settings.default_agent.label).toBe('claudecli');
    const agent = (await client.query<any>("SELECT * FROM agents WHERE id='legacy-cli-agent'"))
      .rows[0];
    expect(agent.provider).toBe(provider);
    const customProvider = agent.chat_config.items[0].provider;
    expect(
      settings.system_agent.drivers[customProvider.split(':').at(-1)].agencyConfig
        .heterogeneousProvider.model,
    ).toBe('custom-model');
    const topic = (await client.query<any>("SELECT * FROM topics WHERE id='legacy-cli-topic'"))
      .rows[0];
    expect(topic.provider).toBe(flashProvider);
    expect(topic.metadata.selection.provider).toBe(flashProvider);
    expect(topic.metadata.note).toBe('claudecli');
    expect((await client.query("SELECT 1 FROM ai_providers WHERE id='claudecli'")).rows).toEqual(
      [],
    );
    expect(
      (await client.query("SELECT 1 FROM ai_models WHERE provider_id='claudecli'")).rows,
    ).toEqual([]);
    expect(
      (await client.query("SELECT 1 FROM ai_models WHERE provider_id='anthropic'")).rows,
    ).toHaveLength(1);
  });

  it('creates a driver registry for an agent owner without settings', async () => {
    const row = (
      await client.query<any>(
        "SELECT system_agent FROM user_settings WHERE id='legacy-cli-agent-only'",
      )
    ).rows[0];
    expect(Object.values(row.system_agent.drivers)).toEqual([
      { agencyConfig: { heterogeneousProvider: { type: 'claude-code', model: 'sonnet' } } },
    ]);
  });

  it('preserves unrelated settings and historical message attribution', async () => {
    expect(
      (
        await client.query<any>(
          "SELECT system_agent, default_agent FROM user_settings WHERE id='unrelated-user'",
        )
      ).rows,
    ).toEqual([
      { system_agent: { goal: { provider: 'lobebase', model: 'existing' } }, default_agent: null },
    ]);
    expect(
      (
        await client.query<any>(
          "SELECT provider,content FROM messages WHERE id='legacy-cli-message'",
        )
      ).rows,
    ).toEqual([{ provider: 'claudecli', content: 'Saved response' }]);
  });

  it('can be replayed without adding or replacing settings', async () => {
    const before = await client.query('SELECT * FROM user_settings ORDER BY id');
    await client.exec(readFileSync(migrationPath, 'utf8'));
    await migrate(drizzle({ client }), { migrationsFolder: folder });
    expect((await client.query('SELECT * FROM user_settings ORDER BY id')).rows).toEqual(
      before.rows,
    );
  });
});
