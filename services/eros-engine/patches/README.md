# Temporary downstream patches for Eros

The pinned upstream checkout stays unmodified. The existing Native Release
Build job applies the reviewed patch set to a disposable checkout before it
builds the GPoint Eros image. No fork, extra workflow, or automatic update is
used.

## 0005 — English Noise Cancellation history preservation

- **Reason:** Noise Cancellation previously removed the first sentence from
  assistant history and dropped the entire row when the reply contained only
  one sentence. That behavior can erase substantive English replies before
  the next model turn.
- **Upstream:** Eros `v2.9.2`, exact commit
  `3b43f1ad51707876087cea5314b6ae037a0d1772`. Its `repetition.rs` blob is
  unchanged from the prior Eros pin.
- **Changed upstream file:** `crates/eros-engine-server/src/repetition.rs`.
- **Patch file:** `0005-english-noise-cancellation.patch`.
- **Patch SHA-256:** `c4f0708c3f802efd3cb361f9d6149cc58181fa1745a060316af8b8e008f76b93`.
- **Behavior:** retain full English assistant history, including one-sentence
  and multi-sentence replies. Remove only an allowlisted opening hesitation
  (`um`, `umm`, `uh`, `uhh`, `er`, `err`) when followed by explicit punctuation
  and non-empty content. Retain ambiguous openers and standalone interjections.
  The native sentence-stripping path remains for messages without Latin letters.
  Echo Cancellation and the other Eros mechanisms are untouched.
- **Regression coverage:** full English replies, recognized and ambiguous
  openers, standalone interjections, abbreviations, decimals, ellipses, mixed
  punctuation, mixed English/non-English text, and native Chinese, Japanese,
  and Russian sentence behavior. Run `cargo test --locked -p eros-engine-server
  repetition::tests::` separately on the exact pinned upstream checkout with
  the reviewed patch applied when changing the Eros version or patch bytes.
  Record the exact upstream and patch identities and test result before releasing
  that change. Routine immutable Docker image builds compile only the release
  binary; they do not repeat the separate Rust test compilation.
- **V10.26 replay:** the existing Models Hub history exposed 25 saved assistant
  replies (not the full 50-cycle transcript). Offline transformation of those
  same 25 replies: the current sentence-removal behavior yielded 5 empty rows
  and 20 suffix-only rows; this candidate retained all 25 complete replies and
  removed no opening fillers. No inference or paid API calls were made. This is
  a partial transcript replay, not a full 50-cycle evaluation or runtime proof.
- **V10.28 Rust regression execution:** PASS, 26 passed, 0 failed, 0 ignored
  (including the six added cases), on exact candidate
  `0b5e6c1a82e5446c08684c85f4b9d93d396de2f8` in
  [hosted Build 46925660709](https://github.com/akhripunov/gpoint/actions/runs/46925660709/job/143622501598).
  The upstream pin and patch SHA-256 above identify the verified source.
  This is Rust-module regression evidence, not live dialogue quality evidence.
- **Build repair (2026-12-02):** attempt 2 of run 46920818940 reached the Eros
  compiler and failed on a malformed apostrophe character literal. This is
  corrected to the equivalent single Unicode scalar `\u{27}`; the intended
  history behavior and the six new test cases are unchanged. The repaired
  source passed the hosted repetition suite. The test-profile compilation took
  3m23s and the release-profile compilation 3m18s. At the owner's direction,
  the extra test invocation is removed from routine Docker builds; tests remain
  in the patch and are run separately on future upstream or patch changes.
  The existing protected PostgreSQL/SQLx, synthetic conversation,
  backup/restore and Runtime Verify gates remain unchanged.

### Historical evidence retained

- V10.10 originally targeted Eros `v2.8.4`, commit
  `b547130739716888524e9b8b82ab444b0b453c1b`, with the initial patch SHA-256
  `cb74f182edaf396a68d6810717ec544f18116ec5706b311f1160bd4027d404fb`.
- The original Eros repetition module passed 26/26 tests with Rust 1.98.1.
  On the saved V10.8 120-response set, the unpatched algorithm emptied 58/60
  A replies and 60/60 B replies; the ASCII punctuation patch reduced this to
  14/60 A and 12/60 B. These are historical offline results for the earlier
  patch behavior; they do not prove this V10.28 candidate's compiled runtime.
- **Removal condition:** remove this patch after upstream provides an equivalent
  tested history-preservation behavior and the regression suite plus saved
  transcript replay pass against that upstream revision.
- **Tracking:** [ME-27](https://linear.app/bestuzhev/issue/ME-27).

The build and image verifiers bind the patched image to the exact Eros upstream
SHA, GPoint source SHA, immutable image digest, and this patch-set hash. A
rollback target predating this patch is expected to carry patch set `none` and
continues to be verified by its exact previously deployed digest.

For the official v2.9.2 pin (`3b43f1ad51707876087cea5314b6ae037a0d1772`), the upstream
`repetition.rs` Git blob is identical to v2.8.4
(`535f7c317e8293ab80bd0444c73a7ffdae4fe228`). The existing patch bytes are
preserved unchanged for this version upgrade; V10.28 context preservation is
separately scoped. Hosted build and synthetic E2E must still pass.

## v2.10.3 candidate (2026-12-07)

Exact upstream `4f24a7f870a2c452ddf0b35d8968f1756943671d`; repetition.rs blob `535f7c317e8293ab80bd0444c73a7ffdae4fe228` remains identical. Canonical unidiff-zero apply check passes; Rust regression and protected E2E must pass before production.

For this candidate the existing hosted Build job now runs the exact patched upstream repetition suite when the pin or patch changes, before publishing images. This is not a second compilation on ordinary unchanged-pin releases.

## v2.11.2 candidate (2026-12-09)

Exact upstream `fe3518e3633ff84c159ddc0c1362bca06af8aa8c`; repetition.rs blob `535f7c317e8293ab80bd0444c73a7ffdae4fe228` remains identical to the v2.10.3 pin. Preserve the exact patch bytes; the hosted apply check, Rust regression and protected E2E remain mandatory.

## v2.11.3 candidate (2026-12-10)

Official 3c6c080698c5662d5d060879fe8a78d3f1a83226 keeps repetition.rs blob 535f7c317e8293ab80bd0444c73a7ffdae4fe228. Exact existing patch 0005 passes git apply --unidiff-zero --check against the tag. Hosted Rust regression and stock E2E still required; no new patch.

## v3.1.1 candidate (2026-12-14)

Official e57890ea4b8ff45a5bd52c8f1a723b833f051c39 keeps repetition.rs blob 535f7c317e8293ab80bd0444c73a7ffdae4fe228 unchanged relative to v2.11.3. Preserve exact active patch 0005 (Git blob ede9e997c6eee0fbe83a1d157d682e8229cdfc68); hosted patch application, Rust regressions and stock E2E remain mandatory.

## v3.1.2 candidate (2026-12-14)

The active patch 0005 target crates/eros-engine-server/src/repetition.rs has identical Git blob 535f7c317e8293ab80bd0444c73a7ffdae4fe228 at v3.1.1 and v3.1.2. Patch itself unchanged; hosted application and regression remain mandatory.

## v3.3.2 compatibility

The pinned v3.3.2 upstream `repetition.rs` accepts patch 0005 unchanged.
The release build rechecks the patch against the exact upstream checkout.
The patch SHA-256 remains
`c4f0708c3f802efd3cb361f9d6149cc58181fa1745a060316af8b8e008f76b93`.

## v3.4 compatibility

The official v3.4 source accepts patch 0005 unchanged; the native Rust regression gate runs on the pinned source before Build.

The official v3.5.1 source accepts patch 0005 unchanged. The hosted Rust regression and native E2E remain mandatory.
