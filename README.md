# C & E Law LLP — Practice Management System (`app.celawllp.com`)

Internal practice management system, consultation intake hub, and website CMS for **C & E Law LLP Advocates** (Diani Beach, Kenya).

## Stack
- **Frontend**: React 19, TanStack Start, TanStack Router, TanStack Query, Tailwind CSS v4, shadcn/ui
- **Backend**: Self-owned Supabase Cloud (Postgres, RLS, Auth, Storage, Edge Functions, `pg_cron`)
- **Security**: Invite-only `@celawllp.com` authentication, Cloudflare Turnstile server-side CAPTCHA verification, full row-level security, and immutable audit logging
- **Email**: Resend (`celawllp.com`) via server-side Supabase Edge Functions
- **Hosting**: Vercel (Nitro Vercel preset)

## Local Development
```bash
cp .env.example .env
pnpm install
pnpm dev
```

## Quality Checks
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Database Migrations & Edge Functions
All database migrations, seed files, and Edge Functions live in `supabase/`:
- `supabase/migrations/` — Consolidated greenfield schema, RLS policies, triggers, RPCs, and storage buckets
- `supabase/seed.sql` — Starter `app_settings` and public website CMS defaults
- `supabase/functions/` — `submit-consultation`, `send-email`, and `send-reminders`
