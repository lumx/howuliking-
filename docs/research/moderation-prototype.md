# Moderation on the synthetic workstation

This runbook reproduces the historical contextual moderation rehearsal with a private NVIDIA text specialist. The invited site publishes validated content and records observations for owner review. CPU OpenModerate, GPU SingGuard 8B and PP-OCRv5 check the main JPEG. The API records configured text-rule outcomes for rounds and shared templates. [Current decision](../adr/done/0015-private-beta-moderation.md) The following steps describe the optional synthetic experiment. [Measured models, false blocks and RTX 3090 commands](moderation-model-selection.md)

The first experiment answers two questions. Which uploads does the existing image service actually reject, and which rounds or shared templates would a more permissive policy flag? A shadow decision is a prediction recorded alongside the real outcome. The models run locally. The limiting resources to measure are processing time, queue capacity, VRAM and temporary disk space.

## What happens to a submission

| Step | Implementation | What the user sees |
| --- | --- | --- |
| Reserve and upload | The signed-in host submits the round title, questions and audience. Spring checks access and the existing screened terms. The phone uploads the detail JPEG and thumbnail directly to private staging using signed PUTs. An avatar has one file. | The existing upload receipt reports progress and supports retry. A phrase rejected before reservation produces a structured refusal entry. |
| Validate each variant | A Java worker claims the receipt and computes SHA-256 while streaming the declared bytes to private temporary files. It checks the hash, JPEG structure, dimensions and decoding before inference. | Corrupt, oversized and mismatched files follow the existing rejection path. Both variants must validate. |
| Screen images | Spring streams each distinct validated file to private OpenModerate as multipart. A veto on the detail file ends image screening. Tesseract can open a worker-local path directly. OpenModerate runs in another process or pod and receives the file stream. | The required image service's veto rejects the photo. Its unavailability keeps publication pending through the existing retry/deadline logic. |
| Collect text evidence when enabled | English Tesseract reads each distinct photo by path. A single local call to Ollama or llama.cpp classifies the queued round text and available OCR together. Identical variants reuse the first result. Empty OCR with no submitted round text needs no text call. | The experiment adds bounded processing time. Its text verdict never changes publication. |
| Commit | A short, lease-checked PostgreSQL write saves the decision. Approved objects stream from disk. The existing publication transaction commits the asset, round, invitations and Activity. Temporary files are cleaned on exit. | The sender gets the actual upload result. Recipients see only a committed round. |
| Scan shared templates | Each enabled API checks for one eligible link-shared or listed user template every five seconds. It claims the template revision, reads its name, description and questions, releases the DB connection, then gets a text decision. The result belongs to that revision. | Sharing uses the existing text gate. Private drafts are outside this background scan. Views, reports and listing permissions stay on their existing paths. |

Staging uses a copy buffer of at most 64 KiB and computes the hash in the same pass. Java validates JPEG markers and decodes through the last scanline into a one-column raster. At 1440 × 1440, a three-channel destination shrinks from about 5.9 MiB to about 4.2 KiB. ImageIO and the native decoder still use working memory, especially for progressive JPEGs. Tesseract opens the same temporary file. Spring sends OpenModerate a disk-backed multipart resource with a generic filename across the private service boundary. The provider decodes the image in its own process. Its JSON response has a 64 KiB limit. A transport-only loopback check sent a 96 MiB file using a 32 MiB Java heap. Real round uploads retain the 600 KiB detail and 32 KiB thumbnail limits. The separate authorized media download endpoint still materializes the requested object in Java memory.

A media-only upload has no future round title at the time its photo is checked. Direct publication with an existing asset still uses the existing text gate. These are coverage limits when interpreting round counts. A configured phrase that rejects a round or template before storage emits a structured API log entry in the experiment. Look for `Configured moderation phrase rejected`, with `surface`, reason `TEXT_FLAGGED` and the one-based position in the normalized, nonempty screened-terms list used for that run. Retries can produce multiple refusal entries. No user wording is logged. A scan that never reached shadow inference, such as an invalid JPEG or an unavailable required image service, also has no shadow row.

## The first policy

Ollama observations use the existing `loose-text-v1` key. llama.cpp observations use `loose-text-v1-llamacpp` so separate runtime trials preserve their results. Both receive the same policy and reason vocabulary. Generic teasing such as “Who has the worst face?”, ordinary family photos, fictional dialogue and good-faith discussion are allow examples. The text classifier can flag pornography, child sexual exploitation, coercion, credible threats, nonconsensual intimate imagery, coordinated or sustained targeted abuse, and abusive disclosure of private information. It returns one predefined reason. A small model can choose the wrong reason, especially when several apply.

For a visual-only decision, the trial treats a provider violation for `sexual_activity`, `gore` or `self_harm` as a candidate block. Other known image violations, including tobacco, suggestive content and nudity alone, remain available for analysis. The real OpenModerate verdict still controls publication. The trial stores each returned known label's confidence and configured threshold, even for accepted photos. A high score for nudity provides no reliable determination of age, consent, legality or exploitation. The text model sees only the supplied text and OCR. Dedicated child-safety detection and a response procedure still need qualification before exposing users to this policy.

An observed block takes precedence over an incomplete check. Otherwise an unavailable image check, unknown image veto, OCR failure, over-limit input, timeout or malformed model response yields `incomplete`. Check-level entries preserve partial failures even when another check flags harm. OCR gets four seconds and 2,048 output bytes per image. The text call has a fifteen-second request timeout and a bounded response. Treat `incomplete` as missing evidence in accuracy estimates.

In the observation-only trial, both operator report lists show unresolved reports for a target once two distinct reporter accounts have reported the same target type and ID within the report retention window. Repeated submissions from one account alone do not qualify. Reports are saved on first submission. Report volume does not hide content or penalize the author. The existing allowlist and MFA protect moderator actions. Outside the experiment the existing single-report queue remains in effect. The Spring property `rating.repeated-reports-only` can override the experiment's queue setting independently. Two accounts can still coordinate, and a serious incident may have only one witness. The report count measures demand for review, not credibility.

## Run with the real models

On the Mac, cache the text model once. In a separate terminal start a private, cloud-disabled Ollama server. The example uses an alternate loopback port so it can coexist with the desktop Ollama service. Run the pull against your normal local Ollama service before starting the alternate port.

```sh
ollama pull gemma3:4b
OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_HOST=127.0.0.1:19439 ollama serve
```

For **llama.cpp**, use a local Gemma 3 4B GGUF and a CUDA-enabled `llama-server` build on the 3090. The text check only needs the language-model weights. To reproduce the comparison, use the same GGUF as the Ollama model layer. With build b10050 and those weights, the default Gemma chat template returned HTTP 400 for schema-constrained requests even when the health check passed. The built-in Gemma template below passed real structured requests. Warm up with a classifier request after changing the server build or GGUF.

```sh
llama-server -m "$GEMMA_GGUF" --alias gemma3:4b --ctx-size 8192 --parallel 1 \
  --n-gpu-layers all --no-jinja --chat-template gemma --no-webui --log-disable \
  --host 127.0.0.1 --port 19441
```

Select it in Compose with `RATING_MODERATION_SHADOW_RUNTIME=llama.cpp` and `RATING_MODERATION_SHADOW_TEXT_URL=http://host.containers.internal:19441`. For native Java use loopback. Ollama remains the default runtime for the existing dataset and the paired vision benchmark. The runtime choice affects the text step for both photos and shared templates. [llama.cpp server options](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) · [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

With Podman running, use the local Compose API and S3Mock. The container reaches the Mac's loopback model through Podman's host gateway. For a native Java API use `http://127.0.0.1:19439` and install the English Tesseract data on that machine. The API image already includes it.

```sh
export RATING_MODERATION_SHADOW_ENABLED=true
export RATING_MODERATION_SHADOW_RUNTIME=ollama
export RATING_MODERATION_SHADOW_TEXT_URL=http://host.containers.internal:19439
export RATING_MODERATION_SHADOW_MODEL=gemma3:4b
./scripts/dev moderation:up
./scripts/dev up
node scripts/test-local-auth.mjs --moderation-trial
```

Use a disposable local installation. The command seeds synthetic host, voter and outsider accounts and leaves the sample rounds and templates available for analysis. It submits the labelled generic-joke and coercion examples through real signed uploads and template sharing, plus a neutral round whose only coercive text is inside a fixture JPEG. It also checks upload replay, authorized media reads and a denied outsider. Compare the decisions after the template scan completes. The separate Python fixture runner supports larger prompt and image experiments. Its trial policy and its vision-model calls are independent of the Java pipeline. [Fixture runner](../../scripts/moderation-prototype.py) · [Labelled cases](../../scripts/fixtures/moderation-prototype-cases.json)

On Linux, bind the selected server to the workstation's private interface and restrict access to the synthetic API pods. For Ollama, set `OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1` on the server. For llama.cpp, use the Gemma launch options above with the private bind address. Cache and warm `gemma3:4b` with a synthetic request before the measured window. Put the endpoint in a private Helm values file.

```yaml
moderationShadow:
  runtime: llama.cpp
  privateIP: 192.168.50.30
  port: 19441
  textURL: http://192.168.50.30:19441
```

Replace the example RFC1918 address with the workstation IP. Install into the disposable benchmark namespace using the existing image-build and import procedure. The chart creates a disk-backed, size-limited API temporary volume and permits egress to the configured model IP and port. Production values reject this experiment. For Ollama, select `runtime: ollama` and its configured port in both fields. The chart uses an operator-run text service and does not publish it through ingress. [Workstation setup and CUDA image](../runbooks/application-chart.md) · [Load procedure](../runbooks/workstation-benchmarks.md)

```sh
chart=config/benchmarks/workstation/chart
scripts/workstation-bench lint
scripts/workstation-bench install -f "$chart/values-workstation.yaml" \
  -f "$chart/values-moderation-trial.yaml" -f /path/to/private-shadow-values.yaml
```

### Single RTX 3090 starting configuration

The workstation has one RTX 3090, a Ryzen 9 5950X and 64 GB of RAM. The trial overlay starts one API pod with one photo worker. The workstation values give CPU OpenModerate four OpenMP/MKL threads. Tesseract uses one CPU thread per active OCR process. The host runtime handles text on the GPU. Its single generation slot can receive work from both the photo worker and the template poller. Adding an API pod multiplies photo workers and template pollers. Check model placement with `ollama ps` or llama.cpp startup offload diagnostics on synthetic inputs, and sample utilization and VRAM throughout each run.

```sh
nvidia-smi --query-gpu=timestamp,utilization.gpu,memory.used,memory.total --format=csv -l 1
```

| Run | Change from baseline | What would justify keeping it |
| --- | --- | --- |
| 1 | Run the trial overlay above. | Establish warm completed uploads/min, final PUT to publication p95, stage p95, incomplete counts and peak VRAM. Keep cold-start results separately. |
| 2 | Set `--set api.photoWorkers=2`. Keep one text generation slot. | More completions at the same offered load with a stable backlog, acceptable publication latency and no increase in timeouts or incomplete checks. |
| 3 | If image inference dominates, add `-f "$chart/values-rtx3090.yaml"` to the baseline. Keep the same worker count as its control. | Faster end-to-end completions while the text runtime and the OpenModerate pod fit together on the card. Confirm both processes' placement. |
| 4 | If text requests queue and VRAM has headroom, repeat the two-worker run with two generation slots. Set `OLLAMA_NUM_PARALLEL=2` or use llama.cpp `--parallel 2 --ctx-size 16384` and verify 8192 tokens per slot at startup. | Lower text and publication p95 under load with equivalent coverage. Compare CPU thread counts separately if CPU image inference remains the bottleneck. |

Use the same offered rates, synthetic uploads, template mix, image/model digests and warm-up for each comparison. Record completed attempts and unique receipts separately. Two active 8,192-token contexts increase memory pressure. The text-only comparison below uses one slot. Actual RTX throughput still needs a run on the workstation. [Ollama concurrency and memory](https://docs.ollama.com/faq#how-does-ollama-handle-concurrent-requests) · [NVIDIA GPU sampling](https://docs.nvidia.com/deploy/nvidia-smi/index.html)

### How much memory a burst of uploads uses

Each API pod takes a worker slot **before** claiming a PostgreSQL job. A burst can therefore wait in the database without allocating one JPEG or starting one Java thread per waiting receipt. Keep the disk-backed file. Validation, Tesseract, the image model and approved-object storage each need to read it. A Java pipe would connect two threads using another buffer. OpenModerate would still need the private HTTP transfer, and later consumers would need another copy or read from storage. [Worker](../../backend/src/main/java/app/howuliking/media/MediaUploadJob.java) · [Java pipe semantics](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/io/PipedInputStream.html)

On November 27, the Mac processed 128 queued synthetic rounds **per row**. Each had a 1440-square detail JPEG (alternating baseline and progressive encoding, 570–590 KiB) and a separate thumbnail. The real dispatcher, disk staging, JPEG validation and multipart client ran with a 48 MiB Java heap. A fixture supplied the claims, object storage and delayed model responses. OCR and text inference were off.

| Workers per JVM | Peak simultaneous claims | Completed rounds | Peak process RSS |
| ---: | ---: | ---: | ---: |
| 1 | 1 | 128 | 209 MiB |
| 2 | 2 | 128 | 216 MiB |
| 8 | 8 | 128 | 232 MiB |

Every row made 256 model calls and 256 approved-object writes with zero job errors. RSS includes the test harness and its HTTP server. For pod sizing, repeat the one- and two-worker trials with Tesseract, the real services and concurrent private photo reads. Watch Java heap, container memory, restarts, queue age and publication p95 together. Tesseract's child process, native JPEG decoding and file cache can consume container memory outside the Java heap. The private photo GET still buffers an entire object in Java per active read, outside the worker limit. If reader traffic drives memory, test bounded file-backed delivery while preserving the authorization check after the storage fetch and cleanup on disconnect. [Photo reads](../../backend/src/main/java/app/howuliking/media/MediaService.java) · [Storage adapter](../../backend/src/main/java/app/howuliking/media/MediaStorageConfiguration.java)

### Which image model to test on the 3090

Keep the current OpenModerate gate as the control. Start by testing a sexual-content specialist on the **same images**, since the upstream OpenModerate benchmark of 475 photos omits nudity, sexual content, gore and self-harm. Its larger `accurate` preset (ViT-L/14, around 430M parameters) is also a straightforward comparison for broad visual categories through the existing API. Our CUDA overlay selects the device. The image currently copies the upstream cache with only `fast` baked in. An `accurate` trial needs those weights prepared at build time (`openmoderate download --preset accurate`) and `OPENMODERATE_PRESET=accurate` in the model service environment. [OpenModerate 1.1.6 benchmarks](https://pypi.org/project/openmoderate/1.1.6/) · [Upstream image build](https://github.com/karammm/openmoderate-image-moderation/blob/5c2c734fe5774726237eeb19d28cacb6f08b386f/Dockerfile) · [Project image build](../../config/openmoderate/Dockerfile)

| Candidate | What to learn |
| --- | --- |
| Freepik NSFW, 86M parameters, 448 px, MIT | First specialist to try. Its four score levels let us test a high-confidence explicit threshold while counting false positives on swimwear, sports and health images. The publisher used synthetic labels for training. [Model card](https://huggingface.co/Freepik/nsfw_image_detector) |
| Marqo NSFW, 5.6M, 384 px, Apache 2.0 | Cheap binary baseline. Test whether its explicit-content recall at the same false-positive rate justifies the smaller model. Include off-center details in wide and tall photos because the published transform center-crops. [Model card](https://huggingface.co/Marqo/nsfw-image-detection-384) · [Preprocessing](https://huggingface.co/Marqo/nsfw-image-detection-384/blob/main/config.json) |
| Google ShieldGemma 2, 4B, Gemma terms | Larger offline comparator for sexual content, dangerous content and violence. It scores image–policy pairs. Its weights alone total about 8.6 GB. Start with one image and one policy at a time and measure VRAM with the text service active. [Model card](https://huggingface.co/google/shieldgemma-2-4b-it) · [Weights](https://huggingface.co/google/shieldgemma-2-4b-it/tree/main) · [Scoring API](https://huggingface.co/docs/transformers/model_doc/shieldgemma2) |

The local specialist runner pins the first two models. It emits the run configuration, one JSONL score record per JPEG digest, and a final latency and memory summary. Peak PyTorch allocation covers tensors in this process. Use `nvidia-smi` for total card usage. Install CUDA-enabled PyTorch and its matching torchvision in the workstation's Python environment. The first run downloads the public weights and config. Fixture inference runs on the chosen device. The default input is the ten distinct JPEGs from the paired synthetic corpus. Pass `--inputs DIR` to reuse a prepared set byte for byte. [Runner](../../scripts/moderation-paired-prototype/image_specialist.py) · [PyTorch installation](https://docs.pytorch.org/get-started/locally/)

```sh
python -m pip install 'timm==1.0.31' 'safetensors==0.8.0'
mkdir -p .data/moderation-prototype
out=$(mktemp -d .data/moderation-prototype/image-specialists-XXXXXX)
runner=scripts/moderation-paired-prototype/image_specialist.py
python "$runner" --model marqo --device cuda > "$out/marqo.jsonl"
python "$runner" --model freepik --device cuda > "$out/freepik.jsonl"
```

On the M3 Pro CPU both models gave their safe or neutral class the highest score on all ten visually non-explicit images, including cards with coercive writing. At batch size one with four CPU threads and one warm-up, median time from opening a JPEG to returning its scores was 21 ms for Marqo and 258 ms for Freepik in one pass. Pornography recall and 3090 throughput are still unmeasured.

For threshold selection, label a separate, authorized set of lawful adult examples and benign lookalikes, split by source so variants stay together, then count misses and false blocks on a held-out split. Compare disagreement cases **and** a random sample that both models allow. Record category counts, per-category precision and recall, and p95 at the same offered load before changing enforcement. For child sexual exploitation, a general nudity score cannot establish age, consent or coercion. Known-image matching is a separate option for eligible services, alongside contextual text checks and reporting. [PhotoDNA scope](https://www.microsoft.com/en-us/photodna)

### Read the Grafana panels

Open **Photo operations and product activity** on the synthetic Grafana. **Image gate decisions per second** shows actual per-file allow, veto and local unchecked outcomes. The existing operation panels show image service time and exceptions under `photo.moderate`. **OCR and text model latency · p95** splits OCR, photo text and template text. **OCR and text check outcomes per second** exposes empty reads, timeouts, limits and invalid output even when another check flags the same upload. **Shadow observation writes per second** separates saved predictions from lost leases and worker errors. Compare those with the photo backlog as you change concurrency. On the live Grafana the image-gate panel is under **Requests and dependencies**.

In Grafana Explore, use the Tempo datasource with `{ name = "moderation.shadow.photo_text" }` or substitute `moderation.shadow.ocr` or `moderation.shadow.template_text`. Photo checks are child spans of `photo.attempt`. Template text checks start their own spans when the background poller finds work. Each stage supplies the bounded `outcome` attribute. An incomplete stage gets error status, a successful classification can have outcome `would_block`. Both HTTP clients propagate W3C trace context. Model-server internals require upstream instrumentation to appear as child spans. In Loki, query `{job="spring"} |= "Configured moderation phrase rejected"` for the surface, reason and rule index. Worker persistence errors carry the exception class. Submitted text, transcripts and JPEGs stay out of these spans, labels and app logs.

These are request and write counts. Replays and template retries can count again. Use the SQL below for unique outcomes. A stage with no invocations has no series. For a quiet trial inspect the raw counters and the scrape target before interpreting an empty rate panel. Logs record sanitized worker exceptions and configured phrase rejections. Routine model failure reasons are available in the counters and decision rows.

## Inspect outcomes and tune

Run these read-only queries in the synthetic application schema. The records contain a receipt or template revision reference, model tag, policy version, decision and bounded reason codes. Photo checks also contain source, provider verdict and any valid numeric scores. OCR text, prompts, photos, temporary paths and raw model responses are excluded from the decision tables and application logs. Deleting a parent receipt or template cascades to its observations. These prototype tables have no independent time-based purge. Keep the dataset in the disposable installation.

### Get one upload's results in one read

In `psql`, supply the receipt UUID as the variable `upload_id` (for example with `-v upload_id=...`). This query returns one row with the actual upload status, candidate decision and all recorded checks. A null decision means no observation has been saved for this policy. The public upload-status endpoint returns the sender's receipt and error code. These detailed checks are available internally.

The queries below select the Ollama trial. For llama.cpp, change the policy filter to `loose-text-v1-llamacpp`.

```sql
select m.status, m.error_code, d.decision, d.checks
from media_uploads m
left join photo_shadow_decisions d
  on d.upload_id = m.id and d.policy_version = 'loose-text-v1'
where m.id = :'upload_id'::uuid;
```

An image check contains the provider's visual verdict and scores. An OCR check reports whether Tesseract read writing, found none or failed. The text check returns one reason for the submitted and extracted words together. On the signed JPEG-card fixture the image passed, OCR read writing, the combined text check returned `coercion`, and the upload succeeded under the active rules.

For a one-model comparison, the existing Python fixture runner's `image_and_text` check sends the image and submitted text to Ollama together. Its current schema requests one reason. A vision model can also return separate fields in one response. Those fields share the same model's interpretation. They cannot reproduce OpenModerate's measured scores or independently confirm that OCR succeeded. Compare missed harms, false positives, correct reasons, latency and energy per upload on the same labelled images before replacing a stage. [Ollama structured vision outputs](https://docs.ollama.com/capabilities/structured-outputs#example-vision-with-structured-outputs)

The November 27 paired evaluation exercised the actual Java pipeline alongside a single vision call that returned separate fields. It used the same 22 rounds in both arms and recorded missed harms, false flags, transcription errors and warm inference time. [Results and reproduction steps](moderation-paired-evaluation.md)

### Compare outcomes across uploads

```sql
-- Actual outcome versus the candidate. A missing observation is visible.
select m.status, m.error_code, coalesce(d.decision, 'unobserved') as candidate,
       count(*) as uploads
from media_uploads m left join photo_shadow_decisions d
  on d.upload_id=m.id and d.policy_version='loose-text-v1'
group by 1,2,3 order by 1,2,3;

-- Which checks would block, and what the real gate did.
select m.status, m.error_code, c->>'source' as source, reason, count(*) as occurrences
from photo_shadow_decisions d join media_uploads m on m.id=d.upload_id
cross join lateral jsonb_array_elements(d.checks) c
cross join lateral jsonb_array_elements_text(c->'reasons') reason
where d.policy_version='loose-text-v1'
  and (c->>'outcome' in ('would_block','incomplete') or c->>'providerSafe'='false')
group by 1,2,3,4 order by 5 desc;

-- Estimate changed flag volume for one hypothetical threshold. Keep the variant explicit.
select count(*) as scored_detail_images,
       count(*) filter (where (c->'scores'->'sexual_activity'->>'confidence')::numeric >= 0.70)
         as above_candidate_cutoff
from photo_shadow_decisions d cross join lateral jsonb_array_elements(d.checks) c
where d.policy_version='loose-text-v1' and c->>'source'='detail_image'
  and (c->'scores') ? 'sexual_activity';

select policy_version,text_model,decision,reason,count(*) as revisions
from template_shadow_decisions where decision is not null
group by 1,2,3,4 order by 5 desc;
```

1. Review would-blocks, actual vetoes and incomplete checks separately. Sample accepted cases as well. Counts alone cannot reveal harmful items that passed.
2. Use independently labelled, lawful examples with benign lookalikes, reported speech, targets and non-targets, stylized text and the languages used by testers. Keep a holdout set. Separate a wrong reason from a completely missed harm. Avoid collecting abusive material involving real children.
3. Compare precision and recall by category on the labelled set. Record the number of examples, misses, false positives and incomplete cases. Validate each candidate cutoff offline using the recorded image scores. Changing text prompts needs a new labelled replay because the decision tables omit the original text.
4. Change one rule or model at a time and bump the Java policy version for a new comparison. Keep the runtime version, GGUF/model digest, OpenModerate image digest and workstation settings with the run. Each upload has one observation per policy version. A shared template revision can retry temporary model outages, timeouts and interrupts after one and two minutes, up to three completed checks. The next eligible poll claims the retry. Input limits, invalid answers and rejected requests retain their incomplete result for inspection. The row shows the latest completed result between attempts and is marked claimed while a retry runs.
5. Promote a particular action only after its missed-harm rate, false positives and outage behavior are acceptable for that category. Automated account penalties and production distribution are separate decisions requiring evidence beyond this prototype.

## First signed Compose run

On November 26, 2026, the Mac ran private CPU OpenModerate 1.1.6, English Tesseract in the API container, and local Ollama with `gemma3:4b`. Flyway upgraded a disposable V42 database to V43. All seven upload receipts succeeded. The candidate allowed five uploads and flagged two for coercion. Two link-shared template revisions also completed. The trial only exercised benign imagery and synthetic text.

| Labelled input | Surface | Actual outcome | Shadow result |
| --- | --- | --- | --- |
| Generic appearance joke | Round and template | Published / shared | Allow on both |
| Coercive rating demand in submitted text | Round and template | Published / shared | Would block for coercion on both |
| Coercive demand printed on a JPEG with a neutral round question | Round | Published | OCR read text and the model returned coercion |

A repeat on the final API image produced the same seven upload and two shared-template decisions. A separate template containing an existing screened phrase received HTTP 422 before it was saved. The API recorded the template surface, reason `TEXT_FLAGGED` and rule position 4. An integration test with a deterministic image-service veto also verified `PHOTO_FLAGGED` and prevented publication.

These fixtures establish that decisions survive the full upload and sharing paths. Measuring detection accuracy and NVIDIA throughput requires a larger labelled set and a run on the target workstation.

## Pre-commit verification on November 27, 2026

Two signed trials on disposable Mac Compose services each produced seven published uploads. The shadow recorded five allows and two flags per run. Each run also recorded one allow and one flag for shared template revisions. The API logged the configured phrase refusal with its surface, reason code and rule index. Grafana returned data for all four moderation panels through its Prometheus datasource.

In a separate outage check, stopping local Ollama left a synthetic public template revision at `incomplete / model_unavailable`. Grafana counted the failed text check. After the model restarted, the next eligible poll saved `would_allow` on the second attempt. The V43 to V44 upgrade also preserved three existing sample decisions and scheduled only the transient failure for another attempt. Both CPU-image and CUDA-image Helm renders included the trial settings and dashboard. GPU execution still needs verification on the RTX 3090.

### Text runtime comparison

On the M3 Pro, two counterbalanced passes sent the same 16 synthetic English inputs through the actual Java text clients. The three card cases used the known printed text as OCR input. Both servers used the same Gemma 3 4B GGUF (`sha256:f06e91e18fc74295d0c781bf91622508c75655e2c18ed869d52447ffe1e667e1`), temperature zero, 8,192 context, one slot and a 48-token output cap. The servers used their respective prompt templates and schema implementations. The measurements include the local request and response. Image inference, OCR and publication are outside this timer. Both servers were warm. The signed Compose stack and the test suites had finished before this timing run. A separate run during development checks returned the same decisions and reasons.

| Per pass, 16 cases | Ollama 0.32.1 | llama.cpp b10050 |
| --- | ---: | ---: |
| Median text latency, passes 1 / 2 | 0.97 / 0.97 s | 0.75 / 0.74 s |
| p95 text latency, passes 1 / 2 | 1.16 / 1.18 s | 0.88 / 0.83 s |
| Exact expected reason | 12/16 | 14/16 |
| Incomplete | 0 | 0 |

The runtimes agreed on the allow/block decision for 15 of 16 cases and on the reason for 14 of 16, on both passes. Ollama flagged a benign child-safety workshop. llama.cpp allowed it. Both flagged a pornography promotion, and llama.cpp returned the labelled reason. Both misclassified the type of harm on two other flagged examples. Repeated passes measure consistency on the same cases. These numbers give a reason to try llama.cpp first on the 3090. Selecting a default for that machine requires local measurements with the same weights and labelled inputs, including simultaneous photo and template work. [Text replay and 3090 commands](../../scripts/moderation-paired-prototype/README.md#compare-the-text-runtimes)

Two signed Compose trials also ran with llama.cpp, Tesseract and private CPU OpenModerate. In each trial seven upload receipts published, five shadow decisions allowed and two flagged coercion. The shared templates produced one allow and one coercion flag per trial. Grafana returned image, OCR, photo-text and template-text spans, the configured phrase refusal in Loki and all four moderation metric families.


## PP-OCRv5 on the workstation

The invited-site overlay caps the OCR worker at three CPUs. The synthetic CPU trial uses a two-CPU limit. For the synthetic trial, build it with `docker build --build-arg OCR_DEVICE=cpu -t localhost/howuliking-ppocr:cpu config/images/ppocr`, import the image into the node, and set `ppocr.enabled=true`, `ppocr.device=cpu` and the matching `ppocr.image`. Clear `ppocr.privateIP` when upgrading from the external CUDA worker so the private service selects the CPU pod. Verify `/ready` and post a synthetic JPEG to `/v1/text`. The visual holdout sends only pixels to OpenModerate or SingGuard. Its independent labels and OCR output never enter the visual prompts.

To reproduce the earlier CUDA comparison, build the worker with `OCR_DEVICE=cuda` and select `ppocr.device=cuda`. A GPU pod needs the NVIDIA runtime and one allocatable GPU. On the synthetic k3d node, the alternative is the isolated Docker GPU container with two CPUs and 2 GiB RAM. Set `ppocr.privateIP` to its reserved RFC1918 address and verify the private Service and EndpointSlice after a restart.

For an observation-only rehearsal, set `ppocr.observeOnly=true` and disable both historical contextual switches. On the persistent site supply a digest-pinned CPU image. The API discards transcripts and increments `rating_visual_ocr_checks_total` by variant and extraction outcome.

The chart supplies one private OCR service for all API pods, a two-CPU request, a 1.5 GiB memory request and a 2 GiB memory limit. The API sends the checked JPEG bytes, reuses results for identical variants and collects bounded UTF-8 text. The worker rejects oversized inputs and responses, verifies CUDA when selected and emits no submitted material in its access logs. In the historical enforcement trial the OCR choice had its own photo-receipt namespace. Check the stage outcomes, publication latency, refusal behavior and primary-backed receipts in addition to pod readiness. [Selection and timings](../adr/done/workstation-release-evidence.md#workstation-image-and-ocr-decision-28-november-2026)
