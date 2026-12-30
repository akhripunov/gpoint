# Content Awareness hybrid search

## Operation

GPoint keeps English visual descriptions in PostgreSQL. The migration adds
pgvector storage, a durable indexing queue, and a usage ledger.
A database trigger invalidates an embedding when its description or owner
changes. Metadata-only updates do not reindex the same description.
Existing rows are queued once. The existing API process claims bounded
batches with leases. It never calls a provider inside a database trigger.
The index is separate from Eros memory and Genome.

Search first checks publication visibility and source identity. Explicit
post references, contextual follow-ups, and unique exact text matches avoid
a query embedding. Semantic search is used only for explicit publication
questions and only when the creator's visible index is complete. Weak or
ambiguous semantic results are rejected. Text search remains available
when the provider, budget, or index is unavailable. The final result is
revalidated against the current publication and destination permissions.

Only bounded, validated visual observations enter the native
`gpoint_content_context` prompt trait. The adapter checks the
`prompt_injected` event. A missing match gives Eros a bounded abstention
instruction. Actual answer fidelity still requires real Dialogue Lab
acceptance after an authorized release.

## Privacy and activation

The feature is off by default. Activation requires all of the following
environment values in the existing API environment.

- `GPOINT_CONTENT_VOYAGE_ENABLED=true`
- `GPOINT_CONTENT_VOYAGE_PRIVACY_CONFIRMED=true`
- `GPOINT_CONTENT_VOYAGE_API_KEY` provisioned through the approved secret mechanism
- `GPOINT_CONTENT_VOYAGE_MICROUSD_PER_MILLION` optional reporting rate in microdollars per million tokens, default 20000

The privacy flag is an operator attestation, not automatic verification of
the Voyage account. Confirm the provider's data retention settings,
processing agreement, permitted data categories and user disclosures before
enabling. Voyage's zero-retention setting requires an account administrator's
confirmation. See https://docs.voyageai.com/docs/faq.

Document requests contain validated English visual descriptions. Query
requests contain only the current bounded search text, with URLs, email
addresses, handles and numbers removed. No user ID, creator ID, full history
or media is sent. Redaction cannot guarantee removal of names or sensitive
free text. Do not enable until this residual risk is approved. Request bodies
and provider credentials must not be logged. Query embeddings are cached
in process for at most 60 seconds under a SHA-256 key.

There is no separate daily monetary limit for Content Awareness. The UTC
usage ledger records requests, provider-reported tokens and estimated cost at
the configured reporting rate. Failed or unreported requests remain
unconfirmed for reconciliation against the provider invoice. The estimate
does not represent a billed amount. Existing general financial controls and
the separately approved $0.50 ME-124 testing budget remain in force.

Only the Core API receives the root-owned, mode-0600
`/opt/gpoint/env/content-awareness-voyage.env` through the existing Kamal
env-file mechanism. Provision it through an approved secret channel with a
scoped API credential only after verifying the existing Voyage organization's
opt-out and data-processing requirements. Do not copy the Eros-only key or
assert privacy without evidence. Verify file ownership, permissions and
required settings without printing values. Missing configuration blocks
activation.

## Deployment and recovery

The migration requires pgvector and permission to create the extension,
tables, index, function and trigger. Verify the installed extension version,
permissions, migration checksum, backup and restoration in the canonical
release rehearsal. The migration is transactional and queues metadata only.
No production migration or release has been run for this candidate.

Database changes require an explicit OWNER risk contract under
`docs/RELEASE_AUTHORIZATION.md`. Confirm the exact production baseline,
approved migration and secret provisioning before release. A rollback of
application code can leave the additive tables and trigger in place.
Disable the feature to stop provider traffic. Do not downgrade the database
or delete indexed data as an improvised rollback.

## Local verification

The unit tests run with the API suite. Disposable PostgreSQL and pgvector
checks use PGlite and do not connect to production. Install
`@electric-sql/pglite@0.6.4` and
`@electric-sql/pglite-pgvector@0.2.0` into a temporary npm prefix, then set
`PGLITE_MODULE_ROOT` to that prefix and run the following commands with the
workspace's tsx loader.

- `node --import tsx apps/api/test/content-awareness-pg.integration.mjs`
- `node --import tsx apps/api/test/content-awareness-load.mjs`

The load test uses synthetic 512-dimensional vectors and exact scoped
cosine scans at 10,000 and 100,000 rows. WASM timings do not predict native
production latency. The offline benchmark consumes an authorized corpus
and previously captured vectors without provider calls. Its results do not
substitute for a representative production acceptance test.

## Evaluation and limitations

The synthetic calibration and earlier control sets contain eight fictional
descriptions. Those results were inspected while improving visual query
routing. They are no longer independent acceptance evidence.

A new control set was prepared before requesting its vectors. It contains
ten fictional descriptions, 30 relevant questions in English, Russian and
Spanish, and eight negative controls. With the current implementation,
text returned Top-1/Top-3 of 4/30, Voyage 26/30 and 27/30, and hybrid 27/30
and 28/30. All three rejected the eight negative controls. Hybrid reaches
90% Top-1 and 93.3% Top-3, below the 95% Top-3 target. OWNER accepted these
results for controlled practical testing. These synthetic results cannot
establish actual Eros response quality.

The local pgvector WASM test measured approximately 91 ms median at
10,000 rows and 992 ms at 100,000 rows, including completeness checks and
exact scoped ranking. These are five synthetic single-creator samples per
size, excluding network and provider latency. Production hardware and
concurrent load require separate validation.

Five isolated requests used synthetic inputs only and returned 1,810
tokens in total. At the published $0.02 per million tokens, the incremental
list-price estimate is $0.00003620 before any free allowance. This is not
an account billing receipt. The approved $0.50 test budget remains separate
from production usage accounting.

For planning, at 100 tokens per description, indexing 10,000 and 100,000
descriptions costs approximately $0.02 and $0.20 respectively at list
price. At 30 tokens per uncached query, one million query embeddings cost
approximately $0.60. Database, hosting and other model costs are excluded.
