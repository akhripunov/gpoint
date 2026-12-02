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
  and Russian sentence behavior. The existing immutable Eros image build runs
  `cargo test --locked -p eros-engine-server repetition::tests::` against the pinned upstream tree
  after applying this patch and before building the release binary.
- **V10.26 replay:** the existing Models Hub history exposed 25 saved assistant
  replies (not the full 50-cycle transcript). Offline transformation of those
  same 25 replies: the current sentence-removal behavior yielded 5 empty rows
  and 20 suffix-only rows; this candidate retained all 25 complete replies and
  removed no opening fillers. No inference or paid API calls were made. This is
  a partial transcript replay, not a full 50-cycle evaluation or runtime proof.
- **V10.28 Rust regression execution:** NOT_RUN. The Mac has no installed Rust
  toolchain; this task did not install dependencies or alter the environment.
  The 6 new Rust test cases are present in the patch. Exact-source patch
  application was checked against Eros v2.9.2 `repetition.rs` (source blob
  `535f7c317e8293ab80bd0444c73a7ffdae4fe228`).
- **Build repair (2026-12-02):** attempt 2 of run 46920818940 reached the Eros
  compiler and failed on a malformed apostrophe character literal. This is
  corrected to the equivalent single Unicode scalar `\u{27}`; the intended
  history behavior and the six new test cases are unchanged. The Docker
  builder runs all `repetition::tests::` Rust tests, including the new six,
  instead of running unrelated SQLx integration tests in a build container
  without PostgreSQL. The existing protected PostgreSQL/SQLx, synthetic
  conversation, backup/restore and Runtime Verify gates remain unchanged.
  The repaired source has been checked against the exact upstream blob;
  successful Rust execution remains pending hosted Build evidence.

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
