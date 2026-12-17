# Creator revenue distribution

Local implementation, inactive by default. No payments, payouts, Pro or access enforcement are activated. GPOINT_CREATOR_REVENUE_ACCOUNTING and an explicit UTC GPOINT_CREATOR_REVENUE_START_AT are required. The start must precede the start of an eligible paid period. Historical periods are not backfilled. Configure GPOINT_CREATOR_REVENUE_EXCLUDED_USER_IDS for all synthetic Telegram accounts before any approved pilot.

## Accounting

The existing PremiumFinancialEvent journal holds the Telegram receipt, platform and creator credits, unallocated pool, closing marker and reversals. The bot's authenticated StarTransactions reconciliation must match the bound subscription, payer, charge, amount and payload. The accounting unit is nanostars. Receipts with affiliate deductions or fractional amounts are rejected for review. The invoice amount alone is not proof of receipt. Telegram's Bot API transaction feed reports Stars received, not fiat payout or retail cost.

Each paid period is independent. Count one confirmed assistant reply per client message and response ID, for a verified Telegram user and approved non-test creator. Free access creates no activity record. Codex test subscribers and configured synthetic IDs are excluded. Metadata contains no conversation text. Pending intents are recovered from Eros history, with exact client-message correlation. An unresolved intent prevents closure and needs operator review. No activity leaves the 20% pool unallocated. The 80% platform share and 20% pool are calculated per subscriber, in integers. Largest remainder with creator-ID tie breaking distributes the pool. For 240 Stars and 6/3/1 exchanges, creators receive 28.8/14.4/4.8 Stars and GPoint 192 Stars. Any sub-nanostar remainder goes to the platform. Periods close only after expiry, verified receipt and intent recovery. Serializable transactions and unique source keys prevent duplicates. Refunds append reversals in the same transaction, including receipt reversal, and preserve the original entries.

Creator Dashboard shows estimates only with a reconciled receipt, confirmed earnings, adjustments and ledger balance. Withdrawal remains disabled. Values use exact decimal strings. The ledger balance is not a withdrawable balance until a payout contract exists. Existing test Tips are kept separate.

## Operational boundaries

The proposed unit is successfully completed exchanges. Review this unit and the expiry-based close policy before activation. Failed or ambiguous intents that cannot be reconciled remain pending for manual review. A receipt that cannot be matched or a late event after closure requires investigation. Exclude every synthetic identity through the configured list and existing Codex subscriber records. Real Telegram reconciliation, provider evidence and production deployment are unverified. No automatic payout is implemented.

Migration 20261217160000 is additive for the prior application: old payment/refund fields remain valid, nullable columns and new tables do not alter old reads. The existing journal remains append-only. Roll back application flags to stop new tracking/closing, retain receipt/refund recovery and all ledger records. Do not remove the migration or financial obligations. Production migration requires the canonical backup, exact approved checksum, live planner and architecture approval.
