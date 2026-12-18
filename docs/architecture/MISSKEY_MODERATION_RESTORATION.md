# Misskey moderation restoration — architecture review

Status: LOCAL_PENDING_RELEASE. No production changes, publication activation or deployment are authorized by this document.

## Evidence and scope

The historical GPoint deployment used a separately built sensitive-detector container. The current Native First pipeline deploys Core, Mini App and, when selected, Eros using immutable image digests and Kamal. The old Compose definition is historical and is not a current deployment mechanism. The previously observed production API/Worker configuration had no active Misskey endpoint. Runtime state must be checked again during the authorized release preflight.

The [official package](https://github.com/misskey-dev/sensitive-detector/pkgs/container/sensitive-detector) publishes `ghcr.io/misskey-dev/sensitive-detector:0.0.2`, with package digest `sha256:e88d6aaa4f2dcd027d4a0f133dfc26f96f45398f6db7d93364ff1924e8275425`. The package also lists 0.0.3 and separate amd64/arm64 digests. A read-only GHCR manifest check confirmed the index digest and linux/amd64 digest `sha256:6af0a49e2a870c13ddf1d9ddf30425762b1815828da57f396a5424d039e8bde6`. The image config labels identify the same source revision, version and MIT license. Labels alone do not attest provenance or model contents; verify provenance and model hash before release. The [v0.0.2 release](https://github.com/misskey-dev/sensitive-detector/releases/tag/v0.0.2) corresponds to source f91d4bc978bea30aee7c1be1c2b6932c5818c7ec, the existing GPoint pin. Prefer the official image if these checks pass. No local Docker repair is needed for CPU inference testing.

The upstream [API](https://github.com/misskey-dev/sensitive-detector/blob/v0.0.2/docs/api-detect-images.md) returns ordered per-part results, including partial failures under HTTP 200. Its defaults include ten parts, two concurrent jobs and a 60-second timeout. The image requires authenticated TCP. The config must be supplied at /config/config.mjs; GPoint's existing config reads GPOINT_SAFETY_API_KEY. Keep the port private on the Kamal network with no host binding or proxy route. Use an immutable digest, non-root user, read-only filesystem, dropped capabilities, bounded resources, restart and healthcheck. The existing upstream image does not supply the GPoint config mount by itself.

## Local CPU measurements

Original ONNX model SHA-256 5d301453a17e10878d412bc9d03a4a2d0e8c9a54b03158d2b714dd2d83caa6de; ONNX Runtime 1.27.0 CPU, two intra-op threads, one inter-op thread on Mac. RGB 299x299 with white padding, float32 / 255. Pillow preprocessing approximates the Sharp adapter. This is a direct model test, not a deployed HTTP service test.

The retained aggregate from the earlier CPU run contains 49 image files and 35 frames from seven videos (five uniform samples per video). No new inference was run for this review.

| Input | SAFE | SUGGESTIVE | UNCERTAIN / REVIEW | EXPLICIT | REVIEW share |
| --- | ---: | ---: | ---: | ---: | ---: |
| 49 photos | 2 | 15 | 29 | 3 | 59.18% |
| 35 video frames | 4 | 1 | 25 | 5 | 71.43% |
| Combined 84 observations | 6 | 16 | 54 | 8 | 64.29% |

SAFE corresponds to Neutral, SUGGESTIVE to Sexy, EXPLICIT to Porn/Hentai, and below-threshold results to UNCERTAIN. No Hentai outputs were recorded. These are historical aggregate outputs, not independent policy labels. The preserved record does not bind each result to a reviewed publication or frame, and the previous independent photo relevance labels are not safety labels. Confirmed false blocks, missed violations and their rates are therefore **not determinable**. The 3 photo and 5 frame EXPLICIT outputs are candidates for review, not confirmed violations or false blocks. Sexy alone is not a block. Video frame REVIEW share is not a whole-video decision rate; all seven videos remain REVIEW under the full-video safety requirement. The files are not necessarily unique publications. No personal content is included here.

An independent authorized safety annotation of each retained observation, with identity alignment and adjudication of disagreements, is required to establish false-block and miss rates. If the mapping was deleted, these rates cannot be recovered from aggregate counts. No new geometric calibration is used as evidence of classification quality.

A separate synthetic 6-second 640x360 24 FPS video was decoded and inferred sequentially. Results include FFmpeg startup and decoding.

| Sampling | Frames | Wall seconds | Mean inference ms | Frames/s | Process CPU seconds | FFmpeg CPU seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 FPS | 12 | 0.671 | 51.84 | 17.89 | 1.248 | 0.096 |
| 5 FPS | 30 | 1.760 | 57.22 | 17.05 | 3.442 | 0.128 |
| 10 FPS | 60 | 3.337 | 54.74 | 17.98 | 6.611 | 0.160 |
| All 24 FPS | 144 | 7.913 | 54.46 | 18.20 | 15.754 | 0.279 |

Peak process RSS was approximately 323 MiB in the synthetic run and 346 MiB in the local media run. These figures cannot be transferred directly to Layer7. No concurrent production load or VPS inference was measured. For capacity planning at two posts per model per day and 20% video, 100 / 500 / 1000 / 5000 / 10000 models imply 40 / 200 / 400 / 2000 / 4000 videos per day. Multiply by actual mean duration and FPS to estimate frames; compare to measured Layer7 throughput and reserve headroom for other services. Full-frame checks still cannot prove safety of audio or guarantee correctness.

## Policy and limitations

Neutral maps to SAFE and Sexy to SUGGESTIVE. Sexy alone must not block. Porn and Hentai map to EXPLICIT, unknown/Drawing, low confidence, malformed or missing responses to UNCERTAIN. Existing policy retains manual review for uncertainty. The historical 0.8 confidence threshold is not a newly approved calibration. Unlabeled outputs cannot estimate false-block or missed-prohibited rates. A representative independently labeled and authorized set is required before approving thresholds. Video remains REVIEW until full-video moderation reliability is established; sampled frames can miss short scenes.

The adapter includes bounded ordered batches and fails closed on incomplete results. This does not yet connect a full-video moderation job to the importer. No automatic import or publication flags were changed.

## Release integration and rollback

The candidate integrates the official pinned image as a private Kamal accessory in both Core configurations. The existing protected workflow performs a read-only baseline check, provisions a root-only secret, verifies the image and boots the accessory before Core deployment. The accessory is restricted to the Kamal network, with no published port, read-only filesystem, dropped capabilities, restart policy and CPU, memory and PID limits. Its upstream healthcheck and runtime identity are verified. The API and Worker share the private network. The detector and automatic publication flags remain false. An unavailable or malformed response remains UNCERTAIN. The receipt binds the running accessory identity. Rollback checks the target receipt against its Core configuration, retains the accessory for an integrated target and stops/removes it for a pre-integration target after Core rollback. The protected secret is retained. No separate deployment path is authorized.

The rollback checks are exercised locally with mocked Docker and workflow contract tests. Real Kamal boot, private reachability, image health and rollback on Layer7 require an authorized release and remain unverified. A failure during accessory boot or rollback must stop the release for reconciliation; do not invoke a parallel deployment.

## Layer7 measurement plan

After an authorized deployment, establish a read-only baseline of CPU, memory, restarts and health for Core, Worker, PostgreSQL, Redis and Eros. Use only a bounded approved synthetic workload, one request at a time initially. Record wall time, process CPU, peak RSS, throughput, batch size and error/partial-response counts at 2, 5, 10 FPS and native frame rate. Monitor contention and stop on health degradation or resource pressure. Verify every ordered result; never promote an incomplete batch. Full-video safety remains REVIEW. No Layer7 measurements or live smoke were performed for this candidate.

For planning only, two posts per model per day, 80% photos and 20% videos, one photo per photo post and 60-second videos at 24 FPS give the following daily demand. Actual album size, duration, frame rate and headroom can change demand substantially.

| Models | Photos/day | Videos/day | Frames/day at 2 FPS | Frames/day at 24 FPS |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 160 | 40 | 4,800 | 57,600 |
| 500 | 800 | 200 | 24,000 | 288,000 |
| 1,000 | 1,600 | 400 | 48,000 | 576,000 |
| 5,000 | 8,000 | 2,000 | 240,000 | 2,880,000 |
| 10,000 | 16,000 | 4,000 | 480,000 | 5,760,000 |

Add photo inference and divide by measured sustainable Layer7 throughput and available processing time. Sampling cannot guarantee detection of short scenes. Mac timing is not a Layer7 capacity estimate.

Status remains LOCAL_PENDING_RELEASE. Independent labeled safety validation and Layer7 runtime measurements remain open. No push, deployment, activation or Eros changes were performed.

## Calibration review

The original model was rerun locally on the existing export, with Sharp 299×299
preprocessing and the same five uniform frame positions per video. No media or
per-item scores are stored in Git. A visual-only preliminary annotation was
frozen before inference. It is not independent expert adjudication or proof of
rights, age or consent. Three photo observations were marked REVIEW, and the
remaining observations provisionally ALLOW. There is no confirmed BLOCK
control. The same author and correlated video frames limit generalization.
The photo split was 35/14 and the video split four/three whole videos (20/15
frames). A cross-photo near-duplicate split audit and independent labeling
remain necessary. No threshold is approved from this sample.

With the current contain/white-pad preprocessing, top classes for photos
were Sexy 35, Neutral 6, Porn 8; for frames Porn 9, Sexy 12, Neutral 14.
Drawing and Hentai were never top. Median maximum scores were 0.781 and
0.625 respectively. The 0.8 cutoff alone marked 30/49 photos and 25/35 frames
uncertain. This new Sharp run differs by one photo from the historical Pillow
run; resizing and decoder differences matter. Scores are not calibrated
probabilities of a policy violation. Mean score vectors in
Drawing/Hentai/Neutral/Porn/Sexy order were 0.008/0.005/0.171/0.202/0.614
for photos and 0.016/0.009/0.387/0.286/0.302 for frames.

For comparison, stretch and center-crop changed photo low-score counts to
24 and 23 and frame counts to 28 and 27. Cropping discards evidence and
stretching distorts it. Neither is adopted.

Preliminary decisions below combine 49 photos and 35 frames. Counts are
ALLOW / REVIEW / BLOCK, and false blocks refer only to provisional ALLOW
annotations. REVIEW annotations are not proven violations.

| Threshold | Calibration (55) | Holdout (29) | Provisional false blocks, calibration / holdout |
| --- | --- | --- | --- |
| 0.8 | 16 / 35 / 4 | 5 / 20 / 4 | 4 / 3 |
| 0.7 | 31 / 20 / 4 | 7 / 18 / 4 | 4 / 3 |
| 0.6 | 37 / 12 / 6 | 12 / 13 / 4 | 6 / 3 |
| 0.5 | 41 / 7 / 7 | 18 / 4 / 7 | 6 / 6 |

At 0.5, one provisional REVIEW observation in each split becomes ALLOW.
There are no independently confirmed forbidden positives, so miss rate is
undefined at every threshold. The 10% unnecessary-REVIEW target cannot be
validated. Keep 0.8 and the existing preprocessing, safety gates and disabled
publication flags. Video decisions require full-video safety review even
when individual frames are ALLOW. For launch, obtain independently
adjudicated authorized positive and negative controls, deduplicate and split
by publication/creator, then verify private Layer7 health and resource limits
through the authorized pipeline. No deployment or activation was performed.

## Separate-threshold exploration

The prior private per-item vectors were deleted. The original model and export
were available locally, so 49 photos and 35 uniformly sampled frames were
rescored on CPU using the same Sharp contain preprocessing. These are
reconstructed scores, not the original saved vectors. The previous visual-only
provisional labels and split were reproduced. No independent adjudication or
confirmed forbidden control was available. All frames from one video stay
in the same split. Photo near-duplicates and shared authors may still leak
across splits. Results are exploratory and cannot establish safety equivalence.

The offline comparison sums Neutral+Sexy as allowed evidence and Porn+Hentai
as forbidden evidence. Drawing remains a separate uncertainty signal. These
sums are heuristic scores, not calibrated safety probabilities. BLOCK requires
forbidden score at least 0.80 and greater than both other scores. ALLOW
requires the stated minimum allowed score, maximum forbidden score and
allowed score greater than Drawing. All other cases remain REVIEW.

| Rule (allow minimum / forbidden maximum) | ALLOW | REVIEW | BLOCK | Provisional ALLOW blocked | Provisional REVIEW allowed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current top class 0.80 | 21 | 55 | 8 | 7 | 1 |
| 0.95 / 0.02 | 6 | 70 | 8 | 7 | 1 |
| 0.90 / 0.05 | 13 | 63 | 8 | 7 | 1 |
| 0.85 / 0.10 | 29 | 47 | 8 | 7 | 1 |

Across calibration/holdout respectively, the 0.85/0.10 rule produced
ALLOW/REVIEW/BLOCK 18/33/4 and 11/14/4. The current rule produced 16/35/4
and 5/20/4. One provisional REVIEW was allowed under both rules on holdout.
There are no independently confirmed forbidden positives, so the risk of
missed violations cannot be estimated. The additional allows do not establish
an improvement. Retain the current production threshold and disabled
publication. The offline comparison script is not wired into runtime.

Technical release preparation retains the pinned private accessory and
rollback gates described above. No production changes, push or deployment
are authorized. Independent labeled controls and Layer7 verification remain
open before activation.

## Subsequent architecture decision

See [DeepSeek-only safety assessment](DEEPSEEK_ONLY_SAFETY_ASSESSMENT.md) for the proposed manual pilot and evidence gaps. Misskey remains in place pending architecture approval.
