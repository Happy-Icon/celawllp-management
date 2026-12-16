# Automated Court Reminder Scheduler (Phase 5)

The automated court reminder engine schedules and dispatches **15-day, 7-day, and 3-day** email reminders (at `08:00 EAT` on each milestone day) plus secretary operational notices without requiring any user to be logged in.

## How it works

1. **Database State Machine (`management_private.email_reminders`)**:
   - Triggered automatically inside `create_court_diary_event`, `record_court_attendance`, `reschedule_court_diary_event`, `cancel_court_diary_event`, and `decide_secretary_file_invite`.
   - Rescheduling or cancelling a court event automatically marks pending/retrying/failed reminders as `cancelled` and recalculates fresh 15d/7d/3d rows for the new date.
   - A partial unique index enforces zero duplicate deliveries per `(attendance_id, recipient_user_id, reminder_kind, court_scheduled_at)`.
2. **Background Worker (`supabase/functions/send-reminders`)**:
   - Claims batches via `public.claim_due_email_reminders` (`FOR UPDATE SKIP LOCKED`, `service_role` only).
   - Dispatches emails via Resend with `Idempotency-Key` and records every attempt in `management_private.email_reminder_attempts`.
   - Failed deliveries retry with exponential backoff (`15m → 30m → 60m → 120m → 240m`, up to 5 attempts) before entering `failed` status.
3. **Cron Trigger (`pg_cron` + `pg_net`)**:
   - Runs every 15 minutes (`*/15 * * * *`) as job `celawllp-send-reminders-15m`.

## Production Activation Checklist

1. Ensure `pg_cron`, `pg_net`, and `supabase_vault` extensions are enabled in Supabase Cloud.
2. Store these two Vault secrets in the Supabase SQL Editor (never commit values):
   ```sql
   SELECT vault.create_secret('https://<PROJECT_REF>.supabase.co', 'project_url');
   SELECT vault.create_secret('<INTERNAL_CRON_SECRET>', 'cron_secret');
   ```
3. Verify Edge Function secrets (`RESEND_API_KEY`, `EMAIL_FROM`, `INTERNAL_CRON_SECRET`, `MANAGEMENT_APP_URL`) are deployed in Supabase Edge Functions.
4. Confirm the `celawllp.com` domain is verified in Resend (`SPF`, `DKIM`, `DMARC`).
5. Verify active cron execution:
   ```sql
   SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname = 'celawllp-send-reminders-15m';
   SELECT status, return_message, start_time FROM cron.job_run_details ORDER BY start_time DESC LIMIT 10;
   ```
