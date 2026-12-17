# Premium Stage C — local verification

Stage C is a test-only integration. No production purchase, entitlement, enforcement,
or creator revenue sharing is enabled. No price is supplied by default.

## Configuration

- `GPOINT_PREMIUM_PRICE_STARS` is an integer from 1 to 10000, supplied on the
  server. Missing or invalid values disable purchase. Existing orders retain their
  original price.
- `GPOINT_PREMIUM_TEST_MODE`, `GPOINT_PREMIUM_PURCHASE`,
  `GPOINT_PREMIUM_ENTITLEMENT`, `GPOINT_PREMIUM_ENFORCEMENT` and
  `GPOINT_CONVERSATIONS_REVENUE_EVENTS` default to false. They require
  `NODE_ENV=test`, the existing Stars test mode and a loopback database ending
  in `_test`. Purchase also requires entitlement and a configured price.
- The existing referral flags remain independent. Telegram test bot token,
  allowlisted test users and webhook secret must be supplied through the local
  secret environment. Never commit credentials or production prices.

## Lifecycle and recovery

The authenticated test session creates an order with an opaque payload.
The existing Stars journal reserves checkout and records each verified charge.
Telegram's recurring expiration determines each paid period. The durable inbox
retains server proof for retry after a crash or out-of-order delivery. Periods
and append-only financial events are written with the entitlement in one
serializable transaction. A refund revokes only its own period. Cancellation
changes renewal, not current access. Future creator distribution may consume
the payment/refund events and their 2000 basis-point policy snapshot; no
creator credit or payout is performed here.

Telegram transaction history does not provide the recurring expiration proof.
An unmatched subscription transaction is recorded for reconciliation rather
than granting access from an inferred date. Real Telegram delivery and
renewal behavior require the official test bot and test accounts.

## Operational boundaries

Existing message sending has a 4000-character limit and a 30-per-minute
per-process user limiter. This is not a distributed spending budget. Review
provider-side quotas and abuse controls before commercial activation.

Financial events, subscription periods and orders restrict hard deletion.
Account removal must retain the financial audit and use the approved
pseudonymization/retention process. No new account deletion workflow is enabled.

Rollback before activation is application rollback with additive tables retained.
Never drop financial records or reverse a settled payment by deleting rows.
Production compatibility, activation, real Telegram E2E and retention policy
require separate architectural review. No production release is authorized.

## Dependency audit

The unchanged lockfile has six advisories at the time of this review:
Vite 6.4.5 (critical, exposed development server; fixed in 6.4.6),
deepmerge-ts 7.1.5 (high, recursive merge exhaustion; fixed in 8.0.0),
effect 3.21.0 (high, regex denial of service; fixed in 3.22.1),
postcss-selector-parser 6.1.4 (moderate, selector parsing exhaustion; fixed
in 6.1.5), and semver 7.8.5 / 6.3.1 (moderate, range parsing denial of
service; fixed in 7.8.6 / 6.3.2). Vite is a development server; production
serves static assets via nginx. Prisma brings deepmerge-ts and effect.
Dependency upgrades require a separate reviewed lockfile change. Do not
expose the development server. Reassess the advisories before release.
