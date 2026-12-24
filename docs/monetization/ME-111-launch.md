# ME-111 Monetization launch readiness

## Scope and accounting

Feed and Reels remain free. Plus and Pro use Telegram Stars recurring invoices, with the existing 30-day period. Prices must be explicitly configured. The existing reference ceilings are 240 and 720 Stars respectively. Pro requires an explicit larger AI admission budget than Plus and a working configured distributed cost policy. These limits are operational configuration and require OWNER approval before activation.

GPoint gifts are internal virtual gifts paid in Stars, not native Telegram Gifts. Gift credits use the existing 80% creator / 20% platform split. Subscription conversation revenue follows the existing 20% creator pool / 80% platform model, distributed by completed eligible exchanges. Unallocated amounts remain unallocated. Amounts are accounted in integer nanostars. No referral expansion is included.

Only verified Telegram sessions can purchase. Prices, payer, recipient and payload are resolved or checked server-side. Payment proofs are bound to the bot identity and reconciled with Telegram transactions. Duplicate delivery does not duplicate credits. Refunds reverse ledger entries. Paid periods survive cancellation until expiry. Turning off new purchases does not erase existing obligations.

## Payout operations

The creator can request a payout from confirmed production earnings when an approved payout contract and minimum are configured. Test balances never qualify. The server reserves the amount atomically. An authenticated administrator can move a request to PROCESSING after checking its contract and balance, then to PAID only with an independently verified unique settlement reference. CANCELLED after processing requires confirmed failure. The immutable event history retains transitions. Refunds after settlement reduce the balance and can create debt, which blocks further withdrawals.

This is a manual settlement workflow. The application does not transfer money or exchange Stars for fiat. Before enabling it, OWNER must approve the settlement method, jurisdiction, eligibility and identity checks, currency/conversion, minimum, fees, terms, and operator procedure. Independently verify the recipient and external transfer before marking PAID. Reconcile outstanding PROCESSING requests against the external provider before retrying or cancelling. Telegram bot rewards and withdrawal eligibility are subject to Telegram rules and do not establish an automatic creator payout rail.

## Official Telegram test environment

Read [Stars payments](https://core.telegram.org/bots/payments-stars), [Bot API](https://core.telegram.org/bots/api), [dedicated test environment](https://core.telegram.org/bots/features#dedicated-test-environment) and [developer terms](https://telegram.org/tos/bot-developers).

1. Create a separate Telegram test account using the official test-server login instructions. On supported mobile clients open Settings, tap the version number ten times, then Accounts and add a Test Server account. On Desktop use the test-server account option in Add Account. Consult the official instructions for the current client.
2. In that test account open @BotFather on the test server, create a new bot and retain its test token privately. Never use the production bot or share tokens in Linear or chat. Create separate payer and creator test accounts.
3. Create a disposable local PostgreSQL database with a name ending in _test. Apply migrations with `pnpm --filter @gpoint/db exec prisma migrate deploy` using only that database URL. Seed approved test creator and owner identities in this database using the test accounts and existing local fixtures or onboarding.
4. In a clean terminal environment set NODE_ENV=test, GPOINT_TELEGRAM_STARS_TEST_MODE=true, GPOINT_PREMIUM_TEST_MODE=true, GPOINT_PREMIUM_PURCHASE=true, GPOINT_PREMIUM_ENTITLEMENT=true, GPOINT_PREMIUM_PRICE_STARS=240, GPOINT_PRO_PURCHASE=true and GPOINT_PRO_PRICE_STARS=720. Set DATABASE_URL to the loopback test database, GPOINT_TELEGRAM_STARS_TEST_USER_IDS to the comma-separated test account IDs, GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN to the test token and TELEGRAM_WEBHOOK_SECRET to a fresh random secret. Supply secrets through a private environment mechanism. Do not set production bot, Eros or Redis credentials.
5. Run `pnpm --filter @gpoint/api start:monetization-test`. In a second clean terminal run `pnpm --filter @gpoint/api exec tsx ../bot/src/monetization-test.ts` with NODE_ENV=test, the same test token, test-mode flag and webhook secret, GPOINT_INGEST_URL=http://127.0.0.1:3000/internal/telegram/update and PUBLIC_APP_URL pointing to the local Mini App.
6. Start the Mini App with `pnpm --filter @gpoint/miniapp dev --host 0.0.0.0`. Use a LAN address reachable by the test device for PUBLIC_APP_URL. Keep API and database bound to loopback. Restrict LAN access to the test device and stop all servers afterwards. The test server rejects production credentials and non-local databases. Telegram test-server clients may use HTTP for the Mini App.
7. Acquire test Stars through the test client's official test payment flow. Exercise Plus, Pro, cancellation, renewal/expiry, gifts and refunds using the test bot. No real Stars are required. Verify server receipts, ledger totals and entitlements. Real Telegram delivery and payment UI still require this owner-controlled test.

## Acceptance and failure cases

- Verify free Feed and Reels after trial expiry and paid AI access only after a validated payment.
- Verify subscription purchase, renewal, expiry, cancellation and resumption. Verify failed renewal changes leave local state unchanged.
- Verify gift recipient and price are server controlled, self-gifts are rejected, and duplicate callbacks and reconciliation create a single credit.
- Test insufficient Stars and cancellation in the official client. Verify no entitlement or gift credit is created without a confirmed payment.
- Test altered payer, payload, currency and amount, duplicate receipt, refund before and after payout, concurrent withdrawals and settlement reference reuse.
- Compare ledger totals to Telegram transaction history. Verify refund reversal and outstanding debt. Restore a disposable database copy and compare financial counts, totals and immutable ledger behavior. A production backup/restore rehearsal remains a separate release prerequisite.

## Activation and rollback

Production stays disabled by default. After separate OWNER approval, use the existing release process and first enable a limited pilot with explicit payment, entitlement, support/terms, price, accounting start and scope configuration. Pro also requires the approved AI budgets and cost control. Enable gifts, refunds and payout requests only after their respective operational approvals. Public rollout requires separate approval and explicit all-user scope.

Disable new purchases by turning off purchase flags and restricting rollout scope. Keep the bot, payment ingestion, reconciliation, refund handling, financial records and existing paid entitlements operational. Do not remove the migration or delete financial history. Verify support and terms URLs and Telegram platform eligibility before activation.
