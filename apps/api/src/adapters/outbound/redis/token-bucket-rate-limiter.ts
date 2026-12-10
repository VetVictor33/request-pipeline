import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { RateLimitDecision, RateLimiter } from '../../../application/ports.js';

// Token bucket, evaluated atomically in Redis. Uses the Redis clock so every API instance agrees.
// Returns { allowed (0|1), milliseconds until the next token }.
const TOKEN_BUCKET_SCRIPT = `
local capacity = tonumber(ARGV[1])
local refill_per_ms = tonumber(ARGV[2]) / 1000
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local state = redis.call('HMGET', KEYS[1], 'tokens', 'updated_at')
local tokens = tonumber(state[1]) or capacity
local updated_at = tonumber(state[2]) or now
tokens = math.min(capacity, tokens + (now - updated_at) * refill_per_ms)
local allowed = 0
local retry_ms = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry_ms = math.ceil((1 - tokens) / refill_per_ms)
end
redis.call('HSET', KEYS[1], 'tokens', tokens, 'updated_at', now)
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / refill_per_ms) + 1000)
return { allowed, retry_ms }
`;
const SCRIPT_SHA = createHash('sha1').update(TOKEN_BUCKET_SCRIPT).digest('hex');

export interface TokenBucketOptions {
  /** Maximum burst size. */
  readonly capacity: number;
  /** Sustained rate, in requests per second. */
  readonly refillPerSecond: number;
}

export class TokenBucketRateLimiter implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly options: TokenBucketOptions,
  ) {}

  async consume(key: string): Promise<RateLimitDecision> {
    const [allowed, retryMs] = await this.run(`rate-limit:${key}`);
    return { allowed: allowed === 1, retryAfterSeconds: Math.ceil(retryMs / 1000) };
  }

  private async run(key: string): Promise<[number, number]> {
    const args = [key, this.options.capacity, this.options.refillPerSecond] as const;
    try {
      return (await this.redis.evalsha(SCRIPT_SHA, 1, ...args)) as [number, number];
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('NOSCRIPT')) {
        return (await this.redis.eval(TOKEN_BUCKET_SCRIPT, 1, ...args)) as [number, number];
      }
      throw error;
    }
  }
}
