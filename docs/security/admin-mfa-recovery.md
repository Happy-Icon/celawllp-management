# Administrator MFA recovery

This procedure supports the firm-selected out-of-band recovery path. It does not create an application-level MFA bypass. Until the firm names and trains authorized recovery operators and approves independent identity checks, administrator MFA recovery is **not operationally ready for production**.

## Recovery procedure

1. Open a restricted firm support case. Verify the administrator using at least two independent, pre-registered identity checks; do not rely on the request email, the lost authenticator, or information supplied only in the request.
2. A recovery operator using an individually assigned, separately protected Supabase project-owner account confirms the administrator's Auth user ID. Set `profiles.admin_mfa_recovery_pending = true` and `profiles.admin_mfa_verified_after = clock_timestamp()` for that user before changing any factor; verify exactly one active profile was updated. This database lock blocks admin operations immediately and rejects AAL2 tokens issued before the recovery timestamp.
3. Revoke the user's existing refresh sessions through the current provider-supported global sign-out procedure, then remove only the lost TOTP factor using the current Supabase Auth Admin MFA factor-deletion procedure. Supabase notes that already-issued access JWTs remain valid until expiry after sign-out; the database recovery lock and token-issue-time check keep those old JWTs from restoring admin access.
4. Have the administrator sign in with their verified email OTP, enroll a replacement authenticator, and complete a successful code challenge. The portal's recovery gate calls `complete_admin_mfa_recovery()` only for a fresh `aal2` token issued after the recovery timestamp; the RPC then clears the lock and records the recovery event. If the token was issued in the same second as the lock, wait briefly and challenge a new code or sign in again.
5. Confirm the administrator can access the portal only after the recovery gate completes and a fresh `aal2` session is established. Record the support-case identifier, verifier/operator identities, timestamps, affected Auth user ID, and outcome in the firm's restricted recovery record. Never record the OTP, TOTP seed/QR, access token, refresh token, or service-role key.

If the identity checks fail, the operator cannot positively identify the correct factor, or the provider's supported recovery interface is unavailable, stop and escalate through the firm's approved incident process. Leave the recovery lock in place. Do not delete the Auth account, alter the user's database role, manually clear the lock, or weaken the `aal2` check as a workaround.

## Release prerequisites

- Name recovery operators and document their access review and separation from ordinary portal accounts.
- Approve the independent identity checks and restricted support-record location.
- Rehearse the full recovery and verify that lost-factor sessions cannot access administrator operations before a new factor is verified.
- Confirm the current provider procedure and account/project permissions against the deployed Supabase Auth version before use.

## Provider references

- [Supabase JavaScript Auth Admin MFA factor deletion](https://supabase.com/docs/reference/javascript/auth-admin-deletefactor)
- [Supabase JavaScript Auth sign-out](https://supabase.com/docs/reference/javascript/auth-signout)