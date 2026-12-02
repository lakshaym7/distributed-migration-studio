-- user-service owns this schema exclusively. No other service may query
-- these tables directly — cross-service access goes through the REST API
-- or the UserCreated.v1 event.

CREATE TABLE users (
    user_id UUID PRIMARY KEY,
    customer_id UUID NOT NULL UNIQUE,
    name TEXT NOT NULL CHECK (length(name) > 0),
    email TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Transactional outbox: a business change and its outbox row commit in the
-- same transaction. See demo-system/README.md for the full at-least-once
-- publication contract this table implements.
CREATE TABLE outbox_events (
    id UUID PRIMARY KEY,
    aggregate_id UUID NOT NULL,
    event_type TEXT NOT NULL,
    event_version INTEGER NOT NULL,
    payload JSONB NOT NULL,
    correlation_id TEXT NOT NULL,
    causation_id TEXT,
    traceparent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
);

-- Publisher polls this; unpublished rows first, oldest first.
CREATE INDEX idx_outbox_events_unpublished ON outbox_events (created_at) WHERE published_at IS NULL;

-- user-service consumes nothing (it owns identity data and is only ever
-- upstream), so it has no inbox/processed_events table.
