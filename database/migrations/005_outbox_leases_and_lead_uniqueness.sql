-- Additive hardening for transactional outbox concurrency and deduplication.
ALTER TABLE webhook_event_outbox
  ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS locked_by TEXT,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_event_outbox_lead_created
  ON webhook_event_outbox (lead_id)
  WHERE event_type = 'lead.created' AND lead_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_webhook_event_outbox_claimable
  ON webhook_event_outbox (status, next_attempt_at, locked_until, created_at);
