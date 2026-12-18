# Smart Content Import — global authorized channels

The existing Telegram connection screen records an explicit, versioned rights,
participant adulthood/consent and AI-processing attestation. The server binds
it to the authenticated user, successful Telegram administrator verification,
Creator, channel and connection generation. Existing connections without this
attestation require the existing Re-verify action with the updated notice.
Historical connection status is never converted into consent.

When enabled, the Bot routes authorized connected-channel posts to the durable
queue. Text, photos, videos and albums use the same policy and publication gate.
The v2 connection attestation covers public text, photos and video. Existing v1
grants remain limited to ordinary photos until the owner uses the existing
re-verification flow. No historical consent is manufactured. The worker
rechecks ownership, verified adult owner and scoped participant attestations.

Video decoding examines every decoded visual frame in bounded batches of up to
12. The original video and audio are retained. The model assesses only the
provided frames; the importer requires every batch to be SAFE and eligible.
Decode errors, resource limits (120 seconds, 3,600 frames, 256 MiB previews),
uncertainty and incomplete coverage leave the original unpublished. This
visual assessment cannot verify audio, rights or identity and does not prove
absolute safety. Video Notes are excluded. The optional Misskey integration
is not a release dependency.

The global daily limit is USD 1 UTC, one worker slot and USD 0.05 maximum
reservation per request. Each batch is reserved in the durable cost ledger before the request.
Validated progress is checkpointed against the exact revision and frame plan.
Budget exhaustion pauses until the next UTC day. Unknown outcomes retain the
reservation and are not retried automatically. The provider route is verified against the ZDR catalog
before activation. The existing private Bunny storage and publication guards
remain mandatory. Eros and payments are unchanged.

Release uses Native First V3 without a Misskey accessory or image pull.
The protected configuration pins the DeepSeek route and safety mode. Observe real authorized posts from two independent
channels after deployment. Do not generate posts on behalf of creators or
claim a real-channel PASS from fixture tests. No consent is backfilled.
