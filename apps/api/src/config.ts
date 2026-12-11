import { logLevelSchema, parseEnv } from '@request-pipeline/config';
import { z } from 'zod';

const envSchema = z.object({
  HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: logLevelSchema,
  DATABASE_URL: z.url(),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  DB_POOL_MAX_WAITING: z.coerce.number().int().positive().default(100),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  REDIS_URL: z.url(),
  JWT_SECRET: z.string().min(32),
  TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(1000),
  PRESSURE_MAX_EVENT_LOOP_DELAY_MS: z.coerce.number().int().nonnegative().default(1000),
  PRESSURE_MAX_EVENT_LOOP_UTILIZATION: z.coerce.number().min(0).max(1).default(0.98),
  OUTBOX_MAX_BACKLOG: z.coerce.number().int().positive().default(10000),
  OUTBOX_BACKLOG_SAMPLE_MS: z.coerce.number().int().positive().default(1000),
  BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(65536),
});

export type Config = z.infer<typeof envSchema>;

/** Parses the environment and fails fast, listing every invalid variable. */
export const loadConfig = (env?: Record<string, string | undefined>): Config =>
  parseEnv(envSchema, env);
