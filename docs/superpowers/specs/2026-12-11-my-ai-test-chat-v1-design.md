# My AI Test Chat V1 — Design

Status: `APPROVED_OWNER — LOCAL IMPLEMENTATION`

Base: GPoint `origin/main` `f893e2f0242a074c148521bccd57d9702d4b1fd6`.

## Goal and boundaries

Add an owner-only preview chat to the existing My AI panel. It uses the
creator's existing Eros Genome and the existing GPoint → Eros message path.
It does not create a second character, public subscriber, Eros fork, message
store, release flow, or LAB privilege. Production configuration and data stay
untouched during implementation.

The preview gets its own Eros user identity, instance, session, and memory for
each owner/creator. Reset rotates the identity and creates a fresh instance and
session while preserving the Genome and the shared model-level daily quota.
GPoint stores only identity/session mapping, reset generation, and quota /
idempotency metadata; message bodies and memory remain in Eros.

## Existing behavior verified

- `CreatorMyAiPanel` already owns the three personalization tabs and dirty
  state. The card belongs between its intro and tablist and appears once.
- `creatorPersonaGenome` exposes the current card and provisioning status;
  updates enqueue the existing provisioning job. A preview must wait for
  confirmed Eros sync before using the latest edits.
- `prepareErosRelationship` and normal messages derive ordinary identities
  and persist into `ErosRelationshipMapping`; preview must not call that path.
- `codex-test-subscriber.ts` is tied to hidden DRAFT test personas and LAB
  owner grants. It is not a suitable product-chat store.
- Eros v2.11.3 stock `POST /comp/chat/start` resolves an instance by
  `(genome_id, jwt_user_id)` and resumes a text session. `force_new` creates
  only another session on that instance, so it cannot implement Reset.
- Eros v2.11.3 stock
  `DELETE /comp/instance/{instance_id}/sessions` is an idempotent soft archive:
  it hides sessions and clears relationship-derived state, but retains
  `chat_messages`. The supported user-erasure endpoint is irreversible and
  also does not delete transcripts. No physical deletion will be claimed.
- `ErosEngineClient.sendMessage` normally runs `createErosWorldEnrollment`
  before sending. That writer enables World and Stories for the Eros user when
  a nonblank world exists. Test identities therefore need an explicit,
  isolated World policy before production activation.

## Proposed implementation

1. Add one owner-scoped API surface under the existing Creator API. Every
   status, start, history, send, retry, and reset request rechecks authenticated
   `CreatorOwner`, connected Telegram channel, age/policy eligibility, and
   provisioned Genome. Client-supplied Eros IDs are ignored/rejected.
2. Add the minimum additive GPoint persistence needed for one current preview
   mapping per `(ownerUserId, creatorId)`, reset generation, and atomic
   per-creator daily request reservations. Use a distinct UUIDv5 namespace for
   preview Eros users. Persist IDs only after stock Eros confirms them. Do not
   store message content, prompt text, Genome copies, or relationship state.
3. Keep network calls outside DB transactions. Use short row/advisory-lock
   transactions to reserve a unique `(creator, UTC day, generation,
   clientMessageId)` against the configured model quota. Eros's existing
   `(session, client_msg_id)` replay behavior prevents a retry from generating
   twice. Reset increments generation atomically; stale send/start responses
   cannot update current mapping or be returned as current history.
4. Reset archives the prior instance through the stock Eros API before making
   the new generation active. Archive failure remains retryable and does not
   claim Reset completed. A generation-scoped virtual Eros user ensures a
   new instance, session, relationship, and memory boundary.
5. Add a request-scoped adapter option so Test Chat can follow the approved
   World policy without changing real subscriber behavior. Do not globally
   disable World/Stories. Production preview remains fail-closed until OWNER
   approves the actual World behavior and a provider-spend budget. A missing
   or zero `GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT` disables send; 30/day is not
   assumed approved. Apply a hard server ceiling only if OWNER approves that
   ceiling after cost analysis.
6. Reuse the current My AI shell, existing assistant-ui Messages primitives,
   GPoint Design System, and Telegram Viewport Foundation. Keep the preview
   chat full-screen, with the specified disclosure, history, retry, reset,
   daily-limit state, and return-to-personalization action. For dirty settings,
   offer Save and continue / Continue with saved settings / Cancel. Preserve
   existing Genome identity and never reset history as a side effect of save.

## Lifecycle and World decision

Stock archive hides a relationship and clears its relationship memories but
does not physically remove transcripts. The preview UI and Terms must not say
that Reset deletes stored messages. Before production activation, set a bounded
retention/cleanup policy for old virtual identities, including whether the
existing user-erasure API is appropriate; it is irreversible, secret-gated,
and transcript-preserving. Do not use direct Eros SQL.

Because the normal adapter automatically enrolls senders in World/Stories, the
implementation must compare two explicitly separated behaviors in isolated
Eros integration tests: (a) production-equivalent enrollment and its
background effects, (b) preview with enrollment skipped. It must not change
real subscribers. If skipping enrollment materially changes the preview, leave
the production gate disabled until OWNER selects the behavior and approves the
associated cost. No paid inference or production Eros call is part of local
implementation/testing without a separately approved budget.

## UI / design classification

- `DESIGN_MODE=A` — reuse existing GPoint pattern; no new design system.
- Template: existing Creator Dashboard / full-screen Messages structure.
- Reuse target: existing assistant-ui thread, message presentation, composer,
  viewport/safe-area behavior, avatar, and GPoint tokens; no new messenger
  design system.
- Owner approved the design for local implementation on 2026-12-11.
- A My AI Test Chat screen was composed through Pencil MCP from the current
  GPoint tokens and rendered. The connector did not update the candidate
  worktree's physical `.pen` bytes (its SHA-256 still matches the base blob),
  and the active Pen editor reports a different worktree. The design artifact
  therefore remains unsynchronized and is not included in release readiness.
- Runtime Playwright screenshots were captured from the React app at 320, 360,
  390, 430, and 1280 px in `/private/tmp/my-ai-test-chat-browser-smoke/`.

## Verification

API unit and isolated PostgreSQL integration tests: owner and channel gates,
identity separation from subscribers/LAB, no Eros IDs from client, saved vs
unsaved Genome, provisioning retry, history, retry idempotency, quota under
parallel sends and across reset, concurrent reset/send, stale completion
fencing, archive failure, disabled/disconnected model, and no normal
`ErosRelationshipMapping`/message-copy/metrics effects.

Mini App unit, typecheck, build, browser smoke, full Playwright, and real React
screenshots at 320/360/390/430/1280 px, keyboard, scrolling, and Telegram
viewport. Eros integration uses a disposable isolated Eros/PostgreSQL
environment and synthetic facts. Separate status for synthetic, isolated
Eros, and real provider validation; mocks do not count as Eros proof. Do not run
Docker or paid-provider inference on the Mac; use the existing GPoint pipeline
for heavy CI/E2E after publication is separately authorized.

## Open owner decisions before production activation

1. Whether test identities enroll in World/Stories. Skipping may make preview
   less production-equivalent; enabling can create background work/cost.
2. Provider budget and server limit. `30/day` is only a proposal; per-turn
   costs include chat, memory, embeddings, affinity, fallback/retries, and
   possible World work. Calculate from the exact production model config and
   provider pricing before enabling.
3. Retention period and whether Reset uses soft archive alone or also the
   separate, irreversible user-erasure endpoint. In either case Eros retains
   transcripts under the stock contracts inspected so far.

## Release status

Local implementation only. No push, Actions, deploy, production Eros calls,
or provider spend. Final handoff remains `LOCAL_PENDING_RELEASE`; production
activation requires a separate OWNER decision after privacy, World, retention,
and budget gates are closed.


## Review correction (ME-86)

- V1 fails closed with World=true; only an explicitly approved World=false
  configuration can enable preview. Stock archive does not remove world
  enrollment, so World=true is unsafe until an approved native lifecycle
  exists. World=false does not guarantee full contextual parity with production.
- A legacy/noncanonical Genome cannot establish synchronization merely by
  matching its name and having no pending job. Preview rejects it without
  replacing its identity or changing ordinary subscriber routing.
- Send and Reset carry the expected generation; stale clients and response
  generations are fenced. Retry keys are stable across UTC days. Completed
  native replays can reuse their key; unresolved prior-day reservations are
  rejected rather than potentially starting a free new inference.
- Failed reservations must recheck both limits. Once a send may have reached
  Eros, it stays charged conservatively, including duplicate-in-progress,
  terminal failures and ambiguous transport errors. Stock terminal duplicates
  cannot succeed under the same message ID; no automatic new-ID retry.
- No production activation is authorized. Retention and actual provider spend
  remain separate gates; soft archive is not full erasure.

## Configuration reference (disabled by default)

The optional local environment template is deliberately unchanged: the native
release classifier does not admit `.env.example`. The application defaults
remain fail-closed. The following values document the inactive configuration;
this is not a request to change production environment variables.

```dotenv
GPOINT_MY_AI_TEST_CHAT_ENABLED=false
GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT=0
GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT=0
GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT=
```

## OWNER decision — creator preview budget

The OWNER approved 20 test messages per creator per UTC day and 200 across
GPoint per UTC day. Quotas do not accumulate or reset on conversation Reset.
The preview does not use customer Points or affect subscriber revenue.
World/Stories enrollment is disabled for preview sends to avoid background
costs. This differs from a fully enrolled subscriber in World/Stories behavior.
The existing archive-only Reset and transcript retention behavior remain
unchanged.

The prepared Core API configuration enables this bounded preview. Deployment
and verification of effective production settings remain separate release
operations. Channel ownership, age/policy and synchronized Genome checks
remain enforced. Channel connection queues the existing Genome provisioning
job; the UI waits for synchronization before checking chat availability.

OWNER clarification — private preview uses the existing active age-policy eligibility without separate Terms/Privacy acceptance. This applies only to the owner's isolated test chat. Subscriber and Creator Messages policy checks remain unchanged.

## OWNER-only published relationship reset

The ordinary published relationship reset is disabled unless
`GPOINT_OWNER_TEST_RESET_PAIRS` contains an exact JSON array of
`{"ownerUserId":"…","creatorId":"…"}` pairs. The authenticated user must
also be in the existing Codex owner allowlist, own the approved connected
creator, and pass the existing age, identity and chat policy checks.
The ordinary synthetic Test Chat reset remains separate and unchanged.

The authenticated route is
`POST /creator/me/personas/:creatorId/test-chat/owner-relationship-reset`
with a UUID `requestId` and a signed `backupProof`. Verify the controller's
route prefix when calling it through the API. No new MCP or UI is provided.
The protected operator tool `scripts/prepare-owner-test-reset-backup.py`
reuses the native encrypted Eros backup and isolated restore check. Supply
the four exact IDs and the existing Core API EROS_JWT_SECRET through the
protected process environment. Never print or copy the secret or proof into
logs. The proof file is owner-readable only and expires after ten minutes.
The backup includes the Eros database; follow the existing protected backup
retention rules. The reset event records the prior GPoint content pointer.

The stock archive preserves transcript rows and shared profile facts but
deletes relationship memory, affinity, scene and scanner state. It can also
end dates and remove group membership. The backup gate rejects active
events, group membership and activity sessions, and the API checks live
group membership and text session fingerprints before archiving. Native
Eros has no restore API. Recovery of erased relationship state requires the
existing protected backup/recovery procedure and separate authorization.
A snapshot cannot rule out an external Eros operation started after backup.
Run only during a quiescent window for the pair, with consistent allowlist
configuration on all API replicas. Drain in-flight requests before enabling
or changing the allowlist. Do not remove it while a reset is pending.

The pair fence serializes ordinary GPoint sends with reset and checks
outstanding Points reservations. An ambiguous send or archive remains fenced
for reconciliation. Retry the same reset request ID and proof after an
uncertain archive; a completed request cannot archive a later session.
An uncertain archive with sessions still present returns `pending` and never
dispatches a second archive. An expired proof can only reconcile an already
archived relationship. Unresolved sends or archives require investigation of
the existing Eros/Points state before any separately authorized recovery.
No financial record is changed by the reset.
