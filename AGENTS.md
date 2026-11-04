<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Architecture rules
- All internal pages live under `src/routes/_authenticated/` (client-only gate, redirect to `/auth`); users are invited by admins via `src/lib/users.functions.ts`; during the build phase a temporary open "Create account" (`src/lib/dev-signup.functions.ts`, max 4 users, first becomes admin) lets the firm inspect progress — remove it in the final security pass.
- Permissions are enforced in the database: `is_firm_member()` gates all reads/writes, deletes require `has_role(admin)`; roles live only in `user_roles` — UI checks are cosmetic.
- Money is `numeric(14,2)`; charge status is maintained by triggers on `payment_allocations`, and overdue is derived in the `charge_balances` view — never compute status in the client.
- Dashboard numbers come from the `dashboard_stats()` SQL function; cards link to list routes via a `?filter=` search param.
- Format money/dates only via `src/lib/format.ts` (KSh, Africa/Nairobi).
- Payments are recorded only through the `record_charge_payment()` SQL function (one transaction, idempotent on request_id, optional target charge first, then oldest charges); evidence files live in the private `documents` bucket under `payments/` and are opened only via short-lived signed URLs — why: prevents duplicates, over-allocation and public exposure.
- Litigation fees use `charges.category`; attendance and filing charges are created by triggers from `court_attendances`\/`court_filings` (one charge per item), one instruction fee per matter (unique index), amount changes admin-only and never below paid — why: itemised, auditable billing with no double counting.
- New charges go through `src/components/app/charge-dialog.tsx` (client → matter type → matter → category); category lists per matter type live in `src/lib/charge-categories.ts` (land service categories are `land_*`); attendance/filing fees are billed by creating/updating the register row, never by inserting a charge directly — why: one charge per item, no cross-matter or duplicate billing.
- Statements are grouped per matter via `src/lib/statement.ts` (`buildStatement`): charges debit their matter, payments credit the matter of each allocated charge, unallocated credit stays account-level — why: consolidated totals always equal the sum of per-matter totals, never double counted.
