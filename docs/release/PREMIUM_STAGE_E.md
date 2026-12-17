# Stage E — Commercial launch readiness

LOCAL_PENDING_RELEASE. Stage D baseline CORE/MINIAPP `6597028784afa48b779909ea0d8a94bfb11fe7b9`, Eros `2f2d08e251024141dfdf0805198a1fbc03e270e9`, release `50067049458`. No production changes or payment activation in this task.

## Plans and economics

The historical `premium-monthly-v1` identifier remains Plus, with a 30-day period and its existing capabilities. Pro has a separate reserved identifier, no capabilities, and cannot be purchased. Orders retain their original price and plan. Production price remains server-configured and must be 1–240 Stars with separate payment approval. 240 is the OWNER reference, not a guarantee of a $5 customer checkout. No default production price is installed.

[Telegram Stars terms](https://telegram.org/tos/stars) describe platform purchase channels, taxes and conversion differences. At 240 Stars the $5 ceiling requires an effective customer cost of at most $0.020833 per Star. Obtain current iOS, Android, Web/Desktop and regional checkout quotes before enabling sales. Disable affected sales if the ceiling cannot be proven. Telegram's [developer terms](https://telegram.org/tos/bot-developers#624-rewards-for-stars) state a $0.013 reward equivalent per Star, subject to change and withholding. This is separate from the customer's purchase price.

At that reward rate 240 Stars = $3.12 gross. A provisional 20% creator reserve is $0.624, leaving $2.496 before AI, infrastructure, refunds, tax and other costs. Illustrative sensitivities, with $0.20 infrastructure and $0.10 refund reserve per month:

| AI cost per month | Contribution | Share of gross |
| --- | --- | --- |
| $0.50 | $1.696 | 54.4% |
| $1.00 | $1.196 | 38.3% |
| $2.00 | $0.196 | 6.3% |

These are hypothetical scenarios, with break-even AI cost $2.196 under those assumptions. Measure actual provider input/output tokens and auxiliary/context/memory calls per request, monthly active user and intensive user before selecting limits. The existing gateway does not expose complete provider usage. The usage arithmetic is tested, but measured cost and provider pricing remain unverified. Redis reservations are estimates, and lease renewal and all-path coverage need validation. No new production limits are authorized.

## Payment recovery and rollback

New checkout requires all purchase, entitlement, price, approval and pilot gates. Successful pre-checkout binds the order to the environment and bot identity. Later proofs, refunds and renewal operations validate the bound order, user, amount, currency, plan and charge independently of the current pilot allowlist. The durable inbox retries recorded proofs. Legacy orders without a binding fail closed. Before activation, verify whether any exist and arrange a separately verified provenance backfill if needed. Bot-token rotation also changes the fingerprint and requires a controlled identity migration.

Telegram's transaction feed omits subscription expiration and recurring proof. An event lost before the API persists its full successful-payment proof cannot safely be reconstructed from that feed alone. Reconciliation records an issue instead of granting access. Durable bot-side delivery or an independently verified recovery procedure is required before paid activation. A refund with a lost response remains pending until authenticated reconciliation. Preserve immutable financial records and investigate mismatches.

Rollback disables purchase and enforcement first while preserving bot identity, authenticated event intake, inbox recovery and refund reconciliation. Keep valid paid access and financial records. Do not remove the additive columns or reverse the migration while obligations exist. Reconcile outstanding charges and investigate pending items before any identity or infrastructure change.

## Referral and creator allocation

Existing referral rules remain 72 hours initially, 72 hours per qualified referral, 30 days of active free balance, deferred rewards without expiry and UTC. Existing accounts remain grandfathered until an explicit transition time and approval are configured. Approved existing accounts receive one 72-hour grant on their first subsequent verified login, using the existing unique ledger source. This lazy transition requires a verified login before enforcement; accounts without an entitlement stay grandfathered. No mass restriction is enabled.

`previewCreatorPool` is a non-posting calculation per subscriber. It uses a 20% integer floor and deterministic largest-remainder allocation by supplied activity weights. Refund previews zero the pool. Actual activity units, rounding, period closure, refund adjustments and financial posting require separate approval. No payouts are activated.

## Activation sequence

1. Shadow: observe access decisions without blocking or granting existing users.
2. Closed pilot: explicitly identify accounts and approve transition separately. Keep purchase off.
3. Run real isolated Telegram Test Environment E2E, including renewal, cancellation, resumption, refund, duplicate delivery, crash recovery and Pro rejection.
4. Approve measured financial limits and close recovery, pricing and security evidence gaps.
5. Enable Plus purchase for the pilot with explicit payment approval and verified price.
6. Enable referral attribution and rewards independently after verifying real isolated Eros events.
7. Enable enforcement only after transition, cost controls and every AI entry point are approved and verified. Pro remains hidden and disabled.

Production flags remain off until separate OWNER approval. Test credentials must be provisioned securely with isolated DB and reachable authenticated test endpoint. Never reuse the production bot token. Real Telegram and real isolated Eros E2E remain unverified.

## Security and evidence

At review GitHub reported one open critical certifi advisory for the AGATA worker requirements. The repository already pins the fixed version; hosted rescan and deployed image verification remain necessary. Do not close the advisory manually or infer the runtime version from the source pin. No Eros runtime rebuild is authorized. See the linked Stage E issue for exact test results and candidate SHA.
