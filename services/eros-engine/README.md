# Eros integration — pinned upstream with English patch

## Upstream and patch policy

Use the official `etherfunlab/eros-engine` v3.5.1 source at
`6c5c572c7ebf69ab945935580c40d7cfde5f4a09` as the immutable base. Keep that
upstream repository unchanged and do not create a fork. For V10.10 only, the
existing GPoint Native Release Build applies
[`patches/0005-english-noise-cancellation.patch`](patches/0005-english-noise-cancellation.patch)
to a disposable clean checkout before building the Eros image. This owner
instruction supersedes the earlier stock-only decision for this one scoped
punctuation fix; it does not authorize other Rust changes, a new workflow, a
new runtime, or a release.

The workflow pins the exact upstream Git context and the patch-set SHA-256.
The small GPoint Dockerfile uses the same pinned upstream build/runtime stages,
applies only the stored patch, and builds the existing immutable GPoint Eros
image. Its provenance binds the GPoint candidate and exact upstream Git
material. Deploy preflight verifies those identities and runs the existing
synthetic Eros/SQLx E2E on the built digest. No local Docker build is needed on
Mac.

The patch and removal criteria are documented in [`patches/README.md`](patches/README.md).
The retired patches 0001–0004 have been removed from the working tree; their history is retained in Git. Patch 0005 is the only active patch.

The v2.11.3 candidate preserves patch 0005: repetition.rs is byte-identical to v2.11.2. The entire upstream SQLx migration tree is unchanged, with head 0097. Preserve the protected backup/restore and exact ledger gates described in
[MIGRATION_AUDIT.md](MIGRATION_AUDIT.md).

## Native view extraction

The production model config enables the upstream v3.4 views reader with the
existing OpenRouter DeepSeek analysis model. It reads batches of 60 lines;
the idle sweep can also read 20 or more unread lines after 24 hours. Views
are separate from existing memory and enter prompts only when the upstream
scope and affinity rules admit them. The prompt requests explicitly stated,
non-sensitive preferences only. Upstream validates operation structure and
evidence references, not the semantic safety of model-generated text.

On the first disabled-to-enabled transition the release runs the stock
`backfill-views --skip-history` after the protected database lifecycle and
before installing the config. This advances only view-reader cursors and
does not call a model. Subsequent enabled releases do not move cursors.
Do not run a historical backfill. If initialization fails, stop before
installing the config and follow the existing recovery procedure.

The existing disposable Eros E2E exercises a new 60-line batch with the local
deterministic worker, checks the stored evidence and subsequent native chat
prompt, and verifies the previous synthetic memory remains. It does not test
the hosted model's semantic judgment or incur provider charges.

The reader incurs a model call per batch, plus any retries. At the
[OpenRouter listed model rates](https://openrouter.ai/deepseek/deepseek-v4-flash-0731)
of $0.0458/M input and $0.27/M output tokens, an illustrative 10,000 input
and 4,096 output tokens costs about $0.00156 per call. Actual input length,
provider rates, retries and idle batches change the total. Review existing
generation usage and view extraction events after an approved activation.

## v3.4 migration

The native release accepts only the confirmed v3.3.2 SQLx ledger, folds
versions through 109 using the stock migrator, and adds 110 and 111. Existing
data is retained. The protected Eros-only backup and matching old config
remain the recovery boundary. The obsolete legacy judge mode is removed;
the official ghost_chance=1.0 setting preserves prior rule silence without
enabling a judge. The existing streaming endpoint and paid task settings
are unchanged. See [MIGRATION_AUDIT.md](MIGRATION_AUDIT.md).

## v3.3.2 migration (historical)

The native release stops the verified old Eros role, snapshots its model
configuration, and takes and restores an encrypted Eros-only backup. The
isolated rehearsal and live application use the same official 3.1.5, 3.2.2
and 3.3.2 migrators in order. Each SQLx ledger is checked against its exact
upstream history, including the two baseline folds. See
[MIGRATION_AUDIT.md](MIGRATION_AUDIT.md) for recovery boundaries.

The model configuration uses the upstream v3.3 scan contract and legacy
judge mode. View extraction remains disabled, so the upgrade does not start
paid historical message extraction. No GPoint financial tables are migrated
by this Eros lifecycle.

## Existing Worker adapter

Stock Eros supports OpenAI-compatible provider endpoints in its model config.
GPoint supplies a provider endpoint outside Eros. The adapter places a
short-lived, signed GPoint identity in the stock `audit.user` field. The GPoint
gateway validates tenant, user, persona and relationship claims before queueing
work on the existing GPOINT lane. A stable request ID is derived for each
distinct provider request so stock Eros calls made during one user turn do not
collide in GPoint idempotency. GPOINT AGATA work keeps priority, so Eros can
wait if that lane stays busy. The configured Codex Local/Product Worker route
must be confirmed in a permitted real integration run; this change does not
alter its installed configuration.

## Upstream constraints and safety gates

- Stock server startup currently requires the `OPENROUTER_API_KEY` environment
  variable to exist before loading its model config, even for a custom-only
  route. The local Compose E2E sets it to an empty value; every configured task
  routes to the internal GPOINT endpoint and the Docker network has no egress.
  No credential or hosted provider is used. Any deployed configuration still
  needs an OWNER-approved supported provider setup.
- Eros SQLx migrations use the default `public._sqlx_migrations` ledger. Keep
  Eros in a dedicated database; do not share the GPoint or AGATA database.
- Historical patch audit: `0001` changed provider startup/config behavior;
  stock Eros boots for this synthetic E2E with the required variable empty and
  all model tasks routed to GPOINT. `0002` moved the SQLx ledger; that is
  unnecessary when Eros owns a dedicated database. `0003` implemented the
  GPOINT bridge inside Eros; it is replaced by the external GPoint provider
  adapter. `0004` attempted to fence a delayed memory write after archive; it
  remains an unverified stock-engine race, not an applied patch. These
  historical patches have been removed; only patch 0005 (English history
  preservation, updated in V10.28) is applied to the pinned source.
- Stock Eros's relationship archive endpoint soft-deletes sessions and removes
  some relationship memory, but deliberately retains transcript history.
  OWNER withdrew a stock full-erasure API as a separate ME-36 Pilot and version
  selection prerequisite. Do not fork or patch Eros to add it. Applicable GPoint
  consent, age assurance, disclosure, data handling/retention/deletion,
  access-isolation, backup and recovery requirements remain active; this decision
  does not claim that stock Eros provides a full-erasure endpoint. The initial
  pilot remains synthetic-only in a dedicated Eros database, with no real user
  data. The v2.8.4 candidate retains stock Eros v2.8.1's native `voyage-4-lite` embedding
  route at 512 dimensions. The retired Qwen/Ollama and Eros Relay services,
  deployment configs, and production fallbacks have been removed. The
  production model configuration routes chat through native OpenRouter
  (`deepseek/deepseek-v4.1-flash-1017`) and analysis through
  `deepseek/deepseek-v4-flash-0731` on the existing analysis tasks, using v2.10.3 example model chains and native Voyage embeddings.
  The existing GPoint chat model, tested token budgets, and attribution
  prompts remain unchanged. The direct DeepSeek credential is retained
  separately for recovery; there is no new runtime service.
  Task-scoped OpenRouter body rules retain JSON object for group,
  world and world stories directors. World stories uses an explicit complete
  output contract and 8192 output tokens. The previous provider configuration passed synthetic checks; the new
  analysis model has not yet been verified by real provider calls. Stock Eros
  does not enforce complete-field preservation before persistence. The earlier
  test-only risk acceptance does not prove quality on the new model. No database
  reset is part of this upgrade. Only the group director prompt changes, using
  the two upstream v2.10.3 seven-member compatibility lines.
  A successful story round must persist `last_run_at`; repeated parse failures
  leave it due again on the next sweeper tick and incur further provider cost.
- Stock `classify_session` performs model/extraction and embedding before an
  unconditional memory upsert; archive deletes relationship memory. A delayed
  write crossing archive is a plausible data-resurrection risk, not a proven
  failure. It needs a synthetic reproduction and an upstream-compatible
  lifecycle solution before data deletion can be relied on. Transcript
  retention after archive itself is expected behavior.
- The pilot allowlist is synthetic and contains exactly one test user and one
  test creator. No normal user is routed to Eros, and no AutoWrite/memory-policy
  change is made here. The ordinary Native First V3 + Kamal 2 release owns
  component selection and steady-state Eros upgrades. Compose is used only by
  the disposable local test harness, not as the production deploy path.

## Local verification boundary

`run-local-e2e.sh` uses two disposable PostgreSQL databases, internal-only
Docker networking, synthetic identities/data, and a deterministic local Worker
fixture. The run passed a 15-turn dialogue, server age/consent gates, GPoint API
history, stock Eros extraction and durable recall, a 14-message gap, provider
context, existing GPOINT queue routing, and persistence of history and durable
memory rows after Eros restart. It also verified that a second JWT subject sees
no first-user sessions and receives HTTP 403 for a foreign session. The
GPoint inference queue's tenant RLS integration test also passes using the
`NOBYPASSRLS` `gpoint_worker_test` role. Eros itself has no per-user database
RLS policies, so its user isolation is verified at the stock HTTP API boundary,
not with Eros database RLS. The GPoint API has no connection or SQL grants to
the Eros database; product read receipts live in the GPoint database and store
only user/creator/session/message IDs plus `readAt`, never message bodies. The
post-restart recall check passed.

A separate disposable-catalog probe against the pinned stock image found all 34
ordinary and partitioned `engine` tables with RLS enabled, none with `FORCE ROW
LEVEL SECURITY`, and no policies. The actual `eros_runtime` role has
`BYPASSRLS` and can see the seeded persona; a role with equivalent table grants
but `NOBYPASSRLS` sees zero seeded persona rows, while `/healthz` still returns
`ok`. This is not per-user isolation: it is an RLS configuration that requires
the runtime role to bypass policy enforcement. The runner now checks every
ordinary and partitioned table, confirms the runtime-visible row count, and
reports this result explicitly. It remains a hard VPS-pilot security blocker.
This is a stock-engine integration E2E with a fixture provider, not real Codex
inference. It does not prove Mac Product Worker availability, VPS resource
needs, or production performance.

The pinned stock source compiled with the isolated `rust:1.98` build image; its
offline `print-openapi` command and full local Compose E2E passed. Evidence:
`LOCAL_E2E_STOCK_EROS_IMAGE=PASS`, `LOCAL_E2E_15_TURN_DIALOGUE=PASS`,
`LOCAL_E2E_MEMORY_EXTRACTION=PASS`, `LOCAL_E2E_DURABLE_MEMORY=PASS`,
`LOCAL_E2E_MEMORY_RECALL_RESPONSE=PASS`,
`LOCAL_E2E_PROVIDER_CONTEXT=PASS`, `LOCAL_E2E_RESTART_HISTORY=PASS`,
`LOCAL_E2E_STOCK_API_USER_ISOLATION=PASS`,
`LOCAL_E2E_GPOINT_QUEUE_RLS_TENANT_ISOLATION=PASS`,
`LOCAL_E2E_MEMORY_RECALL=PASS`, and `LOCAL_E2E_CLEANUP=PASS`.
That historical run used the v2.2.1 `memory_extraction` config. It does not
validate the new v2.7.0 `dreaming_scan` and `arc_rewrite` configuration; the
v2.8.4 Docker/PostgreSQL E2E has not yet run in this worktree.
`OPENROUTER_API_KEY` was empty, with no credential; the inference test network
had no egress. Real inference was not run. The GPoint queue tenant RLS test
passed with a non-bypass worker role; Eros has no per-user RLS, and the API
fixture's `BYPASSRLS` receipt access is not a production isolation check.

The deterministic fixture run is not a real Codex Local E2E. A later bounded
attempt made one Codex CLI invocation and stopped on its first network error;
no model response was received and no follow-up inference was sent. On
2026-10-23, read-only host diagnostics found `chatgpt.com` resolving to
`240.0.0.48` and `api.openai.com` to `240.0.2.128`, both in the non-public
240.0.0.0/4 range. The configured resolver was classified as private and the
route used a `utun` interface. An unauthenticated HEAD to `chatgpt.com` returned
403; the request to `api.openai.com` timed out during connection/TLS. This
identifies a current network-path blocker but not the specific resolver,
tunnel, or policy responsible. No DNS, VPN, route, or Worker settings were
changed. A new limited OWNER grant is required after the network path is
confirmed healthy.

The adapter provisions Creator personas through stock v2.8.1 `POST /svc/v1/genomes` and uses stock
`POST /comp/chat/start` to create or resume a user instance. GPoint stores the
creator-to-genome and user/creator-to-instance mappings in its own database;
runtime persona and relationship operations no longer query Eros tables. The
synthetic E2E follows the same path. A stored instance mapping is passed back
as `instance_id`; upstream requires that instance to still be active and does
not reactivate it. A missing mapping uses `genome_id`, which can create or
reactivate an archived instance. Since stock session listing omits archived
sessions and genome IDs, an initial rollout must use a fresh, dedicated Eros
database with no historical instances. Existing Eros history cannot be safely
mapped through the public API alone. Each enabled creator profile also needs
its `erosGenomeId` confirmed by the stock genome-write API before routing is enabled.
GPoint records a stable UUIDv5 mapping and durable provisioning job in its own
database. The existing API process claims due jobs with a short database lease,
calls Eros outside any database transaction, then persists the confirmed UUID
in a short transaction. Failed calls retry with bounded exponential backoff;
the same caller-supplied UUID makes retries idempotent. The same job path
recovers connected Creator profiles missing a mapping. No Eros database SQL
access or additional worker/broker is used.

The stock API has no operation for selected-message read receipts or unread
counts, and `POST /comp/chat/{session_id}/read` marks the whole session. The
GPoint adapter therefore indexes assistant message IDs returned by the stock
history API and stores UI read timestamps in GPoint-owned metadata. The send
route records each returned assistant ID; history and inbox reads reconcile
IDs from the latest history page. Read acknowledgement checks that every
requested ID was previously observed for the authenticated GPoint user,
creator, and Eros session. This preserves visible-message-level semantics
without direct Eros SQL or a broad Eros DB role. Reconciliation is bounded to
the pages the UI/inbox reads; historical sessions or messages outside those
pages are not backfilled and are not claimed to have exact unread counts.

Stock Eros has no per-user database RLS policies. Its public HTTP handlers
scope session and message operations to the authenticated Eros user, which the
adapter maps deterministically from the GPoint account. The local API-isolation
test verifies that HTTP boundary. Removing receipt SQL closes the direct
cross-service database bypass, but it does not fix Eros runtime `BYPASSRLS` or
provide per-user database isolation. This is accepted only for the isolated
single-synthetic-user pilot; it remains a hard gate before any real-user
access.

Before the protected production Apply, verify the stock image SHA and
provenance, dedicated database ownership, SQLx migration compatibility, ACL,
backup and restore, network boundaries, provider route, existing GPOINT Worker
compatibility, VPS resource headroom, and AGPL-3.0 distribution/source
obligations. The Apply includes a short synthetic runtime check of API,
dialogue, durable memory recall, and the existing Mac Product Worker before
Messages routing changes. Any later real-user access must meet the applicable GPoint
consent, privacy, retention and deletion obligations; the withdrawn full-erasure
API prerequisite must not be reintroduced under another name. Mac resource
measurements are directional evidence and cannot replace a VPS load measurement.

## Release and pilot boundary

The initial AGATA-to-Eros transition uses the existing protected Native First V3 Deploy and Kamal 2.
It starts Eros while AGATA remains available,
checks API, dialogue, durable memory recall, and the existing GPOINT Mac Product
Worker with synthetic identities, then changes Messages routing and stops the
AGATA API and Memory Worker only after those checks pass. Failure restores the
previous route and AGATA services; it never downgrades either database. Keep the
AGATA database and its existing 102 messages intact for recovery. Do not copy
conversation history or memory rows into Eros and do not drop old data or
schemas during cutover. The production Apply plan and data impact must be shown
to OWNER before the first production mutation; the protected Apply requires a
separate current authorization.

GPoint Messages uses one global policy: users must be 18 or older, accept the
current GPoint Terms of Use at `https://gpoint.one/terms` and Privacy Policy at
`https://gpoint.one/privacy`, and acknowledge the current AI disclosure. The
document versions and each confirmation are stored for audit. Legacy AGATA
regional policy rows remain untouched and never select GPoint runtime rules.
Previously active consent rows are retained in the GPoint audit history, with
only the newest confirmation left active; age assurance is selected by its
latest version without a regional filter.

After accepted cutover, Eros upgrades use the existing GPoint Native First V3
workflow and Kamal 2. Eros, Core, AGATA, and Mini App retain independent version
and deployment scopes. Core-only or Mini-App-only releases leave Eros untouched;
Eros-only releases leave the other components untouched unless a verified
compatibility dependency is explicitly included in scope. Stock SQLx migrations
run only when the selected Eros version requires a schema change and only after
the existing Deploy gates verify the exact migration set, compatibility,
backup/restore and recovery plan. Database rollback is never automatic.

The local Compose harness is only a disposable test environment. It does not
define production topology or deploy procedures. Historical V5 Prepare/Deploy,
Compose production Apply, and separate release-controller instructions are not
part of the current GPoint Eros release contract.

## Local database recovery rehearsal

A disposable stock-image rehearsal applied SQLx migrations, created a synthetic
marker, produced a custom-format PostgreSQL snapshot, restored it into an
isolated database, verified the marker and migration ledger, and checked the
migrator ownership. The rehearsal validates the local snapshot/restore mechanics
only; it is not production evidence and does not authorize a database swap.

The protected production Apply requires a fresh, exact-SHA recovery plan and
backup/restore verification for its dedicated Eros database. Steady-state
version rollback may restore a compatible stock image but must not downgrade the
SQLx database. If a migration is incompatible with the prior image, block image
rollback and use the approved forward-recovery plan.

## Downstream compatibility review: Eros 2.11.2 / Character 1.6.1 (ME-80)

For each future Eros pin change, review every intervening official release and migration guide before publication; include compatible downstream changes in the same release where possible. Record which capabilities are automatic, which require an existing client/config update, and which are not part of the current product surface. Do not equate a pin change with a completed integration.

- Character 1.5, 1.6 and 1.6.1: accept all native versions 1 through 1.6.1, author new cards as 1.6.1, expose all 22 new metadata fields and the official 26 worlds plus species in the existing My AI editor. Attachment uses native `avoidant` true/false/absent (secure); empathy false is distinct from absent. Preserve unknown extensions, existing prompts, UUIDs, relationships and memories. No bulk rewrite or new schema.
- Affinity 5.1 and SQLx 0097: already delivered by ME-79. Current GPoint message DTOs do not expose affinity scores or signed tiers, so no client range clamp or label enum needs widening. Do not change memory scope or reset stored relationships.
- Native life events, new worlds, scene and caption fixes: handled in the pinned engine; GPoint's present text/history/reaction adapter does not maintain an event/action allowlist or render a separate event catalog. No compatibility rewrite of text streaming or reaction parsing is required. Structured give/action and invitation buttons are not implemented in the existing GPoint text-only chat; the upstream guide explicitly permits ordinary-message handling of new life choices. This release does not add a new action API/UI. Optional image composer and wardrobe steward tasks are not enabled in the production config; their custom prompt migration is therefore not applicable. No model or task activation changes.
- Verification: shared authoring contract, API parser/default and stable-id provisioning, browser save/reload, and a disposable stock Eros POST/PUT regression. The stock regression runs with the existing Eros-specific synthetic gate when selected; do not claim it ran during a Core/MiniApp-only deploy unless workflow evidence confirms it.

Official references: [releases](https://github.com/etherfunlab/eros-engine/releases), [card 1.5](https://github.com/etherfunlab/eros-engine/blob/v2.11.2/docs/migrating/v2-11-0-card-1-5.md), [Affinity 5.1](https://github.com/etherfunlab/eros-engine/blob/v2.11.2/docs/migrating/v2-11-1-affinity-5-1.md), [card 1.6](https://github.com/etherfunlab/eros-engine/blob/v2.11.2/docs/migrating/v2-11-1-card-1-6.md), [card 1.6.1](https://github.com/etherfunlab/eros-engine/blob/v2.11.2/docs/eros-character/eros-character-v1.6.1.md).

## Downstream compatibility review: Eros 2.11.3 / Character 1.6.2 (ME-82)

Official upstream 3c6c080698c5662d5d060879fe8a78d3f1a83226. Native relationship changes, actions and world classes run upstream without a GPoint behavioral fork. New authoring accepts all 65 official worlds and fighting/camping preferences; cards 1 through 1.6.1 remain readable, unknown metadata and stable genome IDs preserved. World classes and defaults are derived by Eros, not written to cards. No automatic card rewrites, model or config changes. No SQLx migration delta. The stock E2E and protected migration/ledger gates remain required.

## Downstream compatibility review: Eros 3.1.1 / Character 1.7.3 (ME-90)

Exact official pin e57890ea4b8ff45a5bd52c8f1a723b833f051c39; patch 0005 and production model/config unchanged. Character envelope accepts all earlier versions and 1.7–1.7.3; native authoring supports the official 82 world keys (57 places, 25 premises), composite settings, four added boolean fields and six taste fields. Existing guided editor, unknown metadata and stable Genome IDs remain intact. No bulk rewrite. Upstream changes world semantics and goodwill; protected preflight blocks the identified incompatible stored world cases. Migrations 0098–0099 require exact ledger, backup/restore and stock rehearsal. See MIGRATION_AUDIT.md and upstream migration guides. No runtime success claim until canonical Verify.

## v3.1.2 candidate (2026-12-14)

Official a829848d99fec031979fb767088e9e6984e13295: the outdoor action group expands and honors the existing outdoorsy preference, after action-specific tastes. Genome stays 1.7.3; no wire or migration changes. All 23 SQLx migration blobs and the source of patch 0005 match v3.1.1. Production LLM configuration and existing cards are unchanged. Exact live ledger head 99 and zero pending migrations required; hosted Eros preflight and Runtime Verify remain mandatory.
