import { describe, expect, it } from 'vitest';
import { refuseReservation, type Account, type PayoutPayload } from './payout.js';

const account: Account = {
  id: '01900000-0000-7000-8000-00000000000a',
  clientId: 'client-a',
  currency: 'BRL',
  balance: 1000,
  reserved: 300,
};

const payout: PayoutPayload = {
  accountId: account.id,
  amount: 700,
  currency: 'BRL',
  destination: 'pix:someone@example.com',
};

describe('refuseReservation', () => {
  it('accepts a payout that fits the available balance (balance minus reserved)', () => {
    expect(refuseReservation(account, 'client-a', payout)).toBeUndefined();
  });

  it('refuses a payout above the available balance', () => {
    expect(refuseReservation(account, 'client-a', { ...payout, amount: 701 })).toBe(
      'insufficient_funds',
    );
  });

  it('refuses a currency that differs from the account', () => {
    expect(refuseReservation(account, 'client-a', { ...payout, currency: 'USD' })).toBe(
      'currency_mismatch',
    );
  });

  it('reports a missing account and an account of another client the same way', () => {
    expect(refuseReservation(undefined, 'client-a', payout)).toBe('account_not_found');
    expect(refuseReservation(account, 'client-b', payout)).toBe('account_not_found');
  });
});
