# GPoint Web Public Showcase V1

The existing Mini App deployment serves the public Feed, Reels, model and
publication routes. Core renders the same shared React card structure used by
the Mini App. The Mini App remains available inside Telegram at its existing
launch entry. The web session only permits showcase engagement and age checks.

Published posts and Reels from approved, non-test creators appear automatically,
using the same publication status as Mini App. Hidden and deleted posts are
excluded. Existing access controls and moderation remain in force. Visible
comments and likes use the same records on both platforms. Hidden and deleted
comments are excluded from lists and counts. No website opt-in is required.

## Owner configuration

Set `GPOINT_WEB_TELEGRAM_LOGIN_ENABLED=true` on Core only after linking
gpoint.one to the production bot in BotFather. The widget uses the existing
`TELEGRAM_BOT_TOKEN` for signature verification. The setting is off by default.
Verify the actual bot and Mini App launch on a real Telegram account before
release. Web sessions currently share the Core process's existing one-hour
session lifetime and require reauthentication after a Core restart.

Submit `https://gpoint.one/sitemap.xml` to Google Search Console and Bing
Webmaster Tools after domain verification. DNS changes and account setup
require the owner. Public URLs are indexed for eligible published posts and approved non-test profiles. No additional import or AI processing is performed.

## Local verification

Use a disposable PostgreSQL database with a name ending in `_test`. Run
`pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build`, and the
browser smoke suite. Verify real Telegram login and the model Message deep
link on a Telegram client during owner acceptance.

## Analytics setup

Set GPOINT_GTM_CONTAINER_ID to the owner's GTM container ID to enable the
consent controls. The container is loaded only after consent. Configure GA4 in
GTM with analytics consent required, automatic page views disabled, and the
named dataLayer events mapped to GA4. Do not configure user identifiers or
automatic collection of form contents. The showcase emits page, model, post
and reel page views. Registration, payment and channel events belong to the
Telegram flows and require separate consent and instrumentation there.
Google and Bing account verification, conversion setup and GTM publishing
require owner access. UTM source and medium are restricted to an allowlist.

## Shared presentation

ModelProfileHeader, ModelProfileContentHeading, ModelProfileSwitcher,
ModelProfileGrid, ModelProfileTile and ModelProfileAbout are shared by the
Mini App and web. Web supplies the Telegram Message link and URL-based content
selection. Mini App retains its follow, share, layout and optional creator actions.
ReelFrame and PostCardFrame provide shared presentation structures. Web
navigation and responsive page sizing remain web-specific.

With a configured GTM container and consent, Message emits
`telegram_message_click` without model identifiers or message contents.

## Web language and branding

The public website currently serves English UI for all browser languages and
query parameters. Captions use a current saved English translation when
available and otherwise retain the original text. No translation job is started.
Public canonical URLs and sitemap entries omit language parameters. The Mini App
keeps its existing localization. Both surfaces use the approved GPoint monogram.
