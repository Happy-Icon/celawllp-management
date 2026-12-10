-- ============================================================================
-- 0007: Google Calendar Integration (Encrypted OAuth, Diary Sync & Meet Links)
-- ============================================================================

-- 1. Server-only encrypted Google OAuth tokens & per-advocate diary calendar config
--    RLS is enabled with NO client policies so tokens are never readable from the browser.
CREATE TABLE IF NOT EXISTS public.google_calendar_connections (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  google_email text NOT NULL,
  calendar_id text NOT NULL,
  calendar_summary text NOT NULL DEFAULT 'C & E Law Diary',
  access_token_enc text NOT NULL,
  refresh_token_enc text NOT NULL,
  token_expires_at timestamptz NOT NULL,
  scope text NOT NULL DEFAULT '',
  sync_enabled boolean NOT NULL DEFAULT true,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS google_calendar_connections_touch ON public.google_calendar_connections;
CREATE TRIGGER google_calendar_connections_touch
  BEFORE UPDATE ON public.google_calendar_connections
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.google_calendar_connections ENABLE ROW LEVEL SECURITY;

-- 2. Short-lived server-only OAuth state nonces (prevents CSRF on OAuth callback)
CREATE TABLE IF NOT EXISTS public.google_oauth_states (
  state text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  return_to text NOT NULL DEFAULT '/settings',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_google_oauth_states_expires ON public.google_oauth_states(expires_at);

ALTER TABLE public.google_oauth_states ENABLE ROW LEVEL SECURITY;

-- 3. Synced portal entity -> Google Calendar event mapping (supports reassignments cleanly)
CREATE TABLE IF NOT EXISTS public.google_calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('court_attendance', 'consultation', 'reminder')),
  entity_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  google_calendar_id text NOT NULL,
  google_event_id text NOT NULL,
  google_meet_url text,
  include_client_invite boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_google_calendar_events_user ON public.google_calendar_events(user_id);

DROP TRIGGER IF EXISTS google_calendar_events_touch ON public.google_calendar_events;
CREATE TRIGGER google_calendar_events_touch
  BEFORE UPDATE ON public.google_calendar_events
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.google_calendar_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS google_calendar_events_select ON public.google_calendar_events;
CREATE POLICY google_calendar_events_select ON public.google_calendar_events
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_firm_wide_access(auth.uid()));

-- 4. Store optional Google Meet URL directly on consultations for display & email templates
ALTER TABLE public.consultations
  ADD COLUMN IF NOT EXISTS google_meet_url text;

-- 5. Refresh Supabase PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
