-- Up Migration

-- Set by the relay once the broker confirms the event.
ALTER TABLE outbox_events ADD COLUMN published_at timestamptz;

-- The relay and the backlog check only look at unpublished events.
CREATE INDEX outbox_events_unpublished_idx ON outbox_events (created_at)
  WHERE published_at IS NULL;

-- Event types are now versioned; events written before carry version 1.
UPDATE outbox_events SET type = 'request.received.v1' WHERE type = 'request.received';

-- Down Migration

UPDATE outbox_events SET type = 'request.received' WHERE type = 'request.received.v1';
DROP INDEX outbox_events_unpublished_idx;
ALTER TABLE outbox_events DROP COLUMN published_at;
