-- Add structured consultant info_requests Q&A thread to case_reviews
alter table case_reviews
  add column if not exists info_requests jsonb not null default '[]'::jsonb;
