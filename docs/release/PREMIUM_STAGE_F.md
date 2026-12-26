# Stage F — Commercial validation

## ME-111 — approved Free, Plus and Premium tariff grid

Free provides the full Plus text-chat experience for 72 hours from the first
entry after public launch, with 50 Points per UTC day. Qualified referral
extensions use the Free allowance. Plus costs 499 Stars per 30 days and grants
50 daily Points. Premium costs 999 Stars per 30 days and grants 100 daily Points.
Both paid plans renew automatically until canceled. The only difference between
Plus and Premium is the daily allowance. Approximate dollar prices vary by
region and platform. Checkout always displays the exact Stars amount.

To change paid plans, cancel renewal and wait until the paid period ends before
purchasing the new plan. No prorating or additional charge applies. Existing
access lasts through the paid period. Daily usage is shared across plans, so
switching cannot replenish Points. Separately granted Points survive switches
and daily resets. No new purchase is allowed while another contract is open or
an expired recurring contract still needs confirmed cancellation.

The existing 80/20 creator allocation, gifts and both referral programs remain
unchanged. Feed, Reels and creator dashboards remain free. Pro, payouts and
the payment pilot remain disabled. Public activation requires separate OWNER
approval. This candidate makes no production changes.

## ME-111 — Points policy, local candidate

The approved user-facing name is **Points**, abbreviated **pts** in compact
displays. The earlier candidate granted 50 Free and 100 Plus daily Points. The current
OWNER-approved grid above supersedes that historical limit. Plus costs 499 Stars for 30 days with optional automatic renewal.
Daily allowances reset at 00:00 UTC and do not carry over. A successful text
reply consumes one Point across all models. Background calls do not consume
additional Points. Feed, Reels and creator dashboards remain free.

Daily usage and separately sourced, optionally expiring credits have independent
records. Reservations spend daily allowance first, then the earliest expiring
credits. There is no credit purchase, gift or promotion feature in this
candidate. A failed request with a definitive rejection releases its reservation.
An ambiguous upstream outcome retains it until history confirms completion or a
same-ID retry resolves it. The recovery loop reports stale reservations through
the existing admin health endpoint. The same request cannot charge twice.

Public activation requires separate OWNER approval, the existing public launch
boundary and entitlement gates, and explicit `GPOINT_POINTS_ENFORCEMENT=true`.
No runtime configuration is changed here. The approved Points policy replaces
the former dollar admission caps for public enforcement. The existing message
rate limiter and upstream technical protections remain in place. Pro, payouts
and pilot pricing remain disabled for public launch.

The read-only `scripts/audit-paid-eros-costs.py` now also reports all recorded
Eros generation costs, including recorded background calls and retries. Missing
receipts and embeddings outside that table require provider billing
reconciliation. It does not impose a hidden per-user spending cap.

## ME-111 public launch preparation — 2026-12-25

OWNER approved Plus at 499 Stars per 30 days with automatic renewal. This
supersedes the historical 240-Star reference below. Public activation remains
disabled until the release and operational gates pass. Pro and payout requests
remain disabled. Gifts retain 50/100/500/1000 Stars and the existing custom
amount rules. Feed and Reels remain free.

Plus receipts allocate 80% to GPoint and 20% equally among unique creators
contacted by that subscriber during the paid period. Without such creators,
GPoint receives 100%. Gifts allocate 80% to the creator and 20% to GPoint.
Existing referral rules and obligations remain in force.

OWNER approved a one-time 72-hour trial on the first authenticated visit
after public launch for existing users without an active paid period.
Existing referral balances and paid periods are preserved. Users already
paid at that visit receive no additional launch trial. The launch timestamp is recorded at activation. A durable entitlement marker and
unique ledger source prevent repeated grants. New accounts receive
the normal 72-hour trial. No professional dashboard access is restricted.

The approved price is enforced for public Plus checkout. The public gate also
requires explicit all-user approval, disabled pilot pricing, entitlement
enforcement and the existing distributed cost-control configuration. No runtime
flags are changed by this preparation. The historical pilot and paid periods
remain valid.

The read-only operator audit `scripts/audit-paid-eros-costs.py` joins paid
periods to session-linked Eros usage costs using the existing identity mapping.
Run it through the canonical GPoint VPS runner with `REMOTE_CMD='python3 -'`.
It emits aggregate costs and coverage, never conversation text or account IDs.
Unpriced and non-session work cannot be treated as zero cost. Redis currently
reserves configured amounts, and the chat bridge does not settle provider
receipts. A fixed reservation is not a proven hard bound on all provider costs.
Verify coverage, cost policy and existing-account transition before enabling
public enforcement. OWNER approved up to $1 for an isolated synthetic Eros cost test. No paid
test has run yet. The available local fixture uses a deterministic provider,
and no isolated live Eros endpoint is configured. Do not spend the budget
through production or treat fixture results as actual provider costs.
Operational thresholds remain unapproved.


Status LOCAL_PENDING_RELEASE. Stage E is included in production source 58244cf258181742fc0bfe2ceeb9bb9550b75278. Read-only runtime: Core/Mini App 58244cf2, Eros 2f2d08e2, release 50075792583 successful, public health 200, PostgreSQL and Redis healthy. 38 Prisma migrations applied through 20261217150000. No new migration is introduced here. Production is unchanged.

## Payment delivery

The bot forwards the complete successful-payment proof to the authenticated Core inbox. If Core cannot acknowledge, polling fails without confirming the update offset. Restart permits Telegram redelivery. Core persists the proof before applying it and retries idempotently. Telegram retains pending updates for a limited time, so prolonged outages require operational escalation. A crash before Core persistence relies on Telegram redelivery. The local grammY test exercises offset behavior with a simulated Telegram API. Real Telegram E2E remains unverified. Transaction history alone lacks subscription expiry and recurring proof. Never grant from that history alone. A token rotation or legacy unbound order needs verified provenance review.

## Price validation

Plus reference 240 Stars / 30 days, Pro reserved and disabled. [Telegram payment documentation](https://core.telegram.org/bots/payments-stars) and [Stars terms](https://telegram.org/tos/stars) describe variable customer prices, taxes and payment-provider conversion. iOS and Android use app-store purchases, direct Android and desktop can use PremiumBot; Web/Desktop and alternative official channels may have different packages and fees. [Developer terms](https://telegram.org/tos/bot-developers#624-rewards-for-stars) state $0.013 per Star reward equivalent, subject to change and withholding. This is separate from customer cost.

A universal $5 ceiling cannot be guaranteed from an invoice denominated in Stars. 240 Stars require an effective all-in price no greater than $0.020833 per Star. Actual checkout quotes by target country, currency, platform and package were unavailable. Some users must buy a larger package, so even prorated cost may understate cash outlay. Verify target-region checkout quotes and applicable taxes before activation. If the ceiling cannot be demonstrated, keep sales disabled and seek approval for a lower Stars price or narrower eligible markets. No production price is activated.

## Illustrative monthly model

All values below are hypothetical USD, not measured provider costs or realized profit. 240 × $0.013 = $3.12 gross reward equivalent. Provisional creator reserve 20% = $0.624. Variable costs include refunds, infrastructure, taxes/fees and free/referral usage allocated per paid subscriber. Fixed costs assumed $100/month. Tax/fee values are placeholders until verified. No paid inference budget or provider usage was available.

| Scenario | Paid AI | Infra | Refunds | Tax/fees | Free + referral | Unit contribution |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Conservative | 1.50 | .25 | .15 | .15 | .60 | -.154 |
| Base | .75 | .20 | .10 | .10 | .35 | .996 |
| Optimistic | .40 | .15 | .05 | .05 | .15 | 1.696 |

| Scenario | 100 | 500 | 1,000 | 5,000 | Break-even | $1,000 profit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Conservative | -115.40 | -177 | -254 | -870 | None | None |
| Base | -0.40 | 398 | 896 | 4,880 | 101 | 1,105 |
| Optimistic | 69.60 | 748 | 1,596 | 8,380 | 59 | 649 |

Formula: subscribers × unit contribution − fixed costs. Break-even and target round up. Recalculate with provider invoices, tax advice and actual cohort usage. For 72-hour grants, multiply observed daily free-user cost by 3; referral rewards grant the same duration, with actual spend determined by usage and paid coverage.

## Cost controls and evidence

Redis reserves atomically against user/global budgets, renews live leases and supports idempotent settlement of trusted actual costs. Missing usage keeps the full reservation. Per-tier free/referral/Plus budgets are optional configuration; Pro has no active policy. No provider usage receipt is currently supplied by the existing Eros bridge. Therefore actual input/output/cached tokens, ancillary calls, retries, mean/median/P95 and monthly costs remain NOT_VERIFIED. The application cannot assert a hard cost ceiling from a fixed reservation. Verify all inference paths and provider billing before enabling enforcement. No production limits are recommended as measured. Candidate budgets must be approved after a capped isolated test.

## Creator allocation and transition

The existing immutable premium events record 2000 basis points. The existing allocation preview is tested with integer conservation, deterministic remainder ordering and full refund reversal. Posting and closed-period adjustments remain unimplemented pending OWNER approval of calculation base, activity unit, rounding, refunds and closure. Creator Dashboard must continue displaying unavailable values until backed by posted records. No automatic payout is enabled.

The approved public launch boundary replaces the former grandfathering policy. First verified access after launch grants one 72-hour trial to existing users without an active paid period. Paid periods and referral balances remain intact. An existing paid user is marked evaluated without a new trial. Validate the transition before enforcement.

## Activation and rollback

1. Shadow only. Rollback by disabling shadow observation.
2. Closed test accounts. Rollback by removing the pilot allowlist while retaining payment recovery.
3. Run real official Telegram test bot E2E on isolated DB and real Eros referral E2E in the authorized test environment. Rollback by stopping only test services.
4. Verify regional pricing, provider usage and approved test budget. Stop tests if budget is exhausted.
5. Approve financial limits, creator accounting rules and existing-user transition separately. Keep enforcement off.
6. Enable Plus purchase only for approved production pilot, after separate OWNER approval. Disable new purchases on rollback and preserve bound obligations and paid periods.
7. Enable referral attribution/rewards separately. Disable new attribution on rollback and retain pending rewards and ledger.
8. Reconcile financial events and monitor `/admin/monetization/health` with an authenticated admin. Existing logs include recovery errors. Connect alerting to the existing monitoring channel before activation.
9. Enable enforcement only after verified cost control and explicit transition approval. Disable enforcement immediately on rollback while preserving paid access.
10. Expand to all users only with separate approval. Pro remains disabled.

Keep authenticated payment intake and recovery running after rollback. Never delete ledger records or reverse applied additive migrations to undo obligations. Review pending refunds and unmatched proofs manually.

## Required external evidence

A separate Telegram test bot token, test accounts, isolated database and reachable authenticated test endpoint are needed for REAL Telegram E2E. Real Eros E2E requires an authorized isolated Eros/Worker environment and an explicit provider test budget. Do not use production credentials. Obtain target-region checkout quotes, provider model tariffs and usage receipts, and verify hosted security alert #83 (certifi). No production activation is authorized here.

## ME-111 closed production pilot preparation

The pilot is disabled until a separately approved release and configuration change.
The OWNER identity was resolved through the existing singleton GPoint Codex OWNER
allowlist and its User.telegramUserId mapping. Keep the identifier in protected
runtime configuration only. Do not copy it into Git or Linear.

For a separately authorized activation, set GPOINT_MONETIZATION_SCOPE=pilot,
GPOINT_PAYMENT_PILOT_PRICING=true, and set both
GPOINT_PAYMENT_PILOT_OWNER_ID and GPOINT_MONETIZATION_PILOT_IDS to the same
verified single Telegram ID. Do not enable GPOINT_MONETIZATION_ALL_APPROVED,
GPOINT_PRO_PURCHASE, GPOINT_PAYOUT_REQUESTS or enforcement. Preserve the
approved normal Plus tariff, referral terms and revenue configuration.
Enable purchase and accounting flags only after the release gates and support
contact have been verified. This document does not authorize activation.

The pilot creates a one-time 30-day Plus invoice without a Telegram
subscription_period. It cannot renew for one Star. The server binds the payment
to its reserved order, rejects recurring proof for this order, and records the
paid interval once. A single pilot gift is reserved transactionally. Disable both purchase flags
before removing pilot pricing or the allowlist. Preserve payment and refund recovery.

The proposed public terms and support pages are /api/payment-help/terms and
/api/payment-help/support on the deployed GPoint origin. Configure
GPOINT_PAYMENT_TERMS_URL with the verified HTTPS terms URL. Configure
GPOINT_PAYMENT_SUPPORT_URL with a staffed mailto: address or a public
https://t.me/username contact. The bot's /paysupport command remains available
when purchases are disabled. Verify the public pages and command after an
approved deployment. No support contact has been approved or configured by this
preparation. Telegram requires payment support and successful-payment proof
before delivery. See https://core.telegram.org/bots/payments-stars and
https://core.telegram.org/bots/api#edituserstarsubscription.

### ME-111 — profile and inactive production configuration

The Core Kamal configuration overrides the retired pilot scope, pilot IDs and
one-Star pricing with disabled purchase flags and the approved 499-Star Plus
reference price. Premium remains 999 Stars in the existing plan policy.
Public activation, trial tracking and Points enforcement require a separate OWNER decision. The override does not start trials
or authorize purchases. Existing paid periods and financial records are preserved.

The profile mode switch scrolls with My Profile content. The Creator Dashboard
retains its existing navigation and layout.

### ME-111 — proposed public launch configuration

There is no scheduled calendar launch. First release and verify the prepared
application with GPOINT_PUBLIC_LAUNCH_ACTIVATE=false. Public sales and trial
enforcement remain disabled. After successful Runtime Verify and separate
OWNER approval, release the configuration with
GPOINT_PUBLIC_LAUNCH_ACTIVATE, GPOINT_MONETIZATION_ALL_APPROVED,
GPOINT_MONETIZATION_PAYMENTS_APPROVED and
GPOINT_MONETIZATION_ENFORCEMENT_APPROVED set to true. These approval switches
remain false in the preparation release.
The API records the database clock time once in the reserved server-only
ProductEvent gpoint:public-launch:v1 before accepting traffic. Restarts reuse
that timestamp. The same boundary controls access and revenue accounting.
Never supply a calendar timestamp in Kamal configuration. If initialization
fails, API startup fails closed. Turning the switch off disables new public
purchases without deleting the boundary, subscriptions or financial history.
The API binds its listener first and returns 503 during initialization.
The timestamp marks activation initialization before traffic is admitted.
Verify the deployed runtime before announcing launch.

Free provides 50 Points/day for 72 hours, Plus 499 Stars/30 days and 50
Points/day, Premium 999 Stars/30 days and 100 Points/day. Public subscriptions
and gifts use existing Telegram Stars flows. Existing financial allocation,
referrals and paid periods remain unchanged. The pilot, Pro and payouts remain
disabled. Existing admin-only refund endpoints are enabled. Feed, Reels and
creator dashboards remain free. Production activation requires separate
OWNER approval and the canonical release gates.
