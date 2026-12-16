-- Phase 6E: Private Universal ICS Calendar Subscription Feed Tokens
-- Allows staff (Spaceship, Apple Calendar, Outlook, or Google "Add by URL")
-- to subscribe to authorized court dates and consultations with rotatable tokens.

CREATE TABLE IF NOT EXISTS public.calendar_feed_tokens (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_encrypted text NOT NULL CHECK (token_encrypted LIKE 'v1:%'),
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz NOT NULL DEFAULT now(),
  last_accessed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_calendar_feed_tokens_hash
  ON public.calendar_feed_tokens(token_hash);

ALTER TABLE public.calendar_feed_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.calendar_feed_tokens FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
