import {
  isPayoutState,
  isRequestStatus,
  type Account,
  type FailureReason,
  type PayoutState,
  type RequestStatus,
} from '@request-pipeline/domain';
import {
  withConnection,
  withTransaction,
  type Pool,
  type PoolClient,
} from '@request-pipeline/database';
import type {
  OutboxEvent,
  Payout,
  PayoutStore,
  PayoutTransaction,
  StoredRequest,
} from '../../../application/ports.js';

/** Recorded on outbox events, so consumers know which service produced them. */
const EVENT_SOURCE = 'request-pipeline/worker';

interface PayoutRow {
  request_id: string;
  account_id: string;
  amount: string;
  currency: string;
  destination: string;
  state: string;
  version: number;
}

/** pg returns bigint columns as strings: they can exceed Number.MAX_SAFE_INTEGER in general. */
function toSafeNumber(value: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new Error(`Amount ${value} is not a safe integer`);
  }
  return number;
}

function toPayout(row: PayoutRow): Payout {
  if (!isPayoutState(row.state)) {
    throw new Error(`Unknown payout state in database: ${row.state}`);
  }
  return {
    requestId: row.request_id,
    accountId: row.account_id,
    amount: toSafeNumber(row.amount),
    currency: row.currency,
    destination: row.destination,
    state: row.state,
    version: row.version,
  };
}

/**
 * Transactions run at PostgreSQL's default isolation level, READ COMMITTED. Each statement sees data
 * committed before it started; correctness under concurrency comes from row locks (`FOR UPDATE`),
 * atomic updates (`SET x = x - $1`) and version checks, not from a stricter level. See ADR 0012.
 */
export class PgPayoutStore implements PayoutStore {
  constructor(private readonly pool: Pool) {}

  inTransaction<T>(work: (tx: PayoutTransaction) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, (client) => work(new PgPayoutTransaction(client)));
  }

  findPayout(requestId: string): Promise<Payout | undefined> {
    return withConnection(this.pool, async (client) => {
      const result = await client.query<PayoutRow>(
        `SELECT request_id, account_id, amount, currency, destination, state, version
         FROM payouts WHERE request_id = $1`,
        [requestId],
      );
      const row = result.rows[0];
      return row && toPayout(row);
    });
  }
}

interface RequestRow {
  id: string;
  client_id: string;
  type: string;
  payload: unknown;
  status: string;
}

interface AccountRow {
  id: string;
  client_id: string;
  currency: string;
  balance: string;
  reserved: string;
}

class PgPayoutTransaction implements PayoutTransaction {
  constructor(private readonly client: PoolClient) {}

  async claimMessage(consumer: string, messageId: string): Promise<boolean> {
    // A concurrent transaction inserting the same key makes this wait on the primary key until it
    // commits (then: conflict, false) or rolls back (then: inserted, true).
    const result = await this.client.query(
      `INSERT INTO inbox_messages (consumer, message_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [consumer, messageId],
    );
    return result.rowCount === 1;
  }

  async findRequest(requestId: string): Promise<StoredRequest | undefined> {
    const result = await this.client.query<RequestRow>(
      'SELECT id, client_id, type, payload, status FROM requests WHERE id = $1',
      [requestId],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    if (!isRequestStatus(row.status)) {
      throw new Error(`Unknown request status in database: ${row.status}`);
    }
    return {
      id: row.id,
      clientId: row.client_id,
      type: row.type,
      payload: row.payload,
      status: row.status,
    };
  }

  async lockAccount(accountId: string): Promise<Account | undefined> {
    // FOR UPDATE: other transactions locking the same row wait here until this one ends, so the
    // balance read below cannot change before our own update.
    const result = await this.client.query<AccountRow>(
      `SELECT id, client_id, currency, balance, reserved FROM accounts
       WHERE id = $1 FOR UPDATE`,
      [accountId],
    );
    const row = result.rows[0];
    return (
      row && {
        id: row.id,
        clientId: row.client_id,
        currency: row.currency,
        balance: toSafeNumber(row.balance),
        reserved: toSafeNumber(row.reserved),
      }
    );
  }

  async holdFunds(accountId: string, amount: number): Promise<void> {
    await this.updateAccount('reserved = reserved + $2', accountId, amount);
  }

  async captureFunds(accountId: string, amount: number): Promise<void> {
    await this.updateAccount('balance = balance - $2, reserved = reserved - $2', accountId, amount);
  }

  async releaseFunds(accountId: string, amount: number): Promise<void> {
    await this.updateAccount('reserved = reserved - $2', accountId, amount);
  }

  private async updateAccount(set: string, accountId: string, amount: number): Promise<void> {
    // Relative updates (x = x - $2) read the latest committed value under the row lock, so they
    // never lose a concurrent update the way "read, compute, write back" would.
    const result = await this.client.query(
      `UPDATE accounts SET ${set}, updated_at = now() WHERE id = $1`,
      [accountId, amount],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Account ${accountId} not found`);
    }
  }

  async insertPayout(payout: Omit<Payout, 'state' | 'version'>): Promise<void> {
    await this.client.query(
      `INSERT INTO payouts (request_id, account_id, amount, currency, destination, state)
       VALUES ($1, $2, $3, $4, $5, 'reserved')`,
      [payout.requestId, payout.accountId, payout.amount, payout.currency, payout.destination],
    );
  }

  async settlePayout(
    requestId: string,
    expectedVersion: number,
    state: Exclude<PayoutState, 'reserved'>,
    providerReference: string | undefined,
  ): Promise<boolean> {
    // Compare-and-set: matches no row if anyone updated the payout since we read `expectedVersion`.
    const result = await this.client.query(
      `UPDATE payouts
       SET state = $3, provider_reference = $4, version = version + 1, updated_at = now()
       WHERE request_id = $1 AND version = $2`,
      [requestId, expectedVersion, state, providerReference ?? null],
    );
    return result.rowCount === 1;
  }

  async setRequestStatus(
    requestId: string,
    status: RequestStatus,
    failureReason?: FailureReason,
  ): Promise<void> {
    await this.client.query(
      `UPDATE requests SET status = $2, failure_reason = $3, updated_at = now() WHERE id = $1`,
      [requestId, status, failureReason ?? null],
    );
  }

  async addOutboxEvent(event: OutboxEvent): Promise<void> {
    await this.client.query(
      `INSERT INTO outbox_events (id, aggregate_id, type, source, payload)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        event.id,
        event.requestId,
        event.type,
        EVENT_SOURCE,
        JSON.stringify({ requestId: event.requestId }),
      ],
    );
  }
}
