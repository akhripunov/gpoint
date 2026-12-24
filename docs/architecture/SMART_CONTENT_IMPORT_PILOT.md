# Smart Content Import — global authorized channels

All users confirm 18+ at bot or Mini App entry. The self-attestation is
stored once on the GPoint user account. Existing valid verified age records
and chat self-attestations permitted by the active policy are reused.
A recorded rejection, minor or expired status prevents access.

Connecting a channel through the existing Telegram flow confirms the
owner's rights to channel content for import and the disclosed AI processing.
The server verifies the Telegram administrator and bot permissions before
marking the channel connected. The connection flow records the rights declaration for that channel and
connection generation, including the disclosed AI processing. No separate AI confirmation is requested. The import
worker still sends eligible content to the configured DeepSeek provider for
analysis and translation under the existing ZDR configuration. Existing
connected channels use recorded grants only. A connection alone cannot prove
a historical rights declaration.
No historical consent event is fabricated. A connection does not establish
the age, rights or consent of other participants. Ordinary content can proceed
with a recorded rights and AI-processing grant and an affirmative ordinary-content assessment. Intimate
or uncertain material requires applicable participant evidence or stays in REVIEW.
Uncertain privacy, rights or safety results remain unpublished.

The policy's `minConfidence` is shared by the prompt and server validator.
Confidence must be reported honestly. An IMPORT below the threshold is
rejected, and a model may return REVIEW at any confidence. Fashion framing,
clothing, clothing adjustment and poses alone, including in combination, do
not establish intimate scope. Concrete safety concerns and applicable
participant evidence requirements remain enforced.

Before each provider call the job records the prompt version and SHA-256
fingerprints of the exact system message and serialized request body in
`result.requestFingerprints`, with batch and attempt. These records contain
no raw caption, image, provider response or credential. The same analyzer
builds diagnostic and production requests. A fingerprint is evidence of
request identity and does not establish a correct classification.

The existing administrator retry endpoint also permits a single re-evaluation
per policy revision for a current, ungrouped participant-scope REVIEW with
a linked settled cost event and no existing post. It records the previous
event and the policy revision and audits the administrator action. Unknown
costs, stale sources, other decisions and repeat attempts remain blocked.
The worker rechecks channel authorization and all normal budget, safety and
publication gates before any publication.
For stored photo jobs, the retry verifies the original revision SHA after
restoring the legacy Telegram field order when JSONB reordered keys. A
nonmatching SHA remains ineligible.

When enabled, the Bot routes authorized connected-channel posts to the durable
queue. Text, photos, videos and albums use the same policy and publication gate.
Waiting jobs resume when the owner completes the entry age confirmation.
The independent content checks and release flags remain in force.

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
