import type { IngestedRequest, RequestReceivedEvent } from '@request-pipeline/domain';
import type {
  IdempotencyRecord,
  IngestionStore,
  IngestionTransaction,
  NewRequest,
  RequestReader,
  StoredResponse,
} from '../ports.js';

/** Test double: applies a transaction's writes only if its work resolves. */
export class InMemoryIngestionStore implements IngestionStore, RequestReader {
  readonly requests = new Map<string, IngestedRequest>();
  readonly outbox: RequestReceivedEvent[] = [];
  readonly idempotency = new Map<string, IdempotencyRecord>();

  async inTransaction<T>(work: (tx: IngestionTransaction) => Promise<T>): Promise<T> {
    const staged = {
      requests: [] as NewRequest[],
      outbox: [] as RequestReceivedEvent[],
      keys: new Map<string, IdempotencyRecord>(),
    };
    const tx: IngestionTransaction = {
      claimIdempotencyKey: (
        clientId: string,
        key: string,
        requestHash: string,
        response: StoredResponse,
      ) => {
        const id = `${clientId}:${key}`;
        const existing = this.idempotency.get(id) ?? staged.keys.get(id);
        if (!existing) staged.keys.set(id, { requestHash, response });
        return Promise.resolve(existing);
      },
      insertRequest: (request: NewRequest) => {
        staged.requests.push(request);
        return Promise.resolve();
      },
      addOutboxEvent: (event: RequestReceivedEvent) => {
        staged.outbox.push(event);
        return Promise.resolve();
      },
    };
    const result = await work(tx);
    const now = new Date();
    for (const request of staged.requests) {
      this.requests.set(request.id, {
        ...request,
        status: 'received',
        createdAt: now,
        updatedAt: now,
      });
    }
    this.outbox.push(...staged.outbox);
    for (const [id, record] of staged.keys) this.idempotency.set(id, record);
    return result;
  }

  findById(id: string, clientId: string): Promise<IngestedRequest | undefined> {
    const request = this.requests.get(id);
    return Promise.resolve(request?.clientId === clientId ? request : undefined);
  }
}
