import { describe, expect, it } from 'vitest';

import {
  applyTopicModelToHeterogeneousProvider,
  buildHeteroExecArgs,
  buildHeteroSpawnArgs,
  resolveHeterogeneousModelOverride,
} from './agencyConfig';

describe('Codex legacy model pins', () => {
  const config = { model: 'gpt-5.6-luna', type: 'codex' } as const;

  it.each(['claude-haiku-5-5', 'claude-cli-sonnet', 'claude-cli-haiku'])(
    'ignores a stale Claude model %s pinned under Codex',
    (model) => {
      const effective = applyTopicModelToHeterogeneousProvider(config, {
        model,
        provider: 'codex',
      });
      expect(effective).toBe(config);
      expect(buildHeteroSpawnArgs(effective)).toEqual(['--model', config.model]);
      expect(buildHeteroExecArgs(effective)).toContain(config.model);
      expect(buildHeteroExecArgs(effective)).not.toContain(model);
      expect(
        resolveHeterogeneousModelOverride(config, { model, provider: 'codex' }),
      ).toBeUndefined();
    },
  );

  it('keeps the native default when there is no configured model', () => {
    const effective = applyTopicModelToHeterogeneousProvider(
      { type: 'codex' },
      { model: 'claude-haiku-5-5', provider: 'codex' },
    );
    expect(buildHeteroSpawnArgs(effective)).toBeUndefined();
  });

  it('preserves valid Codex topic selections', () => {
    expect(
      applyTopicModelToHeterogeneousProvider(config, { model: 'gpt-6.1-sol', provider: 'codex' }),
    ).toMatchObject({ model: 'gpt-6.1-sol' });
  });

  it('preserves a deliberately configured custom provider model', () => {
    const custom = { type: 'codex', model: 'claude-haiku-5-5' } as const;
    expect(
      applyTopicModelToHeterogeneousProvider(custom, { model: custom.model, provider: 'codex' }),
    ).toMatchObject({ model: custom.model });
    expect(
      applyTopicModelToHeterogeneousProvider(
        { type: 'codex', args: ['--model', custom.model] },
        { model: custom.model, provider: 'codex' },
      ),
    ).toMatchObject({ model: custom.model });
  });

  it('preserves API bindings and other runtimes', () => {
    expect(
      applyTopicModelToHeterogeneousProvider(
        { type: 'codex', authMode: 'api', apiConfig: { model: 'old', providerId: 'anthropic' } },
        { model: 'claude-haiku-5-5', provider: 'anthropic' },
      ),
    ).toMatchObject({ apiConfig: { model: 'claude-haiku-5-5', providerId: 'anthropic' } });
    expect(
      applyTopicModelToHeterogeneousProvider(
        { type: 'claude-code' },
        { model: 'haiku', provider: 'claude-code' },
      ),
    ).toMatchObject({ model: 'haiku' });
  });
});
