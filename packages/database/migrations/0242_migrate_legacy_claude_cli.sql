-- Replace the removed API-shaped provider with independent native CLI drivers.
-- Keep historical message and usage attribution unchanged.
CREATE OR REPLACE FUNCTION pg_temp.migrate_legacy_claude_cli(value jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  result jsonb;
BEGIN
  IF jsonb_typeof(value) = 'object' THEN
    SELECT coalesce(jsonb_object_agg(key, pg_temp.migrate_legacy_claude_cli(item)), '{}'::jsonb)
      INTO result FROM jsonb_each(value) AS entries(key, item);
    IF value->>'provider' = 'claudecli' THEN
      result := result || jsonb_build_object(
        'provider', 'local-cli:config:migrated-claude-cli-' || md5(coalesce(nullif(value->>'model', ''), 'claude-cli-sonnet'))
      );
    END IF;
    RETURN result;
  ELSIF jsonb_typeof(value) = 'array' THEN
    SELECT coalesce(jsonb_agg(pg_temp.migrate_legacy_claude_cli(item) ORDER BY position), '[]'::jsonb)
      INTO result FROM jsonb_array_elements(value) WITH ORDINALITY AS entries(item, position);
    RETURN result;
  END IF;
  RETURN value;
END;
$$;
--> statement-breakpoint
WITH sources AS (
  SELECT id AS user_id, system_agent AS value FROM user_settings
  UNION ALL SELECT id, default_agent FROM user_settings
  UNION ALL SELECT id, language_model FROM user_settings
  UNION ALL SELECT user_id, jsonb_build_object('provider', provider, 'model', model) FROM agents WHERE provider = 'claudecli'
  UNION ALL SELECT user_id, chat_config FROM agents
  UNION ALL SELECT user_id, jsonb_build_object('provider', provider, 'model', model) FROM topics WHERE provider = 'claudecli'
  UNION ALL SELECT user_id, metadata FROM topics
), refs AS (
  SELECT DISTINCT user_id, coalesce(nullif(ref->>'model', ''), 'claude-cli-sonnet') AS model
    FROM sources CROSS JOIN LATERAL jsonb_path_query(value, '$.** ? (@.provider == "claudecli")') AS matches(ref)
), drivers AS (
  SELECT user_id, jsonb_object_agg(
    'migrated-claude-cli-' || md5(model),
    jsonb_build_object('agencyConfig', jsonb_build_object('heterogeneousProvider', jsonb_build_object(
      'type', 'claude-code',
      'model', CASE WHEN model LIKE 'claude-cli-%' THEN substr(model, 12) ELSE model END
    )))
  ) AS configs FROM refs GROUP BY user_id
)
INSERT INTO user_settings (id, system_agent)
  SELECT user_id, jsonb_build_object('drivers', configs) FROM drivers
ON CONFLICT (id) DO UPDATE SET system_agent = jsonb_set(
  coalesce(user_settings.system_agent, '{}'::jsonb), '{drivers}',
  EXCLUDED.system_agent->'drivers' || coalesce(user_settings.system_agent->'drivers', '{}'::jsonb)
);
--> statement-breakpoint
UPDATE user_settings SET
  system_agent = pg_temp.migrate_legacy_claude_cli(system_agent),
  default_agent = pg_temp.migrate_legacy_claude_cli(default_agent),
  language_model = pg_temp.migrate_legacy_claude_cli(language_model)
WHERE jsonb_path_exists(system_agent, '$.** ? (@.provider == "claudecli")')
   OR jsonb_path_exists(default_agent, '$.** ? (@.provider == "claudecli")')
   OR jsonb_path_exists(language_model, '$.** ? (@.provider == "claudecli")');
--> statement-breakpoint
UPDATE agents SET provider = 'local-cli:config:migrated-claude-cli-' || md5(coalesce(nullif(model, ''), 'claude-cli-sonnet'))
WHERE provider = 'claudecli';
--> statement-breakpoint
UPDATE agents SET chat_config = pg_temp.migrate_legacy_claude_cli(chat_config)
WHERE jsonb_path_exists(chat_config, '$.** ? (@.provider == "claudecli")');
--> statement-breakpoint
UPDATE topics SET provider = 'local-cli:config:migrated-claude-cli-' || md5(coalesce(nullif(model, ''), 'claude-cli-sonnet'))
WHERE provider = 'claudecli';
--> statement-breakpoint
UPDATE topics SET metadata = pg_temp.migrate_legacy_claude_cli(metadata)
WHERE jsonb_path_exists(metadata, '$.** ? (@.provider == "claudecli")');
--> statement-breakpoint
DELETE FROM ai_models WHERE provider_id = 'claudecli';
--> statement-breakpoint
DELETE FROM ai_providers WHERE id = 'claudecli';
--> statement-breakpoint
DROP FUNCTION pg_temp.migrate_legacy_claude_cli(jsonb);
