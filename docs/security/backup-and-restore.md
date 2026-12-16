# Database Backup, Encryption & Restore Drill Guide

## Recovery Objectives & Retention
- **Schedule:** Nightly at `23:00 UTC` (`02:00 EAT` Nairobi time) via `.github/workflows/backup-database.yml`.
- **Target RPO (Recovery Point Objective):** ≤ 24 hours via nightly automated dumps (plus Supabase PITR where enabled).
- **Target RTO (Recovery Time Objective):** ≤ 60 minutes to restore into an isolated Postgres / Supabase database.
- **Retention:** Encrypted backup artifacts are retained for 30 days in private workflow storage (or pushed to encrypted S3/R2 bucket if configured).
- **Encryption:** `AES-256-CBC` with PBKDF2 key derivation (`openssl enc -aes-256-cbc -pbkdf2 -salt`). Unencrypted `.dump` files are immediately deleted after encryption and never uploaded.

## Required GitHub Actions Secrets
1. `MANAGEMENT_BACKUP_DATABASE_URL`: Read-only or privileged Postgres connection string used exclusively inside CI backup runners.
2. `BACKUP_ENCRYPTION_KEY`: High-entropy passphrase (>= 32 characters) stored separately in the firm password vault / GitHub Secrets.
3. **Never reuse** `PII_ENCRYPTION_KEY` or `GOOGLE_TOKEN_ENCRYPTION_KEY` as `BACKUP_ENCRYPTION_KEY` — keeping backup encryption separate ensures database dumps remain dual-protected at rest.

## Restore Drill Procedure (Recommended Monthly)
1. Download the encrypted artifact (`celaw-lfms-<timestamp>.dump.enc`) and set `BACKUP_ENCRYPTION_KEY` in a clean local/staging terminal.
2. Verify archive integrity without touching production:
   ```bash
   BACKUP_ENCRYPTION_KEY="..." node scripts/verify-backup-restore.mjs path/to/celaw-lfms-20261216T230000Z.dump.enc
   ```
3. Decrypt and restore into a scratch / staging PostgreSQL 17 instance:
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 -in celaw-lfms-20261216T230000Z.dump.enc -out restore.dump -pass env:BACKUP_ENCRYPTION_KEY
   pg_restore --clean --if-exists --no-owner --no-acl --dbname="$STAGING_DATABASE_URL" restore.dump
   rm -f restore.dump
   ```
4. Execute `supabase test db` (or inspect `public.clients`, `management_private.financial_postings`, and `management_private.audit_events`) to confirm zero corruption and intact immutability triggers.
