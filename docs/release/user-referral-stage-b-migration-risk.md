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

## OWNER-approved disabled infrastructure release (2026-12-16)

OWNER instruction: «В общем, проверяй всё и выкатывай.» This authorizes the reviewed Stage B candidate 344f3727c3430a6f589e8a90b78bf7ea542f95e4 and the exact two additive migrations, with test-only isolation, production attribution, rewards, trial tracking, enforcement and payments remaining disabled. No Stage C activation is authorized.

Verified main and Mini App baseline: 4a7ffe5e5479bd96f822e99e5199206f4c586773 (successful release 49718302012). Live Core source 82170c10d288e5aeb146f159e6087de628fa8487; Eros 2f2d08e251024141dfdf0805198a1fbc03e270e9. Read-only production inspection: 34 completed Prisma migrations, no unfinished migrations, head 20261215120000_gifts_tips_test_ledger (5e2dc8a19081fc479aa01641ce0603507ae9d6b2d4b4543f4097795d8939d50f), NODE_ENV=production, Stars test mode disabled.

Exact migration checksums:
- 20261216190000_user_referral_access: 006cd3f962a9fc5f2304de9b1170a54da46121b391e2f31f993ef2f3c0d07802
- 20261216200000_referral_exchange_intent: 1ad168069c48f12130c12c1b04bd0b688800796bba2a84cce34a704bac473bc5

Six empty tables, no existing row rewrites. Foreign keys acquire locks on referenced tables. Keep existing migration history unchanged. Canonical migration preflight, fresh encrypted backup and verified restore, exact pending inventory, post-apply checksums and runtime verification remain mandatory. No bypass or manual DDL. Stop on failure or uncertain apply. Known baseline integration failures in Stars test invoice and ME-86 test creator ID are recorded in ME-92; not repaired as part of this release. Eros history correlation/retention, account erasure policy and actual cost limits remain activation prerequisites. Separate the isolated signed referral browser test from the ordinary acceptance suite, retaining all assertions and the dedicated configuration.


## Release admission recovery (2026-12-16)

Run 49851337165 stopped in both Tests jobs at the event/path admission gate (exit 2); Build and Deploy were skipped. The single unrecognized path was playwright.user-referral-stage-b.config.ts. OWNER explicitly requested correcting the failure and releasing again. Admit only this exact test configuration as a non-runtime test input, in both push and cumulative component classifiers. Unknown root paths continue to block; no change to migration approval, actor, backup, runtime or deployment guards. Verify the failed event path set and cumulative live component baselines before publishing the replacement. No production mutation occurred in the failed run.
