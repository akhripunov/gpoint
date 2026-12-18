# DeepSeek-only architecture assessment

Base: 85feacc4c394cb9baa0f5b15c1bb34595647ed05. This is a research decision, not a production change. Status: LOCAL_PENDING_RELEASE.

## Decision

DeepSeek can consolidate thematic analysis, caption cleaning and translation in one multimodal request. The evidence does not establish that it can replace independent safety moderation for automatic publication. A Misskey-free pilot is feasible only with mandatory human moderation before every publication. Retain the existing Misskey implementation and disabled publication controls until a separate architecture and OWNER decision.

## Evidence and scope

The historical ME-98 photo run had 42/43 matching thematic decisions and 43/43 valid responses. The 38 accepted captions matched the frozen references. The video run had 7/7 valid thematic responses, all IMPORT, with 7/7 cleaned captions matching and advertising removed. All seven final publication decisions remained REVIEW. English concepts were checked automatically, not independently adjudicated for translation quality. Earlier video labels matched 5/7; reasons for the two historical REVIEW labels were not retained. These small, screened samples do not measure forbidden-content recall. A valid JSON response and thematic IMPORT do not establish safety.

The historical 100 synthetic cases had 100 valid responses and 97 matching decisions. They measure policy behavior on synthetic examples, not real safety performance. Historical Misskey outputs cover 49 photos and 35 frames from seven videos. Their provisional visual annotations lack independently confirmed prohibited controls and cannot establish comparative miss rates. No new inference, threshold tuning or paid requests were performed for this assessment.

The base checkout does not contain the Smart Content Import policy module or its unified evaluation runner. The separately inspected local prototype contains a versioned policy and strict validator, but is uncommitted in a different worktree and is not part of this candidate. Its adapter still exposes separate vision and text methods. Do not treat the prototype as a deployed integration or merge its unrelated changes. The historical evaluation demonstrates a combined request in the runner, not production integration at this SHA.

## One-request design

Use the approved DeepSeek model through the existing OpenRouter integration, with image parts and caption/entities in one request. For video, include sampled frames and the caption, without audio, preserving frame identities and the original media. Request the existing structured fields for decision, category, media partition, reason, confidence, language, cleaned and English text, and safety flags. The same response can provide a thematic judgment and safety observations. No extra per-post AI call is necessary to produce those observations. Validate schema, media IDs, exact source fragments, rights, consent, required age evidence and safety flags in code. Keep thematic suitability distinct from final publication authorization.

The prototype validator requires independentSafety SAFE for IMPORT. Do not populate this field from the same model's output. A refusal, content_filter, timeout, malformed response or missing evidence produces REVIEW, never SAFE. A model-generated BLOCK requires review of evidence under existing policy. A model's confidence is not a calibrated safety probability. Keep existing privacy screening and strict ZDR, provider allowlisting and no fallback; fail closed if the route is unavailable. Check actual provider identity and request parameters before any future pilot.

DeepSeek documents vision inputs and an optional basic input/output safety check. Its documentation explicitly leaves the service provider responsible for content review. Direct API documentation does not establish that the same option is supported on the selected OpenRouter route. ZDR is a data-handling constraint, not a measure of classifier accuracy. See [vision](https://api-docs.deepseek.com/guides/vision/), [model safety](https://api-docs.deepseek.com/guides/safety/) and [OpenRouter routing](https://learn.openrouter.ai/courses/control-routing/provider-selection).

## Independent safety evaluation needed

No lawful independently labeled prohibited-positive control set or aligned safety ground truth was available in the retained records. No safety sensitivity, false-negative rate or equivalence claim can be made. Do not infer safety from provider refusals or from the absence of observed violations.

For a future approved evaluation, use legally authorized, independently adjudicated materials and policy-defined labels. Include safe sensual adult content, prohibited-category examples that may lawfully be evaluated, ambiguous cases and temporally brief video events. Do not transmit unlawful or non-consensual material or content prohibited by provider terms. Keep confidential data local. Use separate calibration and held-out sets grouped by source and video; freeze labels before inference. Record false allows among independently confirmed violations, false blocks among eligible content, REVIEW coverage, refusals, invalid outputs and per-category confidence intervals. Report both model judgments and final gate decisions. If no permissible positive set exists, report the corresponding capability as unmeasured.

Sampling can miss a short scene between frames, and does not check the audio or establish rights or age. Even full-frame inference can make errors. Whole-video safety cannot be established from a few frames. Zero observed misses in a small set is insufficient evidence of zero risk. Any future automatic authorization requires independent validation against an approved risk threshold and policy approval.

## Manual pilot

Keep all candidates in REVIEW. Review each original photo and entire video including audio where relevant, verify author rights, consent and required age independently, and record the reviewer decision and evidence reference without private media in logs. Reject confirmed violations and hold uncertain items. Keep existing moderation and publication flags unchanged. Limit the pilot to authorized creators and apply the existing access and privacy controls. Monitor reviewer disagreement and errors, and stop on safety or privacy incidents. A manual approval is not a validation of autonomous model safety.

No new services, Eros changes, deployment or activation are included. Historical cost and performance results remain in ME-98. Additional paid tests require separate approval.

## Final evidence review

Base: 2b8dd4a723c052bb71e6e7970f0df4373348b000. Decision **C — insufficient data for a final safety-equivalence decision**. DeepSeek is the thematic analyzer; retain the independent moderation boundary or mandatory human review. No automatic publication authorization follows from this report.

### Separate measurements

| Measure | DeepSeek photos | DeepSeek video | Misskey photos | Misskey video frames |
| --- | --- | --- | --- | --- |
| Historical observations | 43 publications | 7 videos, 36 sampled frames | 49 files | 35 frames from 7 videos |
| Thematic agreement | 42/43 (97.67%) | 5/7 against historical labels; 7/7 thematic IMPORT | Not measured | Not measured |
| Structured response / validator | 43/43 | 7/7 | Not applicable | Not applicable |
| Correct safety allows | Not measurable | Not measurable | Not measurable | Not measurable |
| False blocks / missed violations | Not measurable | Not measurable | Not measurable | Not measurable |
| Unjustified REVIEW | Not measurable | Not measurable; 7/7 final REVIEW | Not measurable; 29/49 UNCERTAIN | Not measurable; 25/35 UNCERTAIN |
| Provider refusal rate | Not separately recorded | Not separately recorded | Not applicable | Not applicable |
| Historical mean latency | 1.505 s on an earlier 40-post run, not the 43-post run | 1.762 s | No comparable API measurement | No comparable API measurement |
| Historical cost per request | $0.003964098 / 43 = $0.00009219 | $0.000521366 / 7 = $0.00007448 | No paid AI request | No paid AI request |

Photo and video thematic results are from separate completed ME-98 runs. Photos and videos were screened for external processing. Historical Misskey distributions were SAFE/SUGGESTIVE/UNCERTAIN/EXPLICIT 2/15/29/3 for photos and 4/1/25/5 for frames. A label distribution is not an accuracy measure. The 49/35 observations cannot be matched reliably to the 43/7 DeepSeek decisions and independently adjudicated safety labels. Frame counts cannot be interpreted as whole-video decisions. Historical refusals were not recorded as a separate outcome. No confirmed forbidden-positive control set or independent safe/unsafe adjudication is available. Consequently safety allow precision/recall, false-block and miss rates, and unjustified-review rates cannot be calculated. No rate is asserted as zero.

The final video report recorded 36 sampled frames in seven requests. It did not establish safety on each frame or across the complete video. Historical thematic answers cannot establish per-frame violation sensitivity or reliable resolution of conflicting frames. In a future approved test, demand per-frame evidence or explicit uncertainty, reconcile conflicting observations conservatively, and keep whole-video REVIEW until separately reviewed. Missing visual information, partial responses, refusals and invalid JSON must never authorize publication. Sampled frames can miss events between samples; audio was not assessed. The independent evidence and rights/consent/age gates remain mandatory.

### Budget and execution

Latest cumulative ME-98 receipt reports $0.052924154 spent of $2, leaving $1.947075846. No new paid requests were made. A historical synthetic runner reserved up to $0.0415733472 per call. At that conservative historical reservation, 43 photo + 7 video requests would reserve $2.07866736, exceeding the remaining budget. This is a reservation scenario, not a current price quote or permission to spend. A future run needs a verified current route-specific maximum, actual input/output limits, a confirmed budget ledger and independent control labels before any spending. Do not retry paid calls automatically.

The existing offline Misskey contract tests passed (24 tests). These tests do not measure model accuracy. No new Misskey inference, DeepSeek inference, media transfer, calibration, deployment or activation was performed. No new independent labeling was represented as completed. Keep publication disabled and preserve the existing safety policy.
