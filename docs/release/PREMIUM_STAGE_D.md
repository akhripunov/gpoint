# Premium & User Referral Stage D — local review

Status LOCAL_PENDING_RELEASE. No production activation, price, deployment or payment is authorized by this record. Production readiness remains subject to the blockers below.

## Contract and rollout

Production Telegram sessions require validated initData and are bound to the configured bot identity. Test credentials and production credentials are separate. Production requires `NODE_ENV=production`, `GPOINT_MONETIZATION_ENV=production`, a bot token and webhook secret. `GPOINT_MONETIZATION_SCOPE` accepts `shadow`, `pilot` or `all`. Pilot requires exact numeric IDs in `GPOINT_MONETIZATION_PILOT_IDS`. All requires `GPOINT_MONETIZATION_ALL_APPROVED=true`. All defaults are disabled.

Independent switches are `GPOINT_MONETIZATION_SHADOW`, `GPOINT_TRIAL_TRACKING`, `GPOINT_REFERRAL_AVAILABLE`, `GPOINT_REFERRAL_ATTRIBUTION`, `GPOINT_REFERRAL_REWARDS`, `GPOINT_PREMIUM_ENTITLEMENT`, `GPOINT_PREMIUM_PURCHASE`, `GPOINT_PREMIUM_ENFORCEMENT`, `GPOINT_AI_ACCESS_ENFORCEMENT`, `GPOINT_CONVERSATIONS_REVENUE_EVENTS`, `GPOINT_AI_COST_CONTROL`. Purchase additionally requires `GPOINT_MONETIZATION_PAYMENTS_APPROVED=true` and an integer `GPOINT_PREMIUM_PRICE_STARS` from 1 to 10000. Enforcement requires `GPOINT_MONETIZATION_ENFORCEMENT_APPROVED=true`. Operator refund requires `GPOINT_PREMIUM_REFUNDS_APPROVED=true`, an authenticated production administrator and a matching authorized payer/order. Do not set these approvals during local testing or deploy them by default.

1. Shadow — observe decisions without writing entitlements or blocking. PASS requires no chat impact and no payment calls.
2. Pilot — explicitly approve accounts; verify registration, isolation, server proof and recovery in Telegram Test Environment. Purchase remains disabled until price and payment authorization are approved.
3. Premium/referrals — approve production price and flags independently after real test evidence. Check journal parity, duplicate and refund behavior. Do not enable automatic creator payouts.
4. Enforcement — approve transition for existing accounts and verify every AI entry point and cost control first. Existing accounts without an entitlement remain grandfathered. A full 72-hour grant at transition is proposed, requires OWNER policy and an idempotent migration/job before enforcement.

Rollback disables new purchase and enforcement first. Keep entitlement, journal and inbox processing operational for accepted charges. Preserve additive financial records and reconcile outstanding charges. Current recovery still depends on entitlement and current pilot authorization; removing either can strand accepted events. Do not activate until an approved durable order-bound reconciliation policy is implemented and tested. Never delete ledger rows to undo a charge.

## Evidence and limits

Local simulated subscription tests cover invoice binding, duplicate/reordered payment, cancellation, renewal and refund. Telegram's transaction feed lacks subscription expiration and recurring proof; incomplete events must not grant access. Refund requests mark the payment pending before calling Telegram and require confirmed results. Lost responses require server reconciliation. Real Telegram E2E is NOT_VERIFIED. Supply an official test bot token, test accounts, a reachable isolated test endpoint and authenticated webhook configuration to run it. Do not use production credentials for tests.

Referral events use durable exchange intents and correlated Eros history, with bounded pagination and idempotent ledger entries. Local simulations exercise recovery. Live Eros history and Worker/network failure recovery remain NOT_VERIFIED. Existing financial relations restrict hard deletion. No account-erasure endpoint is present. Define retention, pseudonymization and cancellation of future charges before implementing deletion.

AI admission uses atomic Redis reservations for UTC request counts, per-user and global budgets and concurrency. The reservation is a configured estimate, not measured provider spend. Provider token usage, a hard maximum cost per generation, lease renewal for long calls, and all alternative AI/Worker paths still need verification before this can enforce a financial ceiling. Existing 4000-character input validation bounds user input, and native Eros context limits remain unchanged. No model or prompt changes were made.

Financial events record the 2000-basis-point creator policy. Actual per-subscriber activity allocation, refund/rounding/period close and creator payouts remain separate work. Financial source records are retained. Production monitoring needs verified alerting for payment failures, reconciliation backlog, refunds, rewards, budget denials and flag changes.

## Pricing worksheet

Telegram currently describes rewards equivalent to USD 0.013 per Star, subject to change and withholding. See https://telegram.org/tos/bot-developers section 6.2.4 and https://core.telegram.org/bots/api. A 30-day subscription is 2592000 seconds. Illustrative scenarios only, not a price recommendation:

| Stars | Reward equivalent | 20% reserve | Before AI, infrastructure, refunds and taxes |
| --- | --- | --- | --- |
| 300 | $3.90 | $0.78 | $3.12 |
| 600 | $7.80 | $1.56 | $6.24 |
| 1000 | $13.00 | $2.60 | $10.40 |

This assumes a 20% reserve against gross reward equivalent; confirm the approved accounting basis before activation. Actual net margin = realized reward minus creator share, provider usage, infrastructure allocation and refund reserve. Provider token rates, observed average/intensive token consumption, actual realized withdrawals and target margin were not independently available. Measure these before selecting a price. Do not treat the table as actual revenue or cost.

## Security audit

Seven open GitHub advisories were observed at review. Vite critical affects the development server, which is not served in production. certifi critical affects Python TLS dependencies in AGATA worker/local Eros test tooling. deepmerge-ts and effect high are Prisma dependency tooling; semver and postcss-selector-parser moderate affect tooling. Separate dependency commits update the resolutions and certifi pins. `pnpm audit` reported zero JavaScript advisories after the update. GitHub alert closure and container rebuild require hosted verification. No Eros runtime configuration was changed.

No production operations were performed. Production component SHAs may differ under Native First V3. Reconfirm exact component scope, migrations, backup and mandatory gates during authorized release preparation.
