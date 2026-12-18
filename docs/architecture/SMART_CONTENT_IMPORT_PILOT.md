# Smart Content Import — pilot handoff

Status is LOCAL_PENDING_RELEASE. The pilot is disabled by default. This is a technical candidate for architectural review. No production activation is authorized.

## Flow and boundaries

The existing Telegram Bot API delivers channel posts to the API. Eligible photos, ordinary videos and album parts are staged by message identity and revision. Telegram video notes and opt-outs are excluded. The existing Redis/BullMQ worker invokes the private authenticated processing endpoint. The API downloads originals within the cloud Bot API's 20 MiB limit, generates bounded image previews or five FFmpeg frames, and makes one pinned DeepSeek request per assembled publication. Original media and audio are retained unchanged in private Bunny storage. Video frame sampling is not a full-video safety check.

An administrator first reviews each exact source revision locally for rights, consent, age, privacy and complete media. The approval is recorded against the revision and channel connection. No content is sent to OpenRouter before this preflight and current verified-adult owner checks. A changed revision requires new approval. The existing Content Policy V1 validates structured decisions and source fragments. SKIP and BLOCK never become public. Ambiguous results remain private for review. Published posts require a second, explicit administrative decision with rights, consent, age, full-media safety and content eligibility evidence. The decision and reviewer are recorded in the existing moderation audit. Imported media cannot be attached to another post or profile to bypass review. Public feed, reels and creator views read only published posts and approved profiles.

Misskey remains optional and is not required for intake. Its existing implementation and thresholds are unchanged. No automatic publication is enabled by this flow. The pre-existing non-smart path remains available when the flag is off and imported posts still require explicit review.

## Reliability and limits

The queue uses channel/message/revision identity, not file hashes. Album parts are collected after a short settling interval. Edits and late parts hide the old post immediately. A late part of an already assembled album goes to REVIEW for reconciliation rather than silently replacing the album. Disconnect/reconnect changes the connection timestamp and invalidates queued work. The final transaction locks the channel and checks the lease and newer revisions. A durable reservation prevents automatic repeated paid calls after an ambiguous outcome. Actual provider cost is recorded when returned; unknown costs retain the reservation. Upload keys and obsolete assets are journaled for delayed reference-aware cleanup. Storage must use private Bunny S3 and signed CDN access in production.

The AI request accepts at most 12 previews per publication. Larger mixed albums, captionless media, unavailable files, unsupported videos and ambiguous provider responses remain unpublished for review. There is no automatic paid retry after an attempted request. Terminal processing failures need operator investigation; preflight records expire after seven days. The cloud Bot API limits downloads to 20 MiB. No local Bot API server is introduced.

## Configuration and pilot prerequisites

Keep GPOINT_SMART_IMPORT_ENABLED unset or false until a separately authorized pilot. Existing production environment delivery supplies API, bot and worker variables. Provision through the canonical secret/configuration process, never Git or Linear:

- GPOINT_SMART_IMPORT_WORKER_SECRET, a shared high-entropy secret, and GPOINT_SMART_IMPORT_API_URL pointing to the private Core API /internal/smart-import/process endpoint.
- GPOINT_IMPORT_PILOT_CREATOR_IDS, an explicit allowlist of verified creator IDs. Establish rights and consent with the creator before adding an ID.
- GPOINT_IMPORT_MODEL=deepseek/deepseek-v4.1-flash-1214, GPOINT_IMPORT_PROVIDER set to the approved exact ZDR route, and the existing OpenRouter credential via OPENROUTER_API_KEY or GPOINT_IMPORT_OPENROUTER_KEY.
- GPOINT_IMPORT_MAX_CALL_USD and GPOINT_IMPORT_DAILY_BUDGET_USD set to approved conservative limits. Start with concurrency 1; GPOINT_IMPORT_CONCURRENCY is bounded to 1–4.
- Existing REDIS_URL, TELEGRAM_BOT_TOKEN, private Bunny S3 configuration and BUNNY_CDN_TOKEN_KEY must be available to the appropriate containers. Verify actual routing, ZDR and pricing before enabling. These are prerequisites, not verified production facts.

## Layer7 pilot checklist

1. Use the canonical GitHub Actions + Kamal release procedure only after exact-SHA architectural review and separate OWNER authorization. Verify migrations, image provenance, runtime identity and release receipt. Keep the feature off throughout deployment and rollback validation.
2. Read-only verify API/bot/worker health, private storage and signed access, PostgreSQL migration state, Redis connectivity and channel status. Check that unauthenticated and non-owner media requests fail. Confirm no Misskey dependency or Eros changes.
3. After separate pilot approval, allowlist only the authorized creator. Verify connect, disconnect and reconnect using Telegram, then submit an authorized photo, album and ordinary video. Confirm preflight, one analysis per version, pending private media, rejection and explicit approval. Check For You, Reels and Creator Profile after approval. Verify edits, duplicate delivery, channel disconnect and provider failure never publish unreviewed content.
4. Observe bounded queue depth, API/worker CPU and RAM, FFmpeg time, storage, request costs, errors and latency. Record aggregate moderation outcomes without media or captions. Expand to 1–3 models only after review.
5. To roll back, disable the pilot flag and stop intake, drain or retain private jobs, then use the canonical rollback with the previously verified immutable images and database compatibility checks. The additive migration can remain; do not drop tables or delete published data. Verify runtime health and private access after rollback. Never infer success from a receipt alone.

Local tests do not establish Layer7 capacity, real Telegram delivery, Bunny privacy, or live OpenRouter route availability. These remain explicit pilot gates.
