-- Additive migration: preserves all existing companies and business records.
-- Existing companies will need a key issued using: npm run issue-key -- COMPANY_UUID

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS api_key_hash TEXT,
  ADD COLUMN IF NOT EXISTS api_key_prefix VARCHAR(26);

CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_api_key_hash
  ON companies(api_key_hash)
  WHERE api_key_hash IS NOT NULL;
