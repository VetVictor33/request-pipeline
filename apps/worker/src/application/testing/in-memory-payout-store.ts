import type { Account, FailureReason, RequestStatus } from '@request-pipeline/domain';
import type {
  OutboxEvent,
  Payout,
  PayoutStore,
  PayoutTransaction,
  StoredRequest,
} from '../ports.js';

interface State {
  inbox: Set<string>;
  requests: Map<string, StoredRequest & { failureReason?: FailureReason }>;
  accounts: Map<string, Account>;
  payouts: Map<string, Payout>;
  outbox: OutboxEvent[];
}

/**
 * Test double: a transaction works on a copy of the state, which replaces the state only if the work
 * resolves. Not safe for concurrent transactions; the integration tests cover concurrency.
 */
export class InMemoryPayoutStore implements PayoutStore {
  state: State = {
    inbox: new Set(),
    requests: new Map(),
    accounts: new Map(),
    payouts: new Map(),
    outbox: [],
  };

  async inTransaction<T>(work: (tx: PayoutTransaction) => Promise<T>): Promise<T> {
    const draft = structuredClone(this.state);
    const result = await work(new InMemoryTransaction(draft));
    this.state = draft;
    return result;
  }

  findPayout(requestId: string): Promise<Payout | undefined> {
    return Promise.resolve(this.state.payouts.get(requestId));
  }
}

class InMemoryTransaction implements PayoutTransaction {
  constructor(private readonly state: State) {}

  claimMessage(consumer: string, messageId: string): Promise<boolean> {
    const key = `${consumer}:${messageId}`;
    if (this.state.inbox.has(key)) return Promise.resolve(false);
    this.state.inbox.add(key);
    return Promise.resolve(true);
  }

  findRequest(requestId: string): Promise<StoredRequest | undefined> {
    return Promise.resolve(this.state.requests.get(requestId));
  }

  lockAccount(accountId: string): Promise<Account | undefined> {
    return Promise.resolve(this.state.accounts.get(accountId));
  }

  holdFunds(accountId: string, amount: number): Promise<void> {
    return this.changeAccount(accountId, (a) => ({ ...a, reserved: a.reserved + amount }));
  }

  captureFunds(accountId: string, amount: number): Promise<void> {
    return this.changeAccount(accountId, (a) => ({
      ...a,
      balance: a.balance - amount,
      reserved: a.reserved - amount,
    }));
  }

  releaseFunds(accountId: string, amount: number): Promise<void> {
    return this.changeAccount(accountId, (a) => ({ ...a, reserved: a.reserved - amount }));
  }

  private changeAccount(accountId: string, change: (account: Account) => Account): Promise<void> {
    const account = this.state.accounts.get(accountId);
    if (!account) return Promise.reject(new Error(`Account ${accountId} not found`));
    this.state.accounts.set(accountId, change(account));
    return Promise.resolve();
  }

  insertPayout(payout: Omit<Payout, 'state' | 'version'>): Promise<void> {
    this.state.payouts.set(payout.requestId, { ...payout, state: 'reserved', version: 1 });
    return Promise.resolve();
  }

  settlePayout(
    requestId: string,
    expectedVersion: number,
    state: Payout['state'],
  ): Promise<boolean> {
    const payout = this.state.payouts.get(requestId);
    if (payout?.version !== expectedVersion) return Promise.resolve(false);
    this.state.payouts.set(requestId, { ...payout, state, version: payout.version + 1 });
    return Promise.resolve(true);
  }

  setRequestStatus(
    requestId: string,
    status: RequestStatus,
    failureReason?: FailureReason,
  ): Promise<void> {
    const request = this.state.requests.get(requestId);
    if (request) {
      this.state.requests.set(requestId, {
        ...request,
        status,
        ...(failureReason && { failureReason }),
      });
    }
    return Promise.resolve();
  }

  addOutboxEvent(event: OutboxEvent): Promise<void> {
    this.state.outbox.push(event);
    return Promise.resolve();
  }
}
