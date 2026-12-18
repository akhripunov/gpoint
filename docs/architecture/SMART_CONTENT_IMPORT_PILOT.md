# Smart Content Import — pilot handoff

Status is LOCAL_PENDING_RELEASE. The pilot is disabled by default. This is a technical candidate for architectural review. No production activation is authorized.

## Flow and boundaries

The existing Telegram Bot API delivers channel posts to the API. Eligible photos, ordinary videos and album parts are staged by message identity and revision. Telegram video notes and opt-outs are excluded. The existing Redis/BullMQ worker invokes the private authenticated processing endpoint. The API downloads originals within the cloud Bot API's 20 MiB limit, generates bounded image previews or adaptive FFmpeg samples (4 up to 15 seconds, 8 up to 60 seconds, 12 up to 120 seconds). Samples use equal-duration bins with nearby scene cuts when available, and makes one pinned DeepSeek request per assembled publication. Original media and audio are retained unchanged in private Bunny storage. Video frame sampling is not a full-video safety check.

An administrator first reviews each exact source revision locally for rights, consent, age, privacy and complete media. The approval is recorded against the revision and channel connection. No content is sent to OpenRouter before this preflight and current verified-adult owner checks. A changed revision requires new approval. The existing Content Policy V1 validates structured decisions and source fragments. SKIP and BLOCK never become public. Ambiguous results remain private for review. Published posts require a second, explicit administrative decision with rights, consent, age, full-media safety and content eligibility evidence. The decision and reviewer are recorded in the existing moderation audit. Imported media cannot be attached to another post or profile to bypass review. Public feed, reels and creator views read only published posts and approved profiles.

Misskey remains optional and is not required for intake. Its existing implementation and thresholds are unchanged. No automatic publication is enabled by this flow. The pre-existing non-smart path remains available when the flag is off and imported posts still require explicit review. Edits invalidate previous approval before media processing, including when a download fails.

## Reliability and limits

The queue uses channel/message/revision identity, not file hashes. Album parts are collected after a short settling interval. Edits and late parts hide the old post immediately. Late album parts hide the old post, reconstruct the complete approved source revisions and require fresh preflight and final review. An excluded or incomplete part leaves the album in REVIEW. Same-second conflicting edits require review. Disconnect/reconnect changes the connection timestamp and invalidates queued work. The final transaction locks the channel and checks the lease and newer revisions. A durable reservation prevents automatic repeated paid calls after an ambiguous outcome. Actual provider cost is recorded when returned; unknown costs retain the reservation. Upload keys and obsolete assets are journaled for delayed reference-aware cleanup. Legacy uploads have a durable staging record and unique keys. Cleanup preserves referenced objects and retries failed deletes. Final approval is bound to the exact post revision and ordered media shown to the moderator. Storage must use private Bunny S3 and signed CDN access in production.

The AI request accepts at most 12 previews per publication. Videos over 120 seconds and mixed albums exceeding the preview limit remain in REVIEW. The bounds limit CPU, request size and cost; they are not a full-video moderation guarantee. Larger mixed albums, captionless media, unavailable files, unsupported videos and ambiguous provider responses remain unpublished for review. There is no automatic paid retry after an attempted request. Terminal processing failures need operator investigation; preflight records expire after seven days. The cloud Bot API limits downloads to 20 MiB. No local Bot API server is introduced.

## Configuration and pilot prerequisites

Keep GPOINT_SMART_IMPORT_ENABLED unset or false until a separately authorized pilot. Existing production environment delivery supplies API, bot and worker variables. Provision through the canonical secret/configuration process, never Git or Linear:

- GPOINT_SMART_IMPORT_WORKER_SECRET, a shared high-entropy secret, and GPOINT_SMART_IMPORT_API_URL pointing to http://api:3000/internal/smart-import/process on the private gpoint_app network (API alias `api`).
- GPOINT_IMPORT_PILOT_CREATOR_IDS, an explicit allowlist of verified creator IDs. Establish rights and consent with the creator before adding an ID.
- GPOINT_IMPORT_MODEL=deepseek/deepseek-v4.1-flash-1214, GPOINT_IMPORT_PROVIDER set to the approved exact ZDR route, and the existing OpenRouter credential via OPENROUTER_API_KEY or GPOINT_IMPORT_OPENROUTER_KEY.
- GPOINT_IMPORT_MAX_CALL_USD and GPOINT_IMPORT_DAILY_BUDGET_USD set to approved conservative limits. Start with concurrency 1; GPOINT_IMPORT_CONCURRENCY is bounded to 1–4.
- Existing REDIS_URL, TELEGRAM_BOT_TOKEN, private Bunny S3 configuration and BUNNY_CDN_TOKEN_KEY must be available to the appropriate containers. Verify actual routing, ZDR and pricing before enabling. These are prerequisites, not verified production facts.
- Bunny storage requires MEDIA_STORAGE_PROVIDER=s3, S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and S3_PUBLIC_BASE_URL. Verify the CDN pull zone enforces token authentication and that the storage zone has no public origin route. The read-only Layer7 check confirmed the current API storage configuration passes the URL and token guard. Configuration shape alone cannot prove privacy.

## Layer7 pilot checklist

1. Use the canonical GitHub Actions + Kamal release procedure only after exact-SHA architectural review and separate OWNER authorization. Verify migrations, image provenance, runtime identity and release receipt. Keep the feature off throughout deployment and rollback validation.
2. Read-only verify API/bot/worker health, private storage and signed access, PostgreSQL migration state, Redis connectivity and channel status. Check that unauthenticated and non-owner media requests fail. Confirm no Misskey dependency or Eros changes.
3. After separate pilot approval, allowlist only the authorized creator. Verify connect, disconnect and reconnect using Telegram, then submit an authorized photo, album and ordinary video. Confirm preflight, one analysis per version, pending private media, rejection and explicit approval. Check For You, Reels and Creator Profile after approval. Verify edits, duplicate delivery, channel disconnect and provider failure never publish unreviewed content.
4. Observe bounded queue depth, API/worker CPU and RAM, FFmpeg time, storage, request costs, errors and latency. Record aggregate moderation outcomes without media or captions. Expand to 1–3 models only after review.
5. To roll back, disable the pilot flag and stop intake, drain or retain private jobs, then use the canonical rollback with the previously verified immutable images and database compatibility checks. The additive migration can remain; do not drop tables or delete published data. Verify runtime health and private access after rollback. Never infer success from a receipt alone.

Local tests do not establish Layer7 capacity, real Telegram delivery, Bunny privacy, or live OpenRouter route availability. These remain explicit pilot gates.

The Smart Import browser smoke is mandatory in the existing workspace CI browser step before deployment for core, miniapp, database and infrastructure changes. The final-review browser scenario could not run locally because the sandbox denied loopback listeners (listen EPERM). Its CI result is pending and must pass on the exact candidate SHA.

## Automatic publication boundary

The protected pilot remains the default. `GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED` must be explicitly true alongside `GPOINT_SMART_IMPORT_ENABLED` to consider automatic publication. Manual channels remain manual. The existing preflight still binds rights, consent, age, privacy and complete-media review to each revision before external analysis. Existing agreements and channel ownership alone cannot prove these facts for each depicted person or revision. No automatic source of equivalent evidence exists in the current schema, so fully unattended intake remains blocked until such evidence can be verified and approved. Do not remove preflight to enable it.

After preflight, the automatic path requires a validated thematic IMPORT and independent SAFE or SUGGESTIVE results for every selected original image from the existing Misskey detector, explicitly enabled and configured with `GPOINT_SAFETY_PROVIDER=misskey-sensitive-detector`, `GPOINT_SAFETY_URL`, and `GPOINT_MISSKEY_PUBLICATION_ENABLED=true`. Unknown, missing or incomplete results remain REVIEW, and EXPLICIT blocks. Misskey is optional and is never deployed by this change. Without an independently approved safety source automatic publication remains unavailable. Sampled video frames cannot certify the full video, so videos remain REVIEW until an approved full-video safety mechanism or explicit human review exists. Rights, consent, age, privacy, ownership, channel eligibility and lease are checked again before committing publication. No provider refusal or thematic IMPORT alone grants permission.

Before enabling automation, OWNER and architecture must approve a trustworthy revision-bound source for rights, consent, age and privacy, independently validate image safety and full-video coverage, verify private storage and ZDR, and pass the exact-SHA CI gates. Record automatic decisions in the existing moderation audit. Keep the protected pilot available for uncertain cases.

## Existing evidence inventory

The importer reuses the latest verified adult age record for each Creator OWNER, checking verification time and expiry. It verifies the current channel-to-Creator binding, connection generation, import settings and pilot allowlist. It can reuse acceptance of the currently configured Creator Agreement only when the owner, version and document URL match. Agreement acceptance is optional at channel connection when no agreement is configured, so absence never constitutes consent. The automatic publication branch requires current acceptance.

Channel connection displays a rights declaration, but the persisted agreement acceptance is user-scoped and does not record an explicit channel-specific AI-processing grant or the agreement's substantive scope. Telegram administrator rights establish channel control only. Neither those records nor the owner's age establish rights, consent or age for other participants. The existing preflight remains required until a verified, applicable source covers each publication and all depicted participants. There are no new forms or repeat owner-age checks. This candidate therefore does not enable unattended import. Full-video safety and independent image safety remain separate prerequisites.

## Christina pilot configuration — preparation only

Use the existing secret delivery mechanism after approval. Keep `GPOINT_SMART_IMPORT_ENABLED=false` and `GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED=false`. Set `GPOINT_IMPORT_DAILY_BUDGET_USD=1` and a conservative `GPOINT_IMPORT_MAX_CALL_USD` no greater than 1. Set `GPOINT_IMPORT_PILOT_CREATOR_IDS` to Christina's verified internal Creator ID only after independently resolving the account binding. No ID is assumed here. Configure the existing pinned DeepSeek/ZDR route, worker secret and private storage as described above. No credentials or runtime configuration are changed by this handoff.

The isolated integration fixture exercises publication without a moderator request after revision-bound evidence is seeded. This proves the publication branch only. Production still lacks a verified automatic source for per-publication rights, participant consent/age and privacy, plus approved independent full-media safety. The pilot cannot be represented as unattended until that evidence is available. The optional detector is disabled by default; sampled video frames never authorize publication.

## Final integration audit

The local candidate removes the previously proposed mandatory Misskey accessory and its release hooks. The optional detector adapter remains in the codebase. Eros source and production deployment are unchanged. GitHub main, the last successful native deployment receipt, and read-only Layer7 Core API container identity were observed at 330d09ed28fc5b4a8cd839bd4a92c3c0f0b3321f. This is historical receipt evidence; live Layer7 state still requires read-only verification in the authorized release gate.

PostgreSQL 16 isolated migration checks cover a clean migration, repeat deploy, migration-history/schema drift, and an upgrade from the prior schema with a preserved fixture and old-style writes. Integration covers duplicate events, late albums, concurrent claims, lost leases, ambiguous AI outcomes, connection changes, stale moderation and reference-aware cleanup. The browser smoke covers both approval steps. These checks do not prove live Bunny, Telegram, OpenRouter or Layer7 behavior.

## Release and rollback

Use the canonical Native First V3 exact-SHA flow after architectural review and separate OWNER authorization. The normal push can trigger production, so no push is part of this handoff. The pipeline builds immutable images, validates the approved additive migration and live database preflight, applies only the pending approved migration, deploys through Kamal and records the verified receipt. Confirm API, Bot and Worker run the intended image and receive the same disabled flag. Do not enable the pilot as part of deployment.

For rollback use the canonical verified prior deployment and immutable image identities. Keep the additive migration and its data, stop intake and drain or retain private jobs. Verify component health and private media access after rollback. Never drop the new table during an application rollback.

Before a separately approved pilot, verify the production storage endpoint, signed CDN protection, Telegram delivery, exact ZDR route and budget configuration. Test connect/disconnect/reconnect, photo, album and ordinary video intake, both moderation steps, public visibility only after approval, and failure handling on the authorized channel. Check queue depth, latency and resource usage without recording private media or captions.
