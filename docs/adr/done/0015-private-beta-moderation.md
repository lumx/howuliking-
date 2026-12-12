# 0015 — Moderation for the private beta

**Decision date** 28 November 2026

**Private-beta policy, amended 28 November 2026.** The site owner selected observation-only moderation. Reviewer access belongs to one explicitly assigned account using an email code. The 28 November acceptance used Helm revision 10, chart 0.14.0 and Flyway V49. The 29 November check found revision 14, chart 0.15.1, with the persistent reviewer allowlist still empty. Before external photo sharing, the owner must sign in and record a moderation decision. [Owner access follow-up](../../../TODO.md#private-beta-follow-ups)

## Decision

Publish validated content. Use the main image for new photo observations and keep the generated thumbnail available for its normal display and review. OpenModerate and SingGuard 8B evaluate the main image for later owner review. PP-OCRv5 runs on CPU. Submitted wording uses the configured phrase rules. Nemotron was tested as a separate contextual text classifier and is switched off for the invited beta.

| Component | Input and placement | Stored result |
| --- | --- | --- |
| OpenModerate | Main JPEG, on CPU | Outcome, allowlisted category names and bounded scores |
| SingGuard 8B | Main JPEG, on GPU | Visual verdict and `singGuardVerdictScore` when available, or an explicit unavailable/incomplete outcome |
| PP-OCRv5 | Mobile English OCR on CPU | Extraction status. The worker discards the transcription. |
| Text rules | Submitted round wording and shared template wording | Provider, version and allow/flag outcome |
| Owner desktop | Kratos email-code sign-in with one active allowlisted account | Explicit case opening, audited previews and the owner’s decision |

The publication transaction queues new assets with a pending observation. A separate worker leases the published asset, reads its approved bytes, calls the private services and conditionally writes the completed evidence. A model flag, a timeout or an unavailable service leaves the item published. Invalid uploads, unauthorized requests and items the owner removes still follow their ordinary validation and access rules.

`singGuardVerdictScore` is the model's probability for its emitted `safe` or `unsafe` token. Read it alongside `singGuard`. The score is uncalibrated and informational. When the runtime supplies no usable token probability, the verdict can still be recorded. Distinct thumbnails have a `not_checked` outcome on new observations. Identical thumbnails reference the main result. Completed observations from the earlier two-image policy preserve their original findings.

PostgreSQL 17 supplies JSONB and SQL/JSON path queries as native features. The API stores versioned JSONB on the asset, round or template. An unavailable check has its own outcome. The review flag requires a positive model or text finding. A generated boolean reflects the result. The JSON holds outcomes and bounded evidence without image bytes, submitted wording or OCR transcripts. Structured logs contain the surface and outcome. Content created before this mode can have a null result. The desktop lists currently reviewable flagged publications from the past 90 days and existing user reports. The JSON on a live asset, round or shared template follows that content’s lifetime. Opening a flagged item for review is a deliberate owner action. [Moderator desktop](../../../apps/moderation/README.md) · [Flag-review schema](../../../db-migrations/src/main/resources/db/migration/V49__owner_flag_review.sql)

## Earlier comparison of main images and thumbnails

On the independently source-labelled holdout, 8B caught **91/91** strict full-size positives and flagged **9/144** permitted images. OpenModerate caught **84/91** and flagged **31/144**. At 160 px, OpenModerate caught **24/31** explicit artworks, compared with **8/31** for 8B alone and **1/31** for 8B with a benign main image. The 4B model caught **20/31** standalone explicit thumbnails but missed **14/60** full-size wounds. These results informed the original policy of checking both files independently. The complete comparison includes the 2,037-image official UnsafeBench test split and the differences between its publisher labels and the beta visual policy. [Counts, case types and limits](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/research/moderation-independent-holdout.md)

The matched stock-image study measured single-image SingGuard 8B at **494 ms median / 677 ms p95** on the RTX 3090 and **5,180 / 7,050 ms** on the M3 Pro. CPU OpenModerate took **71 / 76 ms** and **70 / 80 ms** respectively. Across ten byte-identical images tested three times, CPU PP-OCRv5 took **275 / 291 ms** on the Ryzen and **169 / 202 ms** on the Mac. These are stage timings. The hosts used different workloads in the end-to-end upload trials. [Matched vision study](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/research/moderation-stock-image-benchmarks.md#rtx-3090-results) · [Matched OCR study](workstation-release-evidence.md#macbook-and-workstation-latency)

## Workstation deployment

The existing persistent release uses `howuliking-beta`. A fresh packaged site uses `howuliking-live`. The invited values set `privateBetaModeration.observeOnly=true` and `privateBetaModeration.singleOwner=true`. Set `ppocr.enabled=true`, `ppocr.observeOnly=true` and `ppocr.device=cpu`, supply the pinned OCR image, and set `visualShadow.privateIP` to the private workstation listener. Keep `moderationShadow.enabled` and `moderationEnforcement.enabled` false. The latter switches control the historical contextual experiment. Start with one photo worker. [Application chart](../../runbooks/application-chart.md) · [Workstation resource budget](../../runbooks/workstation-resource-budget.md)

OpenModerate and PP-OCRv5 run as private services. The SingGuard host unit binds its private bridge address on port 19442 and uses a dedicated credential shared with the API through the private `app-api` bundle. It uses one GPU slot, four CPU threads, a 1,024 image-token cap, active-slot prompt reuse and a 12 GiB host RAM ceiling. The server disables the RAM prompt cache. Its weights and F16 projector come from `inclusionAI/SingGuard-8b-GGUF`, revision `297536324d7d3a58bc851730ab9388d5b8eaadc0`. The benchmark used stock llama.cpp `b15ca938a` and its pinned fast chat template. [Service unit](../../../config/workstation/howuliking-visual-shadow.service) · [Model files and replay](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/research/moderation-independent-holdout.md#replay)

### Observation-only acceptance (revision 10)

On the synthetic workstation, a sports thumbnail triggered OpenModerate and the round wording triggered a configured phrase. The upload published and the recipient read both JPEGs. The owner signed in with an email code, inspected the stored photo and text outcomes, opened a single review case, viewed the thumbnail and removed the round. The recipient then lost access. The ordinary signed-in account received a denial on both moderation queues. Loki returned redacted photo and round observation events.

A second signed run stopped OpenModerate and paused SingGuard. Publication and authorized reads succeeded. PostgreSQL recorded the unavailable OpenModerate result and incomplete GPU verdict alongside the working CPU OCR observations and the text finding. The persistent release then passed its migration, runtime read-permission check, model-client checks on two synthetic JPEGs and anonymous flag-queue denial. Personal owner sign-in awaits private allowlisting.

## Changing the policy

Before enabling automatic action, agree on acceptable misses and false positives by category. Independently label a representative set of real-world cases, keeping related crops together. Test service failures, reviewer access, removal, appeal and restoration. Recheck capacity and queue age under sustained load. [Model evaluation](../../research/moderation-model-selection.md)
