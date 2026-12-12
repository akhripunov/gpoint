# My AI Test Chat — World lifecycle security contract

Status: local proposal for ME-87. No production ACL, credential, or Eros data
was changed. Full World & Stories activation remains blocked until the open
items below are resolved and approved.

## Identity boundary

- The browser supplies only the Creator ID and the expected chat generation.
- GPoint loads the owner, Creator, persisted generation, Eros user, instance,
  and session from `MyAiTestChat`; it never accepts an Eros user ID from a
  client.
- The Eros user ID is re-derived from the dedicated My AI Test Chat UUIDv5
  namespace and `(ownerUserId, creatorId, generation)` before Unenroll, Archive,
  and Erasure. Subscriber and Dialogue Lab namespaces are distinct.
- Before lifecycle operations, all returned sessions must be text sessions
  owned by that Eros user and resolve to at most one instance. If a persisted
  instance exists, it must be the same instance. Ambiguity fails closed.

## World enrollment and Unenroll

- A first valid send enrolls the test identity through the existing private
  `eros_world_writer` connection. Status/history reads do not enroll.
- Unenroll is scoped to one owner UID. The writer receives no table `DELETE`
  grant. The proposed `engine.gpoint_unenroll_test_chat` `SECURITY DEFINER`
  routine verifies the test UUIDv5 tuple before deleting that one enrollment.
- The routine uses `pgcrypto` only to compute the NUL-delimited UUIDv5 input
  that PostgreSQL text cannot represent. The ACL auditor requires the exact
  function owner, `search_path`, `row_security` setting, signature, and EXECUTE
  permission, and rejects other accessible definer functions.
- Production provisioning requires a separately approved protected ACL change,
  including review of extension availability, function ownership, and the
  existing `eros_world_writer` role. The current SQL is a proposed contract,
  not an instruction to apply it automatically.

## Reset and native User Erasure

- Reset persists the new generation and `RESET_PENDING` before Eros I/O. This
  fences new sends and old-generation re-enrollment.
- The old identity is Unenrolled, its text sessions are archived through the
  stock Eros endpoint, and the generation moves to `ERASURE_PENDING` before
  calling `POST /svc/v1/users/{id}/erase`.
- Eros's dedicated `USER_ERASE_SECRET` is sent only from the Core API to the
  private Eros service. It is never available to Mini App or the browser, and
  must not be logged. Missing configuration fails closed.
- Erasure is irreversible and idempotent, but retains original chat sessions
  and messages. Archive is also not transcript deletion. Reset must not claim
  that transcripts were physically deleted. A lost response leaves the old
  generation locked; the existing lifecycle tick retries the pending
  Unenroll/Archive/Erasure sequence after API restart. Only after the native
  Erasure is confirmed does it leave the new generation `START_PENDING`; a
  later owner-initiated request creates its session.
- Production secret provisioning and enabling this Erasure path require
  separate OWNER approval. No secret value is recorded here.

## Background and concurrency

- One bounded timer in the existing Core API process suspends Worlds after the
  configured idle TTL, channel disconnection, ownership loss, or a persisted
  reset intent. It uses generation/status/lease compare-and-swap before and
  after network operations; no new Worker or scheduler was added.
- Unenrollment prevents newly selected native rounds. It cannot cancel an
  already claimed provider call. Eros claim/state fencing prevents a late
  result from restoring erased derived state, but residual cost from an already
  executing call remains possible.
- Reset waits for a valid send lease to expire/release. Stale generations cannot
  return a result into the new chat. Ambiguous cleanup remains pending and is
  retried; errors do not include IDs, secrets, SQL, or upstream bodies.

## Cost and retention blockers

- Eros World, Town, and Stories usage uses shared sentinel identities. Existing
  native usage records cannot attribute exact provider spend to one test chat.
- Message-count, active-World, and TTL limits bound some usage but are not an
  exact monetary budget. The configured budget value is currently an activation
  approval gate, not a live spend meter or automatic spend cap.
- Therefore production Full World & Stories activation is blocked until an
  owner-approved conservative cost envelope is calculated from the exact Eros
  model configuration, native task rates/output limits, input/context limits,
  retries, maximum active Worlds, user-message quota, and residual in-flight
  work. The proposed daily/reset/active-world values must be explicitly set;
  no production defaults are invented here.
- Reset Erasure removes derived Eros state but leaves source transcripts. A
  separate approved retention policy is required before claiming transcript
  deletion or specifying a storage lifetime.
