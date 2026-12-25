# ME-111 Monetization launch readiness

## Current OWNER launch decision

Only Plus is offered at launch. Pro code and historical obligations remain available for future work, with new production purchases disabled and the Pro offer hidden. Feed and Reels remain free. The existing Plus reference is 240 Stars for 30 days. It is the candidate price for the USD 5 customer reference, subject to explicit configuration and market verification. Telegram checkout prices vary by platform, region and package, so confirm the current customer price before activation. A single Stars price cannot guarantee exactly USD 5 for every customer. At 240 Stars the effective customer price must be at most USD 0.020833 per Star to meet the USD 5 ceiling. Telegram's separate reward reference of USD 0.013 per Star gives USD 3.12 before costs and can change.

The closed payment pilot uses `GPOINT_MONETIZATION_SCOPE=pilot`, an explicit owner in `GPOINT_MONETIZATION_PILOT_IDS`, `GPOINT_PAYMENT_PILOT_OWNER_ID` and `GPOINT_PAYMENT_PILOT_PRICING=true`. These settings require separate release and payment approval. Only that verified owner can purchase during the pilot. Plus and the separate Test gift each cost one Star. The database permits one pilot gift and one pilot subscription per owner, including after refund. Only the Test gift is offered during the pilot. Other gift prices remain unchanged.

The pilot gift rounds the existing 80/20 split to whole Stars as 1 creator and 0 platform. Its versioned ledger records only the nonzero credit and reverses it on refund. Normal gifts retain the existing exact 80/20 split. Referral commissions remain funded by GPoint using the existing nanostar accounting.

The OWNER confirmed both production pilot payments and ledger entries. Pilot Plus was a one-time 30-day purchase without renewal. New purchases were disabled and the paid period and gift credit were preserved. Do not refund or repeat these purchases without separate OWNER approval. Keep ingestion, reconciliation, refunds and paid entitlements available for existing obligations. Public rollout remains disabled until separately approved.

## Scope and accounting

Feed and Reels remain free. Plus uses Telegram Stars recurring invoices, with the existing 30-day period. Prices must be explicitly configured. The existing reference ceilings are 240 and 720 Stars respectively. Pro requires an explicit larger AI admission budget than Plus and a working configured distributed cost policy. These limits are operational configuration and require OWNER approval before activation.

GPoint gifts are internal virtual gifts paid in Stars, not native Telegram Gifts. Gift credits use the approved 80% creator / 20% platform split. For each subscriber and paid period, GPoint receives 80% and the remaining 20% is divided equally among the distinct creators the subscriber conversed with. Message counts do not affect shares. With no eligible conversations, GPoint receives 100%. Amounts are accounted in integer nanostars. Referral rules and launch gates are described below.

Only verified Telegram sessions can purchase. Prices, payer, recipient and payload are resolved or checked server-side. Payment proofs are bound to the bot identity and reconciled with Telegram transactions. Duplicate delivery does not duplicate credits. Refunds reverse ledger entries. Paid periods survive cancellation until expiry. Turning off new purchases does not erase existing obligations.

## Payout operations

OWNER approved a minimum of 20 USDT on TON mainnet. The actual exchange rate applies. GPoint pays actual exchange and network fees separately as expenses, with no additional withdrawal fee. The creator receives the full confirmed amount. OWNER performs transfers manually within three business days of funds becoming available. Telegram-held funds cannot be paid out. This is not a guaranteed fixed Stars/USDT rate.

The existing payout configuration controls the minimum in micro-USDT, fee payers, processing days and contract ID. See the payout variables in `.env.example`. Keep requests disabled until operational approval. Enabling also requires an explicit list of operator user IDs in `GPOINT_PAYOUT_OPERATOR_USER_IDS`; operators must have the ADMIN role and a verified production Telegram session. Never store wallet keys or exchange credentials in the application.

1. A verified creator confirms a TON mainnet destination. The server reserves confirmed production earnings atomically and snapshots the destination and fee policy. Test balances never qualify.
2. The operator checks actual availability in Fragment and the actual conversion to USDT. Record the released Stars, TON amount, exchange time, gross USDT, actual conversion and transfer expenses, network fee in TON and unique funding/exchange references via the existing admin payout API. No quote is accepted while funds are held or without an actual exchange. The recorded net must meet the configured minimum. Each funding and exchange reference is currently exclusive to one payout.
3. Move the request to PROCESSING after checking the balance. OWNER sends USDT manually, verifies the destination, amount and official USDT jetton master on TON, then records the independently verified unique transaction hash as PAID. The application records the operator's attestation and does not query the chain or send funds.
4. Record the actual network fee in TON and its USDT equivalent with the transfer proof. Separate immutable GPoint expense entries record conversion and transfer costs in native units and USDT equivalent. Conversion expenses remain recorded if a payout is cancelled. Reconcile outstanding PROCESSING requests with external records before retrying or cancelling. Cancellation after processing requires confirmed failure. Immutable quote, proof and event records preserve the audit trail. Refunds can create debt and block new withdrawals.

Payout endpoints are `GET /creator/me/payouts/admin/queue`, `POST /creator/me/payouts/admin/:id/quote` and `POST /creator/me/payouts/admin/:id`. Quotes require `telegramFundsAvailable` and `actualExchangeConfirmed` to be true. Conversion fees include their native currency and units and USDT equivalent. Transfer amounts in the quote are estimates. PAID requires a matching proof with `independentlyVerified` true and actual transfer fees. These assertions must follow actual external verification. Telegram rewards and eligibility remain subject to [Telegram developer terms](https://telegram.org/tos/bot-developers#624-rewards-for-stars). The official [TON USDT master](https://docs.ton.org/applications/payments/jettons) must be checked before transfer.

### Telegram wallet requirements

[Telegram Bot Developer Terms §7](https://telegram.org/tos/bot-developers#7-blockchain-integration) require TON for Mini App cryptocurrency functionality. [§7.2](https://telegram.org/tos/bot-developers#72-connecting-wallets) covers direct and indirect wallet interactions. The current payout screen accepts a manually entered TON address for manual settlement. Compliance of this workflow remains unconfirmed.

OWNER decision supersedes the proposed TON Connect implementation. Retain the manual address and OWNER-operated USDT settlement. Keep `GPOINT_PAYOUT_REQUESTS=false` until Telegram compliance is confirmed and OWNER separately approves activation. No TON Connect integration is planned in this scope. The 20 USDT minimum, GPoint-paid fees, ledger and both referral programs remain unchanged. Stars purchases of digital goods remain subject to [§6.2](https://telegram.org/tos/bot-developers#62-telegram-stars).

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

Production stays disabled by default. The closed pilot is complete. Public rollout requires separate OWNER approval and explicit all-user scope, payment, entitlement enforcement, support/terms, price and accounting start configuration. Public Plus purchases also require the approved distributed AI enforcement configuration. Pro remains disabled. Enable gifts, refunds and payout requests only after their respective operational approvals.

Disable new purchases by turning off purchase flags and restricting rollout scope. Keep the bot, payment ingestion, reconciliation, refund handling, financial records and existing paid entitlements operational. Do not remove the migration or delete financial history. Verify support and terms URLs and Telegram platform eligibility before activation.

## Referral launch criteria

The two programs are independent. Feed and Reels remain free.

- User invitations use signed Telegram start parameters and only newly registered users. The initial free access is 72 hours. A qualifying invitation adds 72 hours after six distinct completed exchanges spanning at least 24 hours. The free balance is capped at 30 days, with excess rewards deferred. Self-invitations and duplicate rewards are rejected. Existing accounts follow the separately approved transition policy.
- Creator invitations use a separate link namespace. Only new accounts first registered through that link and subsequently approved as creators qualify. A creator earns 5% of the referred creator's confirmed net earnings for 12 UTC calendar months from the first confirmed earning. The reward is funded by GPoint and does not reduce the referred creator's share. Only confirmed gift and subscription creator credits qualify. Refunds reverse the corresponding commission. Referral earnings never generate further referral earnings.
- Commission entries record equal and opposite platform amounts in nanostars. Source keys and immutable entries prevent duplicate credits. Production payout balances include confirmed referral credits and reversals. Refunds after settlement can create debt. Test and production records are separated.

Before activation verify the bot username and optional Mini App short name, approved rollout scope and separate switches. Creator invitations require GPOINT_CREATOR_REFERRALS_ENABLED; user availability, trial, attribution and rewards use their existing individual switches. Production stays disabled until OWNER approves activation. Reconciliation continues for existing production creator obligations after new invitations are disabled.

Local acceptance covers signed registration and tamper rejection, attribution, approval, duplicate delivery, gift and subscription credits and refunds, payout balance/debt, user qualification and duplicate events, and existing dashboard navigation. Real Telegram test-server link delivery and payment UI, operational payout settlement and production backup restoration remain separate launch gates. No live Stars were spent.

Test-bot accounts are intentionally excluded from creator revenue activity. Exercise eligible subscription revenue and referral distribution with synthetic identities in the isolated integration database. Test balances never qualify for production payouts. Official Telegram test-server payments and cancellation still require a test bot and test accounts controlled by OWNER.

## Public launch gates — 25 December 2026

Commercial gift catalog remains Heart 50, Rose 100, Teddy 500 and Diamond 1,000 Stars. Custom gifts must be multiples of 5 Stars, from 5 to 10,000. Gift credits split 80% to the creator and 20% to GPoint. Subscription shares are calculated independently for each user and paid period, using distinct eligible creators. Referral commission is an additional GPoint expense.

The commercial price requires regional checkout verification. Public activation requires explicit approval of the all-user scope, price, entitlement enforcement and validated AI cost limits. Verify the production bot's actual Fragment eligibility and available rewards, and independently verify the TON USDT master before any manual settlement. Telegram terms §6.2.4 allow withholding for up to 21 days and possible debits. §7.2 also covers indirect wallet interaction. The manual-only payout workflow has no TON Connect integration, so its compliance remains unconfirmed. Keep payout requests disabled pending a compliant decision.

Official sources: [Stars payments](https://core.telegram.org/bots/payments-stars), [Bot API](https://core.telegram.org/bots/api), [Developer terms](https://telegram.org/tos/bot-developers#624-rewards-for-stars), [Wallet rule](https://telegram.org/tos/bot-developers#72-connecting-wallets), [Stars terms](https://telegram.org/tos/stars). No real payments, refunds or transfers are part of local acceptance.
