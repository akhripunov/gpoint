# Misskey moderation restoration — architecture review

Status: LOCAL_PENDING_RELEASE. No production changes, publication activation or deployment are authorized by this document.

## Evidence and scope

The historical GPoint deployment used a separately built sensitive-detector container. The current Native First pipeline deploys Core, Mini App and, when selected, Eros using immutable image digests and Kamal. The old Compose definition is historical and is not a current deployment mechanism. The previously observed production API/Worker configuration had no active Misskey endpoint. Runtime state must be checked again during the authorized release preflight.

The [official package](https://github.com/misskey-dev/sensitive-detector/pkgs/container/sensitive-detector) publishes `ghcr.io/misskey-dev/sensitive-detector:0.0.2`, with package digest `sha256:e88d6aaa4f2dcd027d4a0f133dfc26f96f45398f6db7d93364ff1924e8275425`. The package also lists 0.0.3 and separate amd64/arm64 digests. A read-only GHCR manifest check confirmed the index digest and linux/amd64 digest `sha256:6af0a49e2a870c13ddf1d9ddf30425762b1815828da57f396a5424d039e8bde6`. The image config labels identify the same source revision, version and MIT license. Labels alone do not attest provenance or model contents; verify provenance and model hash before release. The [v0.0.2 release](https://github.com/misskey-dev/sensitive-detector/releases/tag/v0.0.2) corresponds to source f91d4bc978bea30aee7c1be1c2b6932c5818c7ec, the existing GPoint pin. Prefer the official image if these checks pass. No local Docker repair is needed for CPU inference testing.

The upstream [API](https://github.com/misskey-dev/sensitive-detector/blob/v0.0.2/docs/api-detect-images.md) returns ordered per-part results, including partial failures under HTTP 200. Its defaults include ten parts, two concurrent jobs and a 60-second timeout. The image requires authenticated TCP. The config must be supplied at /config/config.mjs; GPoint's existing config reads GPOINT_SAFETY_API_KEY. Keep the port private on the Kamal network with no host binding or proxy route. Use an immutable digest, non-root user, read-only filesystem, dropped capabilities, bounded resources, restart and healthcheck. The existing upstream image does not supply the GPoint config mount by itself.

## Local CPU measurements

Original ONNX model SHA-256 5d301453a17e10878d412bc9d03a4a2d0e8c9a54b03158d2b714dd2d83caa6de; ONNX Runtime 1.27.0 CPU, two intra-op threads, one inter-op thread on Mac. RGB 299x299 with white padding, float32 / 255. Pillow preprocessing approximates the Sharp adapter. This is a direct model test, not a deployed HTTP service test.

49 local image files yielded 29 below the historical 0.8 threshold, 15 Sexy, 2 Neutral and 3 Porn. Seven videos sampled at five uniformly spaced points yielded 35 frames, 25 below threshold, 5 Porn, 1 Sexy and 4 Neutral. No decode/inference errors were observed. These are model outputs, not verified content labels. The files are not necessarily unique publications. No personal content is included in this report.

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

The current release role map and image build do not yet include a detector role. Before deployment, integrate its pinned image and private Kamal accessory lifecycle into the existing Native First workflow, including both Core configuration variants, exact artifact verification, secret injection, health/network checks, explicit scoped release authorization and rollback of the prior digest/config. Do not edit the live VPS or invoke a parallel Compose deployment. Verify API and Worker can reach the same private alias and fail closed on detector outage. Preserve Eros and existing release gates. Rollback must restore the prior verified accessory and environment state without enabling auto-publication.

Candidate is not READY_FOR_RELEASE. Required remaining evidence includes an exact-SHA handoff gate, canonical workflow integration tests, Layer7 resource and health measurements and labeled safety calibration. No push, deployment or activation was performed.
