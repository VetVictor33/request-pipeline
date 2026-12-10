import { describe, expect, it } from 'vitest';
import { canonicalJson, requestHash } from './request-hash.js';

describe('requestHash', () => {
  it('ignores object key order at every level', () => {
    const a = { type: 't', payload: { b: 1, a: { y: [1, { d: 2, c: 3 }], x: null } } };
    const b = { payload: { a: { x: null, y: [1, { c: 3, d: 2 }] }, b: 1 }, type: 't' };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(requestHash(a)).toBe(requestHash(b));
  });

  it('keeps array order significant', () => {
    expect(requestHash({ items: [1, 2] })).not.toBe(requestHash({ items: [2, 1] }));
  });
});
