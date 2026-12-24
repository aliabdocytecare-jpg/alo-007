-- 20261224000001_intl_consultant_description_and_storage.sql
-- Additive, idempotent migration for International Consultant Management:
-- 1. Adds nullable professional biography column (description) to international_specialists.
-- 2. Adds case-insensitive index on email for faster lookup/dedupe checks.
-- 3. Provisions public-read Storage bucket 'international-consultant-photos'
--    (writes/deletes restricted to backend service_role; no anon/authenticated write policies).
--
-- Review and apply manually when approved for the target environment.
-- Does NOT modify or delete any existing consultant records.

ALTER TABLE international_specialists
  ADD COLUMN IF NOT EXISTS description text;

CREATE INDEX IF NOT EXISTS intl_spec_email_lower_idx
  ON international_specialists (lower(email))
  WHERE email IS NOT NULL;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'international-consultant-photos',
  'international-consultant-photos',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO NOTHING;
