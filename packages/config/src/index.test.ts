import { describe, expect, it } from 'vitest';
import { baseEnvSchema, loadEnv } from './index.js';

describe('loadEnv', () => {
  it('applies defaults', () => {
    expect(loadEnv(baseEnvSchema, {})).toEqual({ NODE_ENV: 'development', LOG_LEVEL: 'info' });
  });

  it('rejects invalid values', () => {
    expect(() => loadEnv(baseEnvSchema, { LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});
