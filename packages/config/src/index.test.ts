import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { logLevelSchema, parseEnv } from './index.js';

describe('parseEnv', () => {
  const schema = z.object({ PORT: z.coerce.number().int(), LOG_LEVEL: logLevelSchema });

  it('coerces values and applies defaults', () => {
    expect(parseEnv(schema, { PORT: '3000' })).toEqual({ PORT: 3000, LOG_LEVEL: 'info' });
  });

  it('lists every invalid variable', () => {
    expect(() => parseEnv(schema, { PORT: 'x', LOG_LEVEL: 'loud' })).toThrow(
      /PORT[\s\S]*LOG_LEVEL/,
    );
  });
});
