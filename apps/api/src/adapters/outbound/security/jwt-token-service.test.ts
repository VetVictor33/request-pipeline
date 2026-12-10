import { describe, expect, it } from 'vitest';
import { JwtTokenService } from './jwt-token-service.js';

const options = {
  secret: 'test-secret-that-is-at-least-32-bytes-long',
  issuer: 'test',
  audience: 'test',
  ttlSeconds: 60,
};

describe('JwtTokenService', () => {
  it('verifies a token it issued and returns the client id', async () => {
    const service = new JwtTokenService(options);
    const token = await service.issue('client-a');
    expect(token.expiresInSeconds).toBe(60);
    expect(await service.verify(token.value)).toBe('client-a');
  });

  it('rejects tokens signed with another secret', async () => {
    const other = new JwtTokenService({
      ...options,
      secret: 'another-secret-that-is-32-bytes-long!!',
    });
    const token = await other.issue('client-a');
    expect(await new JwtTokenService(options).verify(token.value)).toBeUndefined();
  });

  it('rejects expired tokens', async () => {
    const expired = new JwtTokenService({ ...options, ttlSeconds: -10 });
    const token = await expired.issue('client-a');
    expect(await new JwtTokenService(options).verify(token.value)).toBeUndefined();
  });

  it('rejects garbage', async () => {
    expect(await new JwtTokenService(options).verify('not.a.jwt')).toBeUndefined();
  });
});
