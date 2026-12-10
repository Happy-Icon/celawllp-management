# Phase 1B staging database read

This is a staging-only foundation for the first protected identity read. The new server function is not connected to existing screens, and the migration, credentials, Vercel settings, and database have not been changed by this work.

## Fixed target and boundaries

- The Auth verifier and PostgreSQL URL parser are pinned in code to the management staging project reference `aasqioldkarkxwkbxeft`. `rjfrsssybrntbqndoerr` is shared with a live application and is explicitly rejected.
- A separate local rehearsal is permitted only with `MANAGEMENT_LOCAL_REHEARSAL=true`, a non-production `NODE_ENV`, the exact Supabase Auth URL `http://127.0.0.1:54321`, and a direct loopback PostgreSQL URL for `management_local_login`. This flag does not permit a remote host, alternate local URL, or production process.
- PostgreSQL connections must use the direct staging host `db.aasqioldkarkxwkbxeft.supabase.co`, database `postgres`, port `5432`, TLS `sslmode=verify-full`, and the restricted login name `management_staging_login`.
- The new migration creates `management_identity_owner` and `management_workspace_executor` as non-login roles without superuser or `BYPASSRLS`. It creates `management_staging_login` without `LOGIN` and without a password, then grants it only executor membership. The owner role is not a table owner and has column-limited reads protected by row-level policies.
- The read function returns only the caller's active name and allowed roles to the server. It denies pending, rejected, suspended, inactive, roleless and legacy-staff-only accounts. Administrator identity is withheld until a fresh, verified AAL2 claim is present and MFA recovery is not pending.
- Existing routes and direct Supabase access remain unchanged. This work does not authorize broad grant revocation or a production cutover.

## Administrator provisioning checklist

1. Reconfirm the Supabase project reference against both live deployments before applying anything. Do not use the shared project. The project reference, not its display name, is the isolation check.
2. Review `supabase/migrations/20261209190000_phase1b_workspace_identity.sql`. Applying it to staging is a separate administrator-approved environment change; it has not been applied by this implementation.
3. In the isolated staging database, provision the migration-created `management_staging_login` through the approved database administration process. Enable login and set a unique strong credential without adding a password to a migration, repository, chat, shell history, or build output. Preserve `INHERIT`; do not grant table access, ownership, `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION`, or `BYPASSRLS`.
4. In the **management app's Vercel staging environment only**, set server-side `SUPABASE_URL` to `https://aasqioldkarkxwkbxeft.supabase.co` and `MANAGEMENT_DATABASE_URL` to the restricted role's direct PostgreSQL connection. Use a server-only secret entry; never use a `VITE_` name or a service-role/database-owner credential. Do not place the URL in build arguments, client variables, logs, or support messages.
5. From an administrator-controlled environment that can securely access the Vercel staging values, run `pnpm check:management-db`. The check validates the pinned Auth and database targets, verified TLS URL, exact login, executor membership, function ownership, RLS bypass flags, and absence of direct profile/role table reads. It calls the identity function with a null actor only; it does not select user records and prints no connection details. A failed or unconfigured check must block the handler from returning identity.
6. Keep the staging endpoint and role disabled until the security review, migration test, and isolated staging verification pass. Any screen cutover remains the later coordinated maintenance-window decision; do not switch screens individually or change production permissions as rollback.

## Validation and known limits

- `src/lib/management-db-config.test.ts` exercises accepted and rejected synthetic connection targets and checks that errors do not echo credential or host values.
- `src/lib/workspace-identity.test.ts` covers actor mismatch, inactive and unapproved accounts, legacy staff exclusion, and fresh-AAL2/recovery behavior.
- `supabase/tests/phase1b_workspace_identity.test.sql` exercises the restricted SQL role and table-vs-function grants with synthetic identities.
- No live staging connection, migration, Vercel secret provisioning, grant change, production access, or screen cutover has been performed. The provisioning check must be run only after the staging administrator has applied the reviewed migration and securely provisioned the role.
- Local rehearsal requires an isolated local Supabase stack and a local-only password for the migration-created `management_local_login`; it must never be copied into Vercel or used against a hosted project.