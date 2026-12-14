import { logLevelSchema, parseEnv } from '@request-pipeline/config';
import { z } from 'zod';

const envSchema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PAYOUT_PROVIDER_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: logLevelSchema,
  PROVIDER_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),
  PROVIDER_LATENCY_MS: z.coerce.number().int().nonnegative().default(0),
});

export type Config = z.infer<typeof envSchema>;

export const loadConfig = (env?: Record<string, string | undefined>): Config =>
  parseEnv(envSchema, env);
