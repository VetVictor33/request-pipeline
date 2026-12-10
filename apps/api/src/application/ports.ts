import type { IngestedRequest, RequestReceivedEvent } from '@request-pipeline/domain';

/** Body of the 202 response stored with an idempotency key, replayed when the key is sent again. */
export interface StoredResponse {
  readonly requestId: string;
  readonly status: 'received';
}

export interface IdempotencyRecord {
  readonly requestHash: string;
  readonly response: StoredResponse;
}

export type NewRequest = Omit<IngestedRequest, 'status' | 'createdAt' | 'updatedAt'>;

/** Writes that must commit or roll back together. */
export interface IngestionTransaction {
  /**
   * Claims an idempotency key for this client. Returns `undefined` if the key was free and is now
   * claimed, or the existing record if it was already used. A concurrent claim of the same key waits
   * until the first transaction finishes.
   */
  claimIdempotencyKey(
    clientId: string,
    key: string,
    requestHash: string,
    response: StoredResponse,
  ): Promise<IdempotencyRecord | undefined>;
  insertRequest(request: NewRequest): Promise<void>;
  addOutboxEvent(event: RequestReceivedEvent): Promise<void>;
}

export interface IngestionStore {
  inTransaction<T>(work: (tx: IngestionTransaction) => Promise<T>): Promise<T>;
}

export interface RequestReader {
  findById(id: string, clientId: string): Promise<IngestedRequest | undefined>;
}

export interface Client {
  readonly id: string;
  readonly name: string;
  readonly secretHash: string;
}

export interface ClientRepository {
  findById(id: string): Promise<Client | undefined>;
  insert(client: Client): Promise<void>;
}

export interface SecretHasher {
  hash(secret: string): Promise<string>;
  verify(secret: string, hash: string): Promise<boolean>;
}

export interface AccessToken {
  readonly value: string;
  readonly expiresInSeconds: number;
}

export interface TokenService {
  issue(clientId: string): Promise<AccessToken>;
  /** Returns the client id the token was issued to, or `undefined` if the token is not valid. */
  verify(token: string): Promise<string | undefined>;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface RateLimiter {
  consume(key: string): Promise<RateLimitDecision>;
}

export interface CapacityProbe {
  /** True when the service should shed load instead of accepting more work. */
  isOverloaded(): boolean;
}
