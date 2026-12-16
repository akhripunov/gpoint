# User Referral Stage B — migration risk

Status: LOCAL_ONLY. Production migration and Stage C activation require separate OWNER release authorization.

## Scope

`packages/db/prisma/migrations/20261216190000_user_referral_access/migration.sql`
creates five empty tables, indexes, foreign keys, checks and an append-only ledger trigger. The additive 20261216200000_referral_exchange_intent migration adds an identifier-only recovery queue with a cascading user relation. No existing rows are backfilled or rewritten. Existing users retain access; production flags fail closed and Stage B cannot enforce production access. The migration checksum is bound to the exact candidate during release review.

## Rehearsal and gates

Rehearse the full migration history and concurrent referral/ledger integration against disposable PostgreSQL 16. Before a production apply, verify the live Prisma history and checksums, target head and candidate digest, exact pending migration list, database identity and backup/restore readiness. Require normal Native First migration preflight and validated backup. Stop on any drift, unexpected pending migration, lock timeout or failed backup. No production database was accessed for Stage B.

## Rollback

Application rollback leaves additive tables in place with all flags off. Do not delete ledger entries or drop tables containing data. If schema rollback is needed, require an independently reviewed recovery plan and validated backup; restore only under the canonical incident procedure. Verify old application compatibility and runtime health.

## Capacity estimate

No provider tariff was changed or verified. For a 72-hour grant, at 1, 5 or 20 exchanges per hour there are 72, 360 or 1,440 exchanges. With illustrative 1,000 input and 400 output tokens per exchange and hypothetical prices of $1/M input and $4/M output, costs are $0.19, $0.94 and $3.74 respectively. The same estimate applies to a 72-hour referral reward. Actual cost depends on model routing, context, caching, token usage and existing provider limits. Use measured usage and current contracted tariffs for budgeting. Existing chat send rate limit is 30 per minute per user; no new daily limit is introduced.

## Account deletion and recovery

The referral and entitlement relations restrict hard deletion of referenced users, consistent with the existing gift financial journal's restricted ownership. The ledger is append-only. No application account-deletion endpoint was found in the current API. A future erasure workflow must explicitly resolve retention and pseudonymization before activation; deleting users directly is not supported. The integration test verifies the restriction and ledger preservation.

The recovery queue stores request, session and identity identifiers, never message text. Recovery queries the existing Eros history and requires an exact client message ID followed by an assistant response. Missing or ambiguous history is not rewarded. The queue is removed after successful processing; unresolved entries are retried. Eros history retention and client ID availability are prerequisites for recovery.
