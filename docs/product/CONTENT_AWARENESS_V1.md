# Content Awareness V1

Smart Import requests optional English descriptions and keywords in its existing
DeepSeek calls. Each media asset gets its own description. Video descriptions are
combined from the existing frame batches. Safety validation, channel authorization,
strict ZDR, cost reservations and checkpoints remain in force. Missing or invalid
descriptions are ignored. No automatic historical backfill runs.

The additive `ContentAwareness` table links metadata to `PostMedia`; media stays
in its existing storage. The source hash binds descriptions to the asset ID and
storage key. Editing an imported post replaces its media links and descriptions;
hidden, deleted, unapproved, or no-longer-visible posts are excluded at lookup.
`insertPrecomputedAwareness` accepts separately authorized, precomputed records,
checks ownership and source identity, and skips existing rows. It makes no
provider calls and does not publish or modify posts.

Retrieval is restricted to the selected creator and the viewer's publication
destination. It supports a controlled multilingual vocabulary, ISO dates, latest
posts, explicit post links and the last discussed post. The last reference is
revalidated on every request. Up to three posts are returned. The native Eros
`gpoint_content_context` trait contains only controlled factual terms and dates;
free-form imported text never enters the prompt. The original message remains
separate. Eros may retain traits in history metadata. A missing `prompt_injected`
acknowledgement is logged without exposing the content.

## Search and limitations

Existing SearchService uses Meilisearch or PostgreSQL caption substring matching.
No Voyage integration was found in the repository. The V1 vocabulary provides
bounded cross-language matching, including Russian and selected Spanish and French
terms. It is not a general semantic search engine. Unrecognized or ambiguous
queries may return no context. A genuine multilingual embedding comparison and
its costs remain unverified; no paid embedding calls were made. Evaluate with a
labelled corpus before proposing a provider or requesting separate approval.

## Cost estimate

Read-only production aggregates at assessment time showed 18 published imported
posts, 23 media assets and 3 videos. Historical settled Smart Import usage was
141 calls costing $0.053799435, about $0.00038155 per call. This is a historical
average, not a quote for the longer output. Existing daily budget is $1 and
per-call reservation ceiling is $0.05. New descriptions add output tokens but
do not add calls to the normal import path.

For a separately approved backfill, 18 posts require at least 18 calls if each
fits one batch. Video duration/frame counts were not available in the aggregate;
the existing 3,600-frame cap and 12-frame batches give a conservative upper
planning bound of 918 calls. At the historical average this is approximately
$0.007–$0.350. The maximum sum of reservations would be $45.90, subject to the
unchanged daily budget. Actual usage can differ substantially, especially for
videos and longer output. No historical processing was started.

## Verification

Offline tests cover optional descriptions, moderation fallback, visibility,
cross-creator isolation, stale assets, reference lookup and idempotent backfill.
Synthetic PostgreSQL tests exercise 10,000 and 100,000 posts. Adapter tests verify
the outgoing trait and native SSE acknowledgement with a simulated Eros response.
Actual Eros generation and use of the facts require the project's hosted E2E;
the local mock cannot establish model behavior. No paid diagnostic was performed.
