# Temporary downstream patches for Eros

The pinned upstream checkout stays unmodified. The existing Native Release
Build job applies the reviewed patch set to a disposable checkout before it
builds the GPoint Eros image. No fork, extra workflow, or automatic update is
used.

## 0005 — English Noise Cancellation punctuation

- **Reason:** Eros 2.8.4 omitted ASCII period from `SENTENCE_DELIMS`. Under
  Noise Cancellation, assistant history without another recognized delimiter
  was transformed to an empty string and dropped.
- **Upstream:** Eros `v2.8.4`, exact commit
  `b547130739716888524e9b8b82ab444b0b453c1b`.
- **Changed upstream file:** `crates/eros-engine-server/src/repetition.rs`.
- **Patch file:** `0005-english-noise-cancellation.patch`.
- **Patch SHA-256:** `cb74f182edaf396a68d6810717ec544f18116ec5706b311f1160bd4027d404fb`.
- **Regression coverage:** ASCII English sentence boundaries; one sentence;
  Mr./Dr./e.g./i.e.; decimals; ASCII and Unicode ellipses; mixed punctuation;
  Chinese, Japanese and Russian delimiters; existing Echo Cancellation tests.
  The Eros repetition module passed 26/26 tests with Rust 1.98.1.
- **Saved V10.8 response replay:** the original code produced empty retained
  outputs for A 58/60 and B 60/60. The patch reduced this to A 14/60 and B
  12/60 (46/60 and 48/60 retained outputs). The same 120 saved responses were
  used; no model was called. This confirms a large improvement, while the
  remaining empty outputs show that this patch does not eliminate every
  Noise Cancellation drop case.
- **Removal condition:** upstream contains an equivalent tested fix, and the
  regression suite plus the saved 120-response V10.8 offline replay pass
  against that exact upstream SHA. Then remove this patch and the temporary
  patch application/identity checks in one reviewed GPoint candidate.
- **Tracking:** [ME-27 — V10.10 English Noise Cancellation Fix](https://linear.app/bestuzhev/issue/ME-27/gpoint-scoped-codex-connection-to-existing-agata-conversation).

The build and image verifiers bind the patched image to the exact Eros upstream
SHA, GPoint source SHA, immutable image digest, and this patch-set hash. A
rollback target predating this patch is expected to carry patch set `none` and
continues to be verified by its exact previously deployed digest.

For the official v2.9.2 pin (`3b43f1ad51707876087cea5314b6ae037a0d1772`), the upstream
`repetition.rs` Git blob is identical to v2.8.4
(`535f7c317e8293ab80bd0444c73a7ffdae4fe228`). The existing patch bytes are
preserved unchanged for this version upgrade; V10.28 context preservation is
separately scoped. Hosted build and synthetic E2E must still pass.
