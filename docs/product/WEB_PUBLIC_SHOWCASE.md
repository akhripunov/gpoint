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

Set `GPOINT_GA4_MEASUREMENT_ID=G-…` in the Core production environment
file managed by the operator. Supply the actual web stream Measurement ID
there. No credentials or IDs need to be committed. A malformed configured ID
disables analytics. The existing `GPOINT_GTM_CONTAINER_ID` remains supported
when no GA4 ID is set. Only one loader is used.

The first visit opens a compact Website analytics dialog. Allow and Decline are
remembered in local storage, and no analytics script is loaded before consent.
The dialog can be reopened at `https://gpoint.one/?analytics=preferences`.
Add this link to the published privacy policy so visitors can revise their choice.
The policy link in the dialog uses the configured `GPOINT_PRIVACY_URL` when present.
Events contain route categories and allowlisted campaign
source/medium only. Page location and referrer are sanitized. Follow and
Message emit `telegram_follow_click` and `telegram_message_click` respectively.
For GTM, require analytics consent, map these events and page_view to GA4,
use the sanitized page_location, page_referrer and page_title variables, disable
automatic page views and enhanced history page views, and disable automatic
collection of form and outbound-link data. Configure the same enhanced
measurement settings for direct GA4. Do not send user IDs or content.

For Search Console create a Domain property for gpoint.one, copy its unique
DNS TXT verification value into the authoritative DNS zone, and verify in
Search Console. Keep the TXT record. Submit
https://gpoint.one/sitemap.xml under Sitemaps after verification. The value
comes from the owner's Google account and is never stored in Git. Verify
GA4 Realtime/DebugView for page_view and both click events after authorized
release and consent. Google account verification and submission remain pending
until confirmed in the respective consoles.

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

The GPoint GA4 web stream uses measurement ID `G-D2Y27GLKS3` (property
`254085585`). Both Core API deployment configurations supply it through
`GPOINT_GA4_MEASUREMENT_ID`. Follow and Message emit the existing consent-gated
`telegram_follow_click` and `telegram_message_click` events. Verify these in
GA4 after the authorized release. The legacy synthetic profile is excluded from
public web routes and sitemap alongside profiles marked `isTestPersona`.
