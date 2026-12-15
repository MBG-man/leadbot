-- Additive support for public website lead intake.
-- Existing companies and leads are preserved.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS public_intake_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS public_intake_origins TEXT[] NOT NULL DEFAULT '{}';

CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_public_intake_token_hash
  ON companies(public_intake_token_hash)
  WHERE public_intake_token_hash IS NOT NULL;

ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS metadata JSONB;
