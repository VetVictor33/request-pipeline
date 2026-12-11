import { describe, expect, it } from 'vitest';
import { retryCount } from './headers.js';
import { withJitter } from './rabbitmq-consumer.js';

describe('withJitter', () => {
  it('spreads a delay by at most the ratio', () => {
    expect(withJitter(1000, 0.2, () => 0)).toBe(800);
    expect(withJitter(1000, 0.2, () => 1)).toBe(1200);
    expect(withJitter(1000, 0.2, () => 0.5)).toBe(1000);
  });

  it('never returns a negative delay', () => {
    expect(withJitter(10, 2, () => 0)).toBe(0);
  });
});

describe('retryCount', () => {
  it('reads a positive integer header and defaults to 0', () => {
    expect(retryCount({ 'x-retry-count': 2 })).toBe(2);
    expect(retryCount({ 'x-retry-count': 'two' })).toBe(0);
    expect(retryCount(undefined)).toBe(0);
  });
});
