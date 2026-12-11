-- Up Migration

CREATE TABLE clients (
  id text PRIMARY KEY,
  name text NOT NULL,
  secret_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE requests (
  id uuid PRIMARY KEY,
  client_id text NOT NULL REFERENCES clients (id),
  type text NOT NULL,
  payload jsonb NOT NULL,
  callback_url text NOT NULL,
  status text NOT NULL CHECK (status IN ('received', 'processing', 'completed', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Written in the same transaction as the request; published by the relay (Phase 2).
CREATE TABLE outbox_events (
  id uuid PRIMARY KEY,
  aggregate_id uuid NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
  client_id text NOT NULL REFERENCES clients (id),
  key text NOT NULL,
  request_hash text NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, key)
);

-- Down Migration

DROP TABLE idempotency_keys;
DROP TABLE outbox_events;
DROP TABLE requests;
DROP TABLE clients;
