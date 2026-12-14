-- Up Migration

-- Every change below only adds: code from the previous release keeps working against this schema,
-- so it can be applied before the new code is deployed (expand phase, see ADR 0015).

CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  client_id text NOT NULL REFERENCES clients (id),
  currency char(3) NOT NULL,
  -- Minor units. The checks are the last line of defense: even buggy code cannot overdraw.
  balance bigint NOT NULL CHECK (balance >= 0),
  reserved bigint NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= balance),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One row per payout saga, keyed by the request that started it.
CREATE TABLE payouts (
  request_id uuid PRIMARY KEY REFERENCES requests (id),
  account_id uuid NOT NULL REFERENCES accounts (id),
  amount bigint NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL,
  destination text NOT NULL,
  state text NOT NULL CHECK (state IN ('reserved', 'completed', 'compensated')),
  provider_reference text,
  -- Optimistic locking: every update checks and bumps it.
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payouts_account_id_idx ON payouts (account_id);

-- Idempotent consumer: a message id is stored in the same transaction as its effects.
CREATE TABLE inbox_messages (
  consumer text NOT NULL,
  message_id text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, message_id)
);

ALTER TABLE requests ADD COLUMN failure_reason text;

-- The worker now writes outbox events too. The default keeps the API's inserts unchanged; with a
-- constant default PostgreSQL adds the column without rewriting the table.
ALTER TABLE outbox_events ADD COLUMN source text NOT NULL DEFAULT 'request-pipeline/api';

-- Down Migration

ALTER TABLE outbox_events DROP COLUMN source;
ALTER TABLE requests DROP COLUMN failure_reason;
DROP TABLE inbox_messages;
DROP TABLE payouts;
DROP TABLE accounts;
