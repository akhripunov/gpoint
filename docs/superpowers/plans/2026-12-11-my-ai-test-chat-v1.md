# My AI Test Chat V1 Implementation Plan

> **Execution:** This plan will be implemented in this session without delegation.

**Goal:** Add a private owner-only preview chat using the creator's current Eros Genome, isolated from subscribers and LAB.

**Architecture:** Add a narrow GPoint persistence/API surface for virtual Eros identities, generation fencing, and atomic daily quota reservations. Reuse stock Eros start/send/history/archive and the existing My AI/Messages UI; do not copy messages or change Eros.

**Tech Stack:** NestJS, Prisma/PostgreSQL, stock Eros v2.11.3 API, React, assistant-ui, Telegram Viewport Foundation, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-my-ai-test-chat-v1-design.md`

## Global Constraints

- Use only the already saved and Eros-synchronized Genome; preserve its ID and all existing subscriber relationships.
- Generate virtual Eros IDs server-side in a dedicated namespace; never accept trusted Eros IDs from the client.
- Keep messages and memories exclusively in Eros; never use `ErosRelationshipMapping` or `CodexTestSubscriber` for this product path.
- Recheck creator ownership, connected channel, age/policy, and Genome readiness on each operation.
- Keep external Eros calls outside PostgreSQL transactions; fence them with generation/version checks.
- Make quota reservation atomic and idempotent across concurrent sends, retries, resets, and Mini App reopen.
- Missing/zero approved daily limit disables sends; 30/day is not an approved budget.
- No production Eros/provider calls, Docker-on-Mac, production changes, push, Actions, or Deploy.
- Keep real subscriber behavior unchanged; World policy remains explicit and fail-closed until OWNER approval.
- Preserve existing UI patterns, keyboard handling, Telegram viewport, safe areas, and test coverage.

## Review Focus

- A foreign Creator ID or stale auth can never reveal another test identity or history.
- A request with client-provided Eros user, Genome, instance, or session IDs cannot redirect access.
- Parallel retries reserve one quota slot and Eros replays the same `(session, client_msg_id)` response.
- Reset racing with send/start cannot expose stale history or make an old identity current again.
- Missing, zero, malformed, or unapproved World/quota config cannot trigger paid inference or World enrollment.

---

### Task 1: Isolated Test Chat persistence and identity

**Files:**
- Modify: `packages/db/prisma/schema.prisma` — add owner/creator preview mapping and minimal quota/idempotency persistence; do not add transcript columns.
- Create: `packages/db/prisma/migrations/20261211160000_my_ai_test_chat/migration.sql` — additive only, with FKs, uniqueness, indexes, and rollback notes.
- Create: `apps/api/src/my-ai-test-chat.ts` — pure UUID namespace and config validation helpers.
- Create: `apps/api/test/my-ai-test-chat.test.ts`.

**Interfaces:**
- `myAiTestChatIdentityFor(ownerUserId: string, creatorId: string, generation: number): { virtualSubscriberId: string; erosUserId: string; erosCreatorId: string }`.
- `myAiTestChatConfig(env: NodeJS.ProcessEnv): { enabled: boolean; dailyLimit: number; worldEnrollment: boolean | null }`.

- [ ] Write `myAiTestChatIdentityFor_is_stable_and_separate_from_real_and_LAB_namespaces`; assert stable same input, different owner/creator/generation identities, and UUID validity.
- [ ] Run that test and verify it fails because the function is absent.
- [ ] Write config tests for absent, zero, malformed, positive limit, and missing World decision; assert absent/zero/malformed stay disabled.
- [ ] Run config tests and verify the intended failures.
- [ ] Implement the helpers and additive Prisma schema/migration with no message text fields.
- [ ] Regenerate Prisma client using the repository's existing generated-client workflow; do not change lockfile/dependency versions.
- [ ] Run targeted tests and migration SQL review; verify all new data is owner/creator scoped and delete cascades are intentional.

### Task 2: Atomic quota reservation and retry state

**Files:**
- Modify: `apps/api/src/my-ai-test-chat.ts` — reserve/settle usage in short transactions.
- Test: `apps/api/test/my-ai-test-chat.test.ts` and isolated PostgreSQL integration test.
- Modify: `apps/api/package.json` only if a new integration test file must be added to the existing test command.

**Interfaces:**
- `reserveMyAiTestChatTurn(db, input): Promise<{ reservationId: string; duplicate: boolean; generation: number; resetAt: string }>`.
- Inputs include authenticated owner/creator, current generation, UUID clientMessageId, UTC day, and the already validated limit; no body text.

- [ ] Write tests for unique reservation, same-key retry, quota exhaustion, UTC midnight rollover, and reset not changing usage.
- [ ] Add a PostgreSQL test with concurrent reservations; assert the count never exceeds the limit and duplicate keys consume one slot.
- [ ] Run focused unit and integration tests and verify failures before implementation.
- [ ] Implement per-creator/day serialization plus a unique `(owner, creator, generation, clientMessageId)` idempotency key. Do not hold a transaction across Eros.
- [ ] Run focused tests and check retained quota metadata has no content or provider secrets.

### Task 3: Native Eros lifecycle and generation fencing

**Files:**
- Modify: `apps/api/src/eros-adapter.ts` — add stock instance-session archive and a request-scoped World enrollment choice; leave normal sends unchanged.
- Modify: `apps/api/src/my-ai-test-chat.ts` — initialize/resume, read history, send/retry, and reset orchestration.
- Test: `apps/api/test/eros-adapter.test.ts`, `apps/api/test/my-ai-test-chat.test.ts`.

**Interfaces:**
- `ErosEngineClient.archiveSessions(userId: string, instanceId: string): Promise<{ archivedSessions: number }>`.
- `startMyAiTestChat`, `readMyAiTestChatHistory`, `sendMyAiTestChatMessage`, `resetMyAiTestChat` use only IDs loaded from the owner-scoped GPoint row.
- Every external response is written only if the stored generation still equals the generation captured before the call.

- [ ] Write adapter tests for correct native DELETE path, user bearer identity, response validation, idempotent zero count, and safe error mapping.
- [ ] Write service tests for first start, resume, saved Genome readiness, archived reset, archive failure retry, send during reset, late response suppression, and no normal relationship mapping.
- [ ] Add isolated identity assertions for one shared Genome and three distinct users (Subscriber A, Subscriber B, Test Chat): unique relationship IDs, no cross-user memory retrieval, reset starts cold, and subscriber histories remain unchanged.
- [ ] Write two World behavior tests: default subscriber sends keep enrollment; test sends use only explicit config and absent config fails closed.
- [ ] Run tests to observe expected failures.
- [ ] Implement stock Eros calls with transactions only before/after network I/O; Reset increments generation first, archives the old instance, then creates a new generation identity and saves new IDs by compare-and-set.
- [ ] Verify retry uses the same client message ID and that reset never changes Genome ID or daily quota.

### Task 4: Owner-scoped API and security gates

**Files:**
- Modify: `apps/api/src/main.ts` — register the controller if separated from the existing Creator controller.
- Modify: `apps/api/src/my-ai-test-chat.ts` — add `/creator/me/personas/:creatorId/test-chat` routes.
- Test: `apps/api/test/my-ai-test-chat.test.ts`, `apps/api/test/integration.test.ts` (or the established route integration file).

**Interfaces:**
- `GET /creator/me/personas/:creatorId/test-chat` returns enabled/status/quota and current generation only.
- `POST .../start`, `GET .../history`, `POST .../messages`, `POST .../reset` use only authenticated owner and route creator ID; payload may include message text/clientMessageId, never Eros IDs.

- [ ] Add failing API tests for owner access, other creator denied, disconnected channel denied, age/policy denied, unprovisioned Genome denied, and spoofed Eros IDs ignored/rejected.
- [ ] Add tests for preview not appearing in `ErosRelationshipMapping`, Creator Messages, public user/subscriber tables, product metrics, notifications, or payment records.
- [ ] Run targeted tests to verify failure.
- [ ] Implement the controller with per-operation owner and eligibility rechecks; return safe error codes and never expose provider/DB/system prompt details.
- [ ] Run API test suite, typecheck, and build.

### Task 5: My AI card and full-screen preview

**Files:**
- Create: `apps/miniapp/src/my-ai-test-chat-ui.tsx` — assistant-ui thread/composer for preview messages.
- Modify: `apps/miniapp/src/api/client.ts` — typed preview API client.
- Modify: `apps/miniapp/src/platform-ui.tsx` — one card between intro and existing three tabs; full-screen state; dirty-form Save/Continue/Cancel flow; return to prior tab.
- Modify: `apps/miniapp/src/ui/tokens.css` — use existing GPoint tokens/layout classes and Telegram viewport variables.
- Test: `apps/miniapp/test/my-ai-test-chat.test.js` and targeted Playwright flow.
- Modify through Pen MCP: `design/gpoint-design-system.pen` only after verifying canonical Pen instructions; save/reopen/hash required.

- [ ] Add component tests for card in all tabs, Start/Continue copy, save prompt choices, pending Genome sync, Reset confirmation, loading/error/retry, quota exhausted, and no subscriber commerce controls.
- [ ] Run targeted tests to verify the missing-feature failures.
- [ ] Implement the compact card and full-screen chat using existing assistant-ui Messages primitives; avoid a custom viewport or chat framework.
- [ ] Preserve Telegram Viewport Foundation, safe areas, scroll anchoring, keyboard handling, message retry identity, and test-only read-only privacy disclosure.
- [ ] Use fixture identities only; capture real React screenshots at 320, 360, 390, 430, and 1280 px.
- [ ] Update canonical Pen, save, reopen, and verify physical file SHA/read-back. If the Pen connector cannot persist, report that gate as blocked rather than claiming success.

### Task 6: Integrated verification and local handoff

**Files:**
- Modify: `apps/api/package.json` and/or `apps/miniapp/test` only for relevant test registration.
- Update: Linear ME-86 with exact evidence and remaining blockers.

- [ ] Run API unit suite, isolated PostgreSQL integration, API typecheck/build, Mini App unit/typecheck/build, targeted browser smoke, full Playwright, and responsive screenshot review.
- [ ] Run isolated Eros synthetic E2E only in the existing authorized disposable test environment; no Mac Docker or paid-provider inference. Mark mock, isolated Eros, and real provider validation separately.
- [ ] Complete cost analysis from the exact production Eros model/task config and published provider prices; do not enable sends when owner budget is absent.
- [ ] Report relationship/memory isolation only from an isolated Eros test with evidence; mocks alone do not satisfy the isolation acceptance criteria.
- [ ] Review complete diff for unintentional release, Eros, payment, subscriber, or lockfile changes.
- [ ] Run `python3 scripts/prepush.py --production-sha <freshly verified production SHA>` when current production SHA is confirmed; do not invent a baseline from `origin/main`.
- [ ] Commit only scoped files, record exact base/candidate SHA, run `node scripts/repo-clean-gate.mjs end`, and obtain `HANDOFF_GATE=PASS` before any READY claim.
- [ ] Report `LOCAL_PENDING_RELEASE`; no push, Actions, production configuration, inference, or Deploy.
