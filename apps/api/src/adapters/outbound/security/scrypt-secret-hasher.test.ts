import { describe, expect, it } from 'vitest';
import { ScryptSecretHasher } from './scrypt-secret-hasher.js';

describe('ScryptSecretHasher', () => {
  const hasher = new ScryptSecretHasher();

  it('verifies the right secret and rejects a wrong one', async () => {
    const hash = await hasher.hash('s3cret');
    expect(await hasher.verify('s3cret', hash)).toBe(true);
    expect(await hasher.verify('S3cret', hash)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hasher.hash('same')).not.toBe(await hasher.hash('same'));
  });

  it('rejects malformed stored hashes', async () => {
    expect(await hasher.verify('x', 'not-a-hash')).toBe(false);
  });
});
