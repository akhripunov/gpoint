# Gifts & Tips Stage B

Status: OWNER approved financial contract on 2026-12-15. Stage C is outside scope.

## Approved financial contract

Use XTR integers. The creator receives 80% and GPoint receives 20%. No affiliate deductions are applied. The creator share is an internal liability, unavailable for withdrawal. Use UTC calendar months. Custom amounts start at 5 and advance in steps of 5. All catalog prices are multiples of 5, so the split is exact. Reject amounts that cannot be split exactly. The GPoint server maximum is 10,000 Stars. Telegram's documented 10,000 limit applies to subscriptions and does not establish a general invoice maximum. See the [Bot API](https://core.telegram.org/bots/api#createinvoicelink).

OWNER approved these terms, including the 10,000 Stars GPoint limit. Version the financial contract and price separately. Freeze both on order creation. No real balance, payout or affiliate accounting is activated in Stage B. The treatment of external fees, chargebacks, retention and anonymization needs a separate Stage C decision.

## Data and migration plan

Add `GiftOrder` with a unique, restricted foreign key to `TelegramStarsPayment`. Store sender and recipient identity snapshots, payer Telegram identity, gift ID, icon ID, name, amount, creator and platform shares, price and contract versions, source, optional conversation reference, environment, bot identity, delivery state and timestamps. Keep payment status on `TelegramStarsPayment`. A restricted payment link prevents the existing user cascade from deleting a referenced payment. Store creator and sender references as immutable identifiers without cascading foreign keys, pending retention policy.

Add `GiftLedgerEntry` with a restricted order reference, recipient kind, optional creator identifier, signed integer amount, currency, contract version, environment, operation type and timestamp. Use a unique key on order and operation and recipient kind, plus a unique restricted reversal reference to the original entry. Require exactly one creator and one platform posting per confirmed order. The sum must equal the confirmed amount. Reverse both entries once on confirmed refund. Never update or delete entries. Add database checks for amount, currency, operation and share conservation on the order.

Add `GiftReconciliationIssue` with a deduplication key, reason, optional order reference, timestamps and resolution state. Keep diagnostic records free of tokens and invoice payloads. Index recipient and creation time, sender and creation time, and unresolved reconciliation issues. Use additive migrations only. Test fresh and previous-schema databases independently. Recovery requires a verified backup and forward repair of any applied financial records. Never drop financial history as rollback.

## Payment and delivery

Use the existing test-only Stars guard and allowlist. Production remains disabled. Require an isolated loopback test database, dedicated test bot and trusted webhook secret. Validate payer, approved non-test recipient, ownership, self-gift restriction, source and chat authorization, server price and rate limit. An opaque payload identifies the immutable order. Invoice creation failures remain recoverable.

Use existing Stars payment states and permit a late confirmed payment after cancellation. Reserve checkout with a conditional update and respond within Telegram's deadline. On trusted successful payment, lock the payment row and atomically mark paid, post both entries and mark gift delivered. A unique charge ID and ledger keys guard concurrent retries. On confirmed refund, atomically reverse both entries and mark refunded. After a timeout, query Telegram transactions before retrying a refund. Persist discrepancies for review.

## API and UI

Authenticated test-only endpoints are `GET /gifts/catalog`, `POST /gifts/orders`, `GET /gifts/orders/:id`, `POST /gifts/orders/:id/refund`, `GET /gifts/events` and `GET /gifts/creator-tips`. Reuse existing protected Telegram pre-checkout, successful-payment and reconciliation endpoints. Test sessions must be established with signed initData from the dedicated test bot and an allowlisted account. Browser development sessions cannot authorize payments. Never accept a client price, invoice URL or payment status. Return only owner-scoped order data. Provide paginated creator Tips and Stars activity using existing endpoints. Merge authorized gift events into the chat timeline without sending them to Eros or changing unread counts. Profile gifts do not create chats.

The Mini App opens only a server-returned Telegram invoice through `openInvoice`. Treat client callbacks as hints and poll the server for confirmation. Preserve drafts and recover an outstanding order after reload. Keep production unavailable without a separate authorization.

Payment status follows the existing journal. A pending order with an invoice URL is invoice-ready. Checkout reservation, delivery and ledger posting are tracked separately. A refund with an unknown result stays pending until Telegram confirms it. Reconciliation scans pages of transactions and records mismatches for review. A pending refund without a matching transaction requires operator investigation before any further refund request. The test bot's `/start` opens the configured local Mini App URL.

```mermaid
flowchart LR
  UI[Mini App] --> API[Authenticated API]
  API --> Order[Gift order and payment]
  API --> TG[Telegram test Bot API]
  TG --> Bot[Existing bot transport]
  Bot --> API
  Order --> Ledger[Immutable 80/20 ledger]
  Ledger --> Tips[Creator Tips and earnings]
  Order --> Chat[Authorized gift timeline]
```

## Verification and limits

Exercise concurrent confirmations, refund retry and recovery, tenant isolation, immutable snapshots, migration constraints, browser flows and real Telegram test payment and refund. Telegram test credentials, allowlisted users and a dedicated test database must be supplied through the approved local environment. A mock payment cannot establish Telegram test E2E success. Real iPhone Telegram smoke remains a separate device check.

## Migration risk and recovery

The additive migration creates three empty tables and their indexes, constraints and immutable-ledger triggers. It adds no columns to existing tables. The order's restricted payment reference prevents deletion through the existing user cascade. PostgreSQL takes a lock on the referenced payment table while adding the foreign key. Check lock availability and table size before any future authorized application.

Stage B permits only disposable local test databases. Before a separately authorized Stage C, verify a restorable database backup and restore rehearsal, check the exact migration checksum and pending list, and obtain payment and retention approvals. If application rollback is needed, disable the new feature and retain the additive tables and all financial records. Repair forward with a reviewed migration. Restore from a verified backup only under the canonical recovery procedure and reconcile any intervening transactions. Never drop or rewrite posted entries.

Stage C still needs decisions on external fees and affiliate deductions, chargebacks, settlement and withdrawal, retention and anonymization. Production payments and financial activation remain disabled.

## OWNER-approved disabled infrastructure release (2026-12-15)

After the local implementation was completed at 57139b569bd5f42578d529f2d9b6e0ef97ea1633, OWNER explicitly requested publishing Stage B now and performing Telegram Test E2E later (instruction: «выкатывай» after agreeing to a disabled release including the additive database migration). This is an exact-scope release decision, recorded after implementation, not a retroactive TASK_SCOPED_AUTO record. It supersedes only the earlier Stage B prohibition on production publication/DDL and the timing of the Telegram Test E2E gate. It does not authorize live payments, real accounting, payouts or Stage C. Telegram Test E2E remains BLOCKED and mandatory before Stage C.

Production baseline: Stage A release 49460088609, main 4e593f4eaa06da9200192886b2edf0402262e0e7, deployment 8556946397; CORE e5433ba2a15018a18f6640d03256e5db6a96e752; Eros 2f2d08e251024141dfdf0805198a1fbc03e270e9. OWNER-approved read-only inspection found 33 completed Prisma migrations, no unfinished migrations, head 20261211160000_my_ai_test_chat (7012a2c3b1c6775d27911d383b8cb952d053fd4cd788f62aef7544ebf6d9e357), zero Stars journal records, NODE_ENV=production and Stars test mode disabled.

Exact migration admitted: 20261215120000_gifts_tips_test_ledger, SHA-256 5e2dc8a19081fc479aa01641ce0603507ae9d6b2d4b4543f4097795d8939d50f. Creates three empty tables and their constraints/indexes/triggers; foreign key validation takes a lock on the existing payment table. No existing row rewrite or destructive DDL. Keep all existing migration checksums unchanged. Only the exact allowlist entry, this record, and restoration of existing Earnings accessibility labels are permitted release-preparation changes beyond the reviewed Stage B commit.

Required gates: verified exact current main and live Prisma baseline, local targeted regression checks, isolated migration/integration checks, full prepush, canonical hosted Tests, immutable Build, native exact migration plan, fresh encrypted backup and verified isolated restore before DDL, exact post-apply checksums and runtime verification. Stop on any drift, unexpected pending migration, failed gate, backup failure, ambiguous apply or activation of real payments. Do not retry uncertain Apply. Recovery: retain additive schema, disable feature, reconcile actual live state and use separately authorized compatible rollback or forward repair; no destructive down migration. No workflow, credentials, Eros, provider settings, unrelated scope or release gate changes. Payment endpoints remain fail-closed in production; TEST-only database constraints remain unchanged.
