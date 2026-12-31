# Eros v3.4 → v3.5.1

The native migrator first runs the official v3.4.2 image pinned by digest
and verifies the exact 0,110,111,112 ledger. The candidate then folds the
baseline and applies 113 and 114. Target ledger: 0,113,114; SHA-256
`67dba51e7464528208676d2327471caca778e95002e0a04f3535932ff45be1e1`.
The original ledger SHA-256 is
`c95e0113980d9828c09c0bec251701e7822fbceee4c4a5a3c57439e72ec18a71`.
All entries are checked against the official SQL files' SHA-384.

The verified Eros role is stopped before the encrypted backup. The native
pipeline restores and rehearses both stages on an isolated database, checks
existing table counts, then applies the same stages to the dedicated Eros
database. No SQL downgrade or ledger unfolding is supported. Recovery uses
the verified Eros-only backup and matching old image and configuration.
Event Scriptwriter and World Town Posts remain unconfigured; existing cards
are retained without phases. See upstream migration guides
`v3-4-2-her-asks-style-text-and-the-world-reads.md`,
`v3-5-migration-baseline.md`, `v3-5-event-scriptwriter.md`,
`v3-5-card-2-0-phases.md` and `v3-5-1-world-town-posts.md`.

# Eros v3.3.2 → v3.4 release migration

Official v3.4 commits a ledger-only fold through 109, then applies 0110
(chat turn merge) and 0111 (user bio). Neither rewrites user rows.
Source history must match the v3.3.2 table below; target is exactly
0,110,111 with SHA-256 03ddf00973d65e3f45ba5ae06f4bbd142a4729fbba19ab5d2f89863a659e4704.
The canonical backup, isolated restore, rehearsal and live Apply are mandatory.
The old role is verified and stopped, with its config snapshotted. Recovery
uses the verified Eros-only backup and matching old image/config; no SQL
downgrade or ledger unfolding. See upstream
docs/migrating/v3-4-migration-baseline.md and v3-4-legacy-judge-removed.md.

# Eros v3.1.2 → v3.3.2 release migration

The live source ledger must match upstream versions 0, 78–99 exactly. The
official sequence is 3.1.5, 3.2.2, then 3.3.2. The latter two stages fold
the SQLx ledger into a new baseline. The scripts validate every version,
description and SHA-384 checksum after each stage. The canonical history
SHA-256 values are:

| Version | Upstream SHA | Ledger SHA-256 |
| --- | --- | --- |
| 3.1.2 | a829848d99fec031979fb767088e9e6984e13295 | 15151a60af1ae2597532480423b4c6109081e1de985eda93318771b07ede06da |
| 3.1.5 | a3ae2bcf0bfdd0eafb0fa8742f0716d6cc9e7029 | f7db69f164da22bb14c6047d806fd4e7ba526d14f59bd721c8eb96e49b32a05f |
| 3.2.2 | 1e9764192c29a9880dc26e2c8254fdf6b2680763 | c23e643d5ee497bcb015e6ecca26dc7155a2a6b118373d422d68d9db36bcfde1 |
| 3.3.2 | 64a81b0c9f26ca5a48ff9cc015c4ab70543498f1 | c688b9f8a94e4098740d85053d0052f99cf362a580d766c88d5e27deb2f667fc |

The protected deployment stops only the verified Eros role before taking
the encrypted backup and testing its restore. It snapshots the old model
configuration under the protected Eros backup directory. If migration
fails or a checkpoint is ambiguous, stop and inspect the ledger. Do not start
an older image against a partially migrated database. Recovery after a
committed destructive migration requires restoring the verified Eros-only
backup and matching old image and configuration through the canonical
recovery procedure. Never restore the shared GPoint or AGATA databases.
The backup is the recovery boundary for writes after the stop.

Official migration guides are in the pinned upstream repository under
`docs/migrating/v3-2-0-migration-baseline.md` and
`docs/migrating/v3-3-insight-3-0.md`.

# Eros migration audit (synthetic database)

Measured 2026-10-16 in disposable PostgreSQL database
`eros_gpoint_shared_synth_20261016` after applying the current 18 GPoint Prisma
migrations, AGATA Alembic through `agata0011`, and Eros migrations `0..71`.
Sizes are `pg_total_relation_size` on mostly empty test tables, including their
indexes; they are not estimates of production data volume.

| `engine` table | Total size | Purpose |
| --- | ---: | --- |
| `_sqlx_migrations` | 72 kB | Eros-only SQLx migration ledger. |
| `character_insights` | 16 kB | Current extracted character-state fields. |
| `character_insights_events` | 56 kB | Append-only character insight extraction history. |
| `character_insights_snapshot` | 24 kB | Versioned character-insight snapshots. |
| `chat_images_events` | 48 kB | Image generation/edit request and result events. |
| `chat_messages` | 120 kB | User and assistant conversation messages. |
| `chat_session_members` | 16 kB | Membership for multi-participant sessions. |
| `chat_sessions` | 40 kB | Conversation session ownership and state. |
| `chat_turn_queue` | 32 kB | Durable chat-turn queue, claims, and retry state. |
| `chat_vision_events` | 48 kB | Vision input and processing events. |
| `companion_affinity` | 40 kB | Current relationship/affinity state per user and persona instance. |
| `companion_affinity_events` | 48 kB | Relationship state transition history. |
| `companion_decision_events` | 56 kB | Companion decision and orchestration event history. |
| `companion_insights_events` | 56 kB | Extracted companion insight change history. |
| `companion_insights_snapshot` | 24 kB | Current companion insight snapshot. |
| `companion_memories` | 1112 kB | Relationship/profile memories with `vector(512)` embeddings. |
| `error_handling_config` | 32 kB | Configured response to classified generation errors. |
| `human_insights` | 56 kB | Structured human/user insight state. |
| `human_insights_snapshot` | 24 kB | Versioned human insight snapshots. |
| `llm_generations` | 32 kB | LLM generation audit and usage records. |
| `persona_genomes` | 16 kB | Shared persona definitions and authored prompt data. |
| `persona_instance_items` | 32 kB | User/persona-instance-specific persona items. |
| `persona_instances` | 32 kB | User-owned active persona relationships. |
| `persona_story_events` | 24 kB | Persona story event history. |
| `persona_story_insights` | 24 kB | Current extracted persona-story insights. |
| `persona_story_memories` | 1104 kB | Story-scoped memories with vector indexes. |
| `user_insights` | 16 kB | Structured user insight state. |
| `user_insights_events` | 56 kB | User insight extraction history. |
| `user_insights_snapshot` | 24 kB | Versioned user insight snapshots. |
| `world_enrollments` | 8192 bytes | Enrollment and feature state in the world layer. |
| `world_memories` | 1104 kB | World-scoped memory fragments with vector indexes. |
| `world_post_comments` | 24 kB | Comments attached to world posts. |
| `world_posts` | 40 kB | Generated/published world posts. |
| `world_states` | 16 kB | World state and scheduler checkpoints. |
| `world_worldviews` | 16 kB | Current world/persona worldview state. |

**Count:** 35 tables in `engine`, all with RLS enabled; none used
`FORCE ROW LEVEL SECURITY` in Eros. AGATA's schema separately had 39 tables,
with 38 forced-RLS tables after its current migration chain.

`public._sqlx_migrations` is separate: 32 kB in this fixture, with exactly one
synthetic sentinel row at version `424242`, `relrowsecurity=false`, and `SELECT`
grants for the synthetic `anon` and `authenticated` roles. After Eros
migrations, the row, RLS state, and both grants were unchanged. GPoint's
`public._prisma_migrations` remained at 18 applied revisions; AGATA's
`agata.alembic_version` remained `agata0011`. The `vector` extension remained
installed in `public`. The representative public GPoint RLS fixture retained
both `relrowsecurity` and `relforcerowsecurity` and its authenticated grant.

The GPoint Eros gateway adds `engine.eros_inference_jobs` through the GPoint
Prisma migration `20261016120000_eros_worker_queue`. Its schema is owned by the
GPoint repository, not by the upstream Eros migration chain. It stores bounded,
short-lived bridge requests, lease state and responses. The migration now
enables and forces RLS with a transaction-local `app.tenant_id` policy. A
disposable PostgreSQL check using a non-superuser role verified that missing
tenant context sees no rows, tenant A sees only its own row, and tenant B cannot
see or update tenant A's row.

**Follow-up checks (2026-10-16):** a fresh Eros-only database applied all 72
Eros migrations and a repeat migration invocation succeeded. A separate
disposable database applied all 19 current Prisma migrations and all 11 AGATA
Alembic revisions; repeating both deploy commands was a no-op. That database
also retained a synthetic `public._sqlx_migrations` sentinel and pgvector
0.8.6. The fresh Eros-only run again had 35 `engine` tables; its private SQLx
ledger measured 64 kB (relation-size estimates can vary between empty fixtures).
The exact combined order with `eros_inference_jobs` present before Eros
bootstrap remains NOT_VERIFIED. The only locally available Eros binary
predates the queue-only startup guard and failed closed with
`engine tables exist without engine._sqlx_migrations`. Rebuilding the patched
binary was blocked when the pinned Rust toolchain image could not fetch its
anonymous registry token (TLS EOF). No production database was accessed.

The expected combined schema has 36 `engine` tables: the 35 Eros tables above
plus this GPoint-owned queue table. A fresh full-chain run reaching that exact
combined state is still required. The existing count/size table above reflects
the measured Eros-only fixture, not the queue table.

## v2.8.1 upgrade review (2026-11-23)

The selected official stock source is `c7d63d77e9b52d7ae4952b8374512f571da065d5`.
The SQLx lifecycle gate recognizes the exact v2.7.0 ledger and permits only
the official v2.8.1 delta: migration 86 `fk indexes` with SHA-384
`3c957f7e862d7e9a72faa10bb22c69ac5227cb80a803853436e151eedad513c7e6c8b7531eac0f8872c958589a882f15`,
and migration 87 `function search path` with SHA-384
`0bca779c4c9cb2e9b06636ca902723530ae5301fcdadad5538f0faf559b802391148c0525109e09dae35cce9ad0c3a7a`.
The read-back gate validates the entire resulting ledger and rejects any
unrecognized prior history. Migration 86 adds foreign-key indexes; migration
87 sets an empty search path on two functions. Neither migration intentionally
rewrites application rows. These checks establish source-level compatibility
only: a disposable PostgreSQL backup/restore and stock-image rehearsal has not
run in this worktree, and production remains untouched.

**Migration boundary:** this proves fresh Eros bootstrap coexists with the
current synthetic Prisma/Alembic schemas. An older Eros installation with
`engine.*` tables but only a public SQLx ledger is rejected before migration;
automatic adoption is intentionally not implemented because blindly treating
or moving a shared public ledger could corrupt another application's history.


## v2.8.4 candidate review (2026-11-27)

Official upstream v2.8.4, `b547130739716888524e9b8b82ab444b0b453c1b`.
From v2.8.1, the exact additional SQLx versions are 88 (relationship status),
89 (persona events cycle index), and 90 (fact groups). All older SQL files
are unchanged. Exact SHA-384 values are pinned in the lifecycle script.
The existing production model config is intentionally unchanged.

The previous image cannot be assumed to support the new SQLx history.
A protected backup and isolated restore rehearsal must pass before any
production apply, with migration/rollback authorization from OWNER.
A plain image rollback to v2.8.1 must not be used without compatibility
evidence; database recovery requires a separately authorized recovery plan.
No memory deletion or migration rewrite is proposed. Local candidate only;
production migration, cutover and live E2E are not yet authorized or verified.

## v2.9.2 candidate review (2026-12-02)

Official upstream v2.9.2, `3b43f1ad51707876087cea5314b6ae037a0d1772`. The 14 existing
migration blobs are unchanged relative to v2.8.4; the sole new migration is
`0091_chat_images_events_instance_time_idx.sql` (SQLx description
`chat images events instance time idx`), SHA-384
`b956caa465bbfdefbe46384ab8a00e5bd301d17da6d847053c75b46a9e4d4e225b22fe59b91188494c2258e829bd52bf`.
It creates a composite instance/time index and drops the former single-column
index on `engine.chat_images_events`; the transaction may block concurrent
writes and, when dropping the old index, reads. It does not rewrite user data.
The exact-history gate admits the official head 90 (or head 91 for a no-op),
checks every migration checksum, and requires precisely migration 91 for the
upgrade. Fresh disposable databases still support bootstrap to the same head.
The existing encrypted backup and isolated restore/rehearsal must pass before
production migration. The old migrator refuses ledger 91; see the
[upstream migrating guide](https://github.com/etherfunlab/eros-engine/blob/v2.9.2/docs/migrating/v2-9-2-wardrobe-steward.md).
Do not downgrade the database or use an unverified rollback. Model config,
card format, patch 0005 and all other service behavior/configuration under
GPoint control remain unchanged. OWNER authorized migration 0091 and canonical
release on 2026-12-02. This is source-level candidate evidence, not a claim
that hosted tests, rehearsal, production migration or runtime verification passed.

## v2.10.3 candidate review (2026-12-07)

Official upstream `4f24a7f870a2c452ddf0b35d8968f1756943671d`. Reviewed the complete five-file 0092–0096 delta; all prior pinned SQL SHA-384 hashes match. New tables: scene events, scene state, video events, group message reactions; 0093 drops the superseded scene notes index and 0094 drops an assistant-only reaction constraint. No transcript or memory deletion DML. FKs and indexes require bounded locks. Exact SHA-384 values are pinned in EROS_V2103_HISTORY. Only exact v2.9.2 history, already-migrated v2.10.3, or empty synthetic DB admitted. Existing protected backup, isolated restore/rehearsal, rollback and runtime gates required; no production migration performed. Rollback must not run the old migrator against the newer ledger. See upstream docs/migrating/v2-10-3-groups-of-seven-and-group-reactions.md.

Local candidate evidence: 164 targeted Python tests passed (Python 3.9 with the installed tomli compatibility module); 20 upstream SQL files through 0096 executed in a disposable pgvector PostgreSQL 16 database with a SQLx-shaped ledger table; all four new tables have RLS enabled. Initial raw SQL harness omitted the ledger table; the corrected harness passed and was removed. This is DDL rehearsal only, not stock SQLx executable, live-backup restoration, or hosted E2E evidence. OpenAPI comparison 2.9.2 to 2.10.3 removed no paths or StreamSendRequest properties. Public OpenRouter catalog includes both primary models and the new analysis fallbacks; authenticated provider calls remain unverified. No production mutation.

## v2.11.2 candidate review (2026-12-09)

Official upstream `fe3518e3633ff84c159ddc0c1362bca06af8aa8c`. The 20 SQL files through 0096 retain identical Git blob identities. Only upstream `0097_affinity_negative_lines.sql` is added; exact SHA-384 `2e02dcfbdacfa49d642e0c861187e394c912ad0a4a7b632520219dfd5b1c9e830189fffd3329369a111ce51f8a062fb8`. It drops and recreates the generated bond and chemistry columns of `engine.companion_affinity` with signed-score floors, rewrites that table and takes a bounded 3-second lock acquisition timeout. No transcript or memory deletion DML, and no card/config rewrite. The protected existing release must validate the exact 0,78–96 ledger, backup and isolated restore, stock rehearsal and exact 0097 delta; then replace the old Eros image immediately through the existing Kamal step. The previous engine's pooled prepared statements may fail after DDL until connections recycle. No database downgrade or old migrator against ledger 97; compatible image recovery needs fresh connections and the old engine can clamp negative affinity on subsequent writes. New card keys remain opt-in; GPoint retains its existing card authoring and production LLM configuration. See upstream `docs/migrating/v2-11-1-affinity-5-1.md`. This is source-level candidate evidence, not a claim that CI, live rehearsal, migration or runtime verification passed.

## v2.11.3 candidate review (2026-12-10)

Official tag resolves to 3c6c080698c5662d5d060879fe8a78d3f1a83226. Git diff of the entire SQL migration tree against v2.11.2 is empty: 21 files, versions 0, 78–97, identical blob identities. New pin requires exact v2.11.2 ledger before migration (or an empty isolated bootstrap database) and exact same ledger after, zero pending for existing database. World Writer recognizes the new pin with the same exact history. Preserve protected backup/restore/rehearsal and existing ACL gates. No database reset or downgrade.

## v3.1.1 candidate review (2026-12-14, ME-90)

Official upstream e57890ea4b8ff45a5bd52c8f1a723b833f051c39. All 21 preceding SQL migration blobs (0, 78–97) are byte-identical. Exactly two official files are added:
- 0098_llm_generations_served_model.sql, Git blob 1a0ea0c682d906e02a0867d59421a28ad14f288a, SHA-384 fce069432d4dc9182fb2a04a8f3f4cbe5db0d1c645204af41fe7eff20244f7e67a2a52275fb26fd959b2cab6a83af15b.
- 0099_affinity_goodwill.sql, Git blob dcf0eccbc90ec8ca87fd17b7556af7fd850b165f, SHA-384 be4371df81dca29cb86384e69189dff24702464592899fde638324d6333ebaf00bff2663600edd403734daf6c7a57f82.
Both use lock_timeout 3s. 0098 adds a nullable served_model; 0099 adds goodwill default 0 with range check. No row reset or backfill is intended. Exact target history SHA-256 15151a60af1ae2597532480423b4c6109081e1de985eda93318771b07ede06da. The lifecycle validates exact pre/target histories, two pending migrations (or no-op / isolated bootstrap) and World Writer pin. Before live migration, read-only gate blocks enrolled owners without nonblank worldview and stored Genome with removed formerly supported worlds (racing, hellenistic, mythology, high_fantasy, literati, war_torn, uploaded, card_duelists, cooking_duels, agrarian, savanna, scientists, anime, harmony_ru, harmony_dao, harmony_fo, ai_rule, simulation). No automatic rewrite or enrollment deletion. Keep encrypted backup, isolated restore, stock rehearsal and compatible rollback guards; do not run the old migrator against ledger 99. Source-level candidate only; hosted/runtime results not yet verified.

## v3.1.2 candidate (2026-12-14)

Official upstream a829848d99fec031979fb767088e9e6984e13295 compared against v3.1.1 e57890ea4b8ff45a5bd52c8f1a723b833f051c39: all 23 migration file names and Git blob identities match. Exact SQLx history 0,78–99 remains SHA-256 15151a60af1ae2597532480423b4c6109081e1de985eda93318771b07ede06da. No new SQL migrations; expected live pending count zero. Preserve old pin validation; new pin accepts exact head 99 and isolated empty test bootstrap only. Unknown, incomplete or corrupt ledger is rejected. World Writer validates the same exact ledger. No production DDL authorized. Protected backup/restore, rehearsal and verify remain required.
