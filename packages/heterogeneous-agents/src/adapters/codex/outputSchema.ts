import type { JsonValue } from './appServer/protocol';

/** Keep schemas outside Codex's strict subset on the existing prompt/validation path. */
export const resolveCodexOutputSchema = (
  schema?: Record<string, unknown>,
): JsonValue | undefined => {
  if (!schema || schema.type !== 'object') return undefined;
  const convert = (value: unknown): JsonValue | undefined => {
    if (typeof value === 'boolean') return value;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const input = value as Record<string, unknown>;
    if (
      [
        'allOf',
        'oneOf',
        'not',
        'if',
        'then',
        'else',
        'dependentRequired',
        'dependentSchemas',
        'patternProperties',
        'prefixItems',
      ].some((key) => key in input)
    )
      return undefined;
    const output = structuredClone(input) as Record<string, JsonValue>;
    if (input.type === 'object' || input.properties) {
      if (input.additionalProperties && input.additionalProperties !== false) return undefined;
      const properties = input.properties as Record<string, unknown> | undefined;
      if (!properties) return undefined;
      const required = Array.isArray(input.required) ? input.required : [];
      if (Object.keys(properties).some((key) => !required.includes(key))) return undefined;
      const converted: Record<string, JsonValue> = {};
      for (const [key, property] of Object.entries(properties)) {
        const child = convert(property);
        if (child === undefined) return undefined;
        converted[key] = child;
      }
      output.properties = converted;
      output.required = Object.keys(properties);
      output.additionalProperties = false;
    }
    for (const key of ['items', 'anyOf', '$defs', 'definitions']) {
      const nested = input[key];
      if (nested === undefined) continue;
      if (key === '$defs' || key === 'definitions') {
        const definitions: Record<string, JsonValue> = {};
        for (const [name, definition] of Object.entries(nested as Record<string, unknown>)) {
          const child = convert(definition);
          if (child === undefined) return undefined;
          definitions[name] = child;
        }
        output[key] = definitions;
      } else if (Array.isArray(nested)) {
        const children = nested.map(convert);
        if (children.some((child) => child === undefined)) return undefined;
        output[key] = children as JsonValue[];
      } else {
        const child = convert(nested);
        if (child === undefined) return undefined;
        output[key] = child;
      }
    }
    return output;
  };
  return convert(schema);
};
