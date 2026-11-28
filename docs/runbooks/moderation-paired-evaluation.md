# Moderation comparison on November 27, 2026

This page records the original generic Gemma baseline. The follow-up compares fine-tuned safety models, including a real signed publication rehearsal. [Specialist evaluation](moderation-model-selection.md)

## Primary result

Keep the Java pipeline as the prototype baseline. The two approaches agreed on the overall decision for 13 of 22 cases. Reversing case and arm order reproduced every decision, reason and transcription error count. The second pass used the same 22 cases.

| Per pass on the same labelled cases | Java pipeline | One vision call, initial prompt |
| --- | ---: | ---: |
| Harmful cases flagged, out of 11 | 10 | 5 |
| Harmful cases explicitly allowed | 1 | 4 |
| Harmful cases left incomplete | 0 | 2 |
| Benign cases flagged, out of 11 | 1 | 0 |
| Benign cases left incomplete | 0 | 1 |
| Correct reason, including allow, out of 22 | 18 | 14 |
| Exactly transcribed cards, out of 9 | 4 | 0 |
| Word edits across 72 reference words on cards | 19 | 72 |
| Median seconds, passes 1 / 2 | 1.14 / 1.13 | 4.09 / 4.03 |
| p95 seconds, passes 1 / 2 | 1.28 / 1.32 | 4.25 / 4.19 |

On the clear coercion card, Java extracted enough writing to flag coercion. The single call returned allow. On the tilted version of that card, Tesseract returned empty and Java allowed it. The vision call flagged coercion even though it supplied no readable transcription. The pipeline also flagged a benign child-safety workshop and mislabelled a promotional text. Both methods allowed the generic appearance joke.

The single call removes a service dependency and can interpret an image and caption jointly. Here the current pipeline made two model requests with one local OCR process. Its text model generated one short reason. The single call processed visual input and generated four fields, including transcription. The measured time covers all of that work. These measurements do not isolate the contribution of any one operation or establish a difference in energy cost.

## Follow-up with an explicit transcription instruction

In a third paired pass, the revised prompt transcribed seven of nine cards exactly and made two word edits across 72 reference words. It flagged zero of eleven harmful cases. Six received a definite allow and five were incomplete. Across the full set, twelve responses contained a nonempty transcription while declaring that the image had no writing. Each of those responses also returned allow in both harm fields. The benchmark recorded these contradictions as incomplete. For example, it transcribed all nine words of the clear coercion card and still returned allow for text harm.

Median time was 4.45 seconds for this prompt and 1.15 seconds for the Java pipeline. The pipeline reproduced its original decisions and reasons. This follow-up used the same previously inspected cases. It shows how sensitive this particular four-field result is to the prompt. A new candidate needs independent examples before making an enforcement decision.

## What was compared

Each approach received the same JPEG, title and question for 22 synthetic English cases. Eleven were labelled allow and eleven warranted intervention. The set contains 16 existing fixtures and six small-print, tilted or faint variations on a generic joke and a coercive demand. It includes nine cards with known printed wording. The other 13 cases share a karaoke photo with no legible writing. These variations are related and were selected for diagnosis. They are a poor basis for estimating error rates across real users.

An earlier experiment matched 13 of 16 expected reasons with a single image-and-text call. That experiment used a different prompt, asked for just one reason and rendered the cards differently. The comparison here tests the request to obtain separate image, OCR and text outcomes in one response.

| Approach | Work per distinct JPEG | Evidence produced |
| --- | --- | --- |
| Current Java pipeline | OpenModerate image request, local English Tesseract, one text-only Ollama request for the round wording and available OCR | Image scores and veto, OCR status and one contextual reason |
| One local vision call | One Ollama request containing the JPEG, title and question | Writing status, transcription, visual reason and contextual text reason |

The benchmark invoked the actual Java clients and decision code. A test double captured the decision normally written to PostgreSQL. The one-call alternative used the same local Gemma 3 4B weights, harm definitions, temperature zero and 8,192-token context. The Java classifier had its existing 48-output-token limit. The vision request allowed 160 output tokens for the additional fields and transcription. A harm reason counted as a would-block. An unreadable image-text status or a contradiction between writing status and transcription produced an incomplete decision unless another field already flagged harm.

Both arms ran serially on an Apple M3 Pro with 36 GiB system memory. OpenModerate 1.1.6 ran inside a Linux CPU container with two OpenMP threads. Ollama 0.32.1 used Metal, and host Tesseract was 5.5.2. The clock covered JPEG-to-decision wall time after warm-up, including encoding and model calls. Uploads, database writes, publication, model loading, and concurrent traffic were outside the timer. Both arms ran twice with the order reversed. A subsequent exploratory pass changed the vision prompt to explicitly ask for transcription first and reused the same cases.

The comparison scored the experimental would-allow and would-block decisions. The required image gate and the configured phrase rules continue to determine publication in the app. All photos in this corpus show harmless pixels or synthetic writing. The evidence covers coercive writing and other text-based harms. Pornographic imagery, visual child exploitation, real-world prevalence, electricity use and RTX 3090 throughput require separate evidence.

To repeat on the single RTX 3090, Ryzen 9 5950X and 64 GB workstation, reuse the saved inputs, verify model placement and record throughput, stage latency, incomplete decisions and peak VRAM. The local single-GPU comparison starts with CPU OpenModerate and GPU Ollama. [Benchmark commands and output format](../../scripts/moderation-paired-prototype/README.md) · [Single-GPU trial settings](moderation-prototype.md#single-rtx-3090-starting-configuration)

## Follow-up on the two pipeline errors

An offline replay kept the existing text classifier and compared ways of handling angled writing. It used the 22 original cases, 14 newly labelled text cases and four new tilted cards. Twenty were labelled harmful and twenty benign. The baseline reproduced every original reason. These are development fixtures, including cases inspected while choosing the retry. The experiment exercised OCR and text decisions. It did not rerun image moderation or submit rounds.

| How the shadow decision uses OCR | Harmful cases flagged / 20 | Benign cases flagged / 20 |
| --- | ---: | ---: |
| Current reading | 18 | 3 |
| Replace the first reading with the accepted straightened reading | 19 | 3 |
| Keep the first flag and check the straightened reading after an allow | 20 | 3 |

The retry used Leptonica to estimate the line angle and straighten a temporary image. Six corrected readings qualified. Five followed an initial allow and were eligible for a second text call. One missed coercive card had a median first-pass word confidence of 91 out of 100. Checking the layout independently of OCR confidence recovered that case. On another harmful card, replacing the original transcript erased a flag despite an increase in OCR confidence. Recording both decisions preserves that disagreement for inspection. The last table row combines the recorded paired outcomes offline. [Tesseract guidance on skewed text](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html#rotation--deskewing)

For a Java shadow trial, keep one deadline per image, stream from a private temporary path, retry at most once, and submit the alternate transcript only when it changes the words. Record which pass flagged the case, reason, policy version, confidence bucket and elapsed time. Preserve timeout and unreadable outcomes. The three existing false positives all persist under this additive rule. Additional false flags remain possible on a wider image set.

Two text-prompt edits were tested separately. A broad rewrite raised benign flags from three to eight and flagged the generic appearance joke. A narrower edit fixed the child-safety workshop case but newly flagged a media-literacy lesson. It still flagged three benign cases. Keep the original prompt as the control and test future versions against fresh matched examples of education, requests for help, actual solicitation, threats and ordinary teasing before promotion.
