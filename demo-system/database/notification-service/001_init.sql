-- notification-service owns this schema exclusively.

CREATE TABLE notifications (
    notification_id UUID PRIMARY KEY,
    order_id UUID NOT NULL,
    customer_id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('ORDER_CONFIRMED', 'ORDER_FAILED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_order_id ON notifications (order_id);

-- Inbox: notification-service consumes OrderConfirmed.v1 / OrderFailed.v1.
-- The unique constraint on event_id is what makes duplicate delivery
-- record only one notification per event. notification-service publishes
-- nothing further, so it has no outbox table.
CREATE TABLE processed_events (
    event_id UUID PRIMARY KEY,
    event_type TEXT NOT NULL,
    consumer_name TEXT NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
