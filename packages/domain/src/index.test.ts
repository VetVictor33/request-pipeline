import { describe, expect, it } from 'vitest';
import { isRequestStatus } from './index.js';

describe('isRequestStatus', () => {
  it('accepts a known status', () => {
    expect(isRequestStatus('processing')).toBe(true);
  });

  it('rejects an unknown status', () => {
    expect(isRequestStatus('lost')).toBe(false);
  });
});
