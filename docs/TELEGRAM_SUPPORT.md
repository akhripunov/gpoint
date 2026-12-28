# Telegram support tickets

GPoint uses the dedicated bot @gpointhelpbot for support. When enabled, a
private text message opens one ticket per Telegram user. The bot creates a
forum topic in the configured support supergroup. Authorized operators reply
in that topic and the bot sends their text to the user's private chat.
Operators close the ticket with /close in its topic. A later message opens
a new ticket. /support and /paysupport also open a ticket. Text is supported;
attachments are not forwarded.

## Configuration

The feature is off by default. Configure the following in the existing secret
and environment management system for both API and bot when activation is
approved.

- `GPOINT_SUPPORT_ENABLED=true`
- `GPOINT_SUPPORT_BOT_TOKEN` is the token for @gpointhelpbot from BotFather.
  Keep it secret. It must differ from `TELEGRAM_BOT_TOKEN`.
- `GPOINT_SUPPORT_GROUP_ID` is the negative Telegram ID of the private
  support supergroup with topics enabled.
- `GPOINT_SUPPORT_OPERATOR_IDS` is a comma-separated allowlist of numeric
  Telegram user IDs permitted to reply and close tickets.
- The existing `TELEGRAM_WEBHOOK_SECRET` and `GPOINT_INGEST_URL` must be
  configured for API ingestion. The bot and API use the same secret.

Add @gpointhelpbot as an administrator of the support supergroup with
permission to manage topics and send messages. Do not grant the bot access
to unrelated groups. Limit group membership to authorized support staff.
The bot verifies its Telegram username before polling. The API verifies the
bot identity before sending. The main GPoint bot remains separate.

After a separately approved release and configuration, test with a
non-production account where possible. Send a private message, reply from an
allowlisted operator in its topic, close with /close, then send another
message. Verify /paysupport and that a non-operator cannot reply. Set the
existing payment support URL to https://t.me/gpointhelpbot when payment
support is activated. Do not enable payments as part of this setup.

## Storage and recovery

Ticket and text history are stored in the existing PostgreSQL database.
Treat them as private support data and include them in normal backup and
retention controls. Incoming messages are deduplicated by Telegram chat and
message ID. Pending deliveries are retried by the API. Telegram does not
provide idempotency keys for topic creation or sending. An interrupted or
ambiguous operation is left in CREATING, SENDING or UNKNOWN for manual
reconciliation. Check the actual Telegram topic or message before changing
state. Never blindly resend or create another topic. When changing the
support group, reconcile open tickets from the previous group before moving
them. No automatic cross-group delivery is performed.

## Owner bot report

The existing GPoint bot accepts `/admin` in a private chat. The API checks the
authenticated bot's webhook secret and the exact numeric Telegram sender ID
against the Telegram ID of the single existing GPoint OWNER account configured
in `GPOINT_CODEX_OWNER_USER_IDS`. Missing, malformed or multiple owner entries
disable access. Other users and groups receive no report. This shares the
existing OWNER identity configuration, so any future change to that configuration
also changes report ownership. Never commit personal IDs or webhook secrets.

The report uses Moscow calendar days. User and model visits use the last
recorded authenticated visit, with models counted through their OWNER account.
Model totals include approved non-test profiles. Dialogs are distinct sessions
with recorded committed Points or revenue events plus legacy user-message
archives. Native sessions without those records are not included. Trial
conversion counts distinct users whose first recorded trial began at least
72 hours ago and who have a non-refunded production subscription period.
Payments today count confirmed Stars charges, including charges later refunded.
