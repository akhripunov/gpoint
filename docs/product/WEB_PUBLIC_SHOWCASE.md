# GPoint Web Public Showcase V1

The existing Mini App deployment serves the public Feed, Reels, model and
publication routes. Core renders the same shared React card structure used by
the Mini App. The Mini App remains available inside Telegram at its existing
launch entry. The web session only permits showcase engagement and age checks.

Profiles are excluded from the web by default. A creator can enable approved
content in Creator Dashboard Settings. Only approved non-test profiles and
published SAFE posts are included. Comments are public only when their author
explicitly selects website visibility. The same comment and like records are
used in both interfaces. Existing comments remain private to the app.

## Owner configuration

Set `GPOINT_WEB_TELEGRAM_LOGIN_ENABLED=true` on Core only after linking
gpoint.one to the production bot in BotFather. The widget uses the existing
`TELEGRAM_BOT_TOKEN` for signature verification. The setting is off by default.
Verify the actual bot and Mini App launch on a real Telegram account before
release. Web sessions currently share the Core process's existing one-hour
session lifetime and require reauthentication after a Core restart.

Submit `https://gpoint.one/sitemap.xml` to Google Search Console and Bing
Webmaster Tools after domain verification. DNS changes and account setup
require the owner. Public URLs are indexed only for explicitly enabled profiles
and eligible posts. No additional import or AI processing is performed.

## Local verification

Use a disposable PostgreSQL database with a name ending in `_test`. Run
`pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build`, and the
browser smoke suite. Verify real Telegram login and the model Message deep
link on a Telegram client during owner acceptance.
