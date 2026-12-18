import { describe, expect, it } from 'vitest';

import { resolveCodexOutputSchema } from './outputSchema';

describe('resolveCodexOutputSchema', () => {
  it('closes nested objects without modifying the task schema', () => {
    const schema = {
      type: 'object',
      properties: {
        rows: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
        },
      },
      required: ['rows'],
    };
    const original = JSON.stringify(schema);
    expect(resolveCodexOutputSchema(schema)).toMatchObject({
      additionalProperties: false,
      properties: { rows: { items: { additionalProperties: false } } },
    });
    expect(JSON.stringify(schema)).toBe(original);
  });

  it.each([
    undefined,
    { type: 'array', items: { type: 'string' } },
    { type: 'object', properties: { title: { type: 'string' } } },
    { type: 'object', additionalProperties: { type: 'string' } },
    { type: 'object', properties: {}, additionalProperties: true },
    {
      type: 'object',
      properties: { nested: { type: 'object', properties: { optional: { type: 'string' } } } },
      required: ['nested'],
    },
  ])('preserves prompt validation for a schema outside the strict subset: %j', (schema) => {
    expect(resolveCodexOutputSchema(schema)).toBeUndefined();
  });
});
