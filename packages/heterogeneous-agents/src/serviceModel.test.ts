import { describe, expect, it } from 'vitest';

import { LOCAL_HETEROGENEOUS_AGENT_TYPES } from './config';
import {
  localCliAgentProvider,
  localCliConfigProvider,
  localCliProvider,
  parseLocalCliProvider,
} from './serviceModel';

describe('local CLI service providers', () => {
  it.each(LOCAL_HETEROGENEOUS_AGENT_TYPES)('recognizes %s without an API provider', (type) => {
    expect(parseLocalCliProvider(localCliProvider(type))).toEqual({ agentType: type, kind: 'cli' });
  });

  it.each(['openai', 'local-cli:unknown', 'local-cli:openclaw', 'local-cli:codex:device'])(
    'rejects %s',
    (provider) => {
      expect(parseLocalCliProvider(provider)).toBeUndefined();
    },
  );
});

describe('shared driver references', () => {
  it('round-trips an existing agent id without embedding its configuration', () => {
    expect(parseLocalCliProvider(localCliAgentProvider('agent:/1'))).toEqual({
      id: 'agent:/1',
      kind: 'agent',
    });
  });
  it('round-trips an independent configuration id', () => {
    expect(parseLocalCliProvider(localCliConfigProvider('private'))).toEqual({
      id: 'private',
      kind: 'config',
    });
  });
  it.each(['local-cli:config:', 'local-cli:agent:%ZZ'])(
    'rejects malformed references: %s',
    (provider) => {
      expect(parseLocalCliProvider(provider)).toBeUndefined();
    },
  );
});
