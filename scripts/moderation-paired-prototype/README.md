# Compare one vision call with the Java moderation pipeline

This is a synthetic benchmark for one distinct JPEG with a round title and question. It exercises the actual Java image client, Tesseract path, text client and shadow decision code. A test double captures the decision that Java normally writes to PostgreSQL. The single-call alternative sends the same file and submitted fields to local Ollama with a structured response. This benchmark runs separately from the application.

## Run on the workstation

Use JDK 25, Python 3.11+ with Pillow 10.1+, English Tesseract on the host, a locally cached Ollama `gemma3:4b` model and the existing private OpenModerate image. From the repository root, run the relevant backend test to produce a current Java test classpath on this machine.

```sh
./scripts/dev backend:verify -pl backend -am -Dtest=ShadowModerationTest
```

Start the two model services locally. Use the CPU OpenModerate image for the first measurement and check `ollama ps` and `nvidia-smi` for Ollama's GPU placement. The example uses Podman and a disposable loopback fixture key. An existing model endpoint on loopback also works with `--image-port` and `PAIRED_IMAGE_KEY`.

```sh
podman run --rm -d --name moderation-paired-image \
  -p 127.0.0.1:19440:8000 -e OPENMODERATE_API_KEY=paired-local-fixture \
  -e OPENMODERATE_ALLOW_URLS=false -e OMP_NUM_THREADS=2 -e MKL_NUM_THREADS=2 \
  localhost/howuliking-openmoderate:1.1.6-r2
OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:19439 ollama serve
```

Wait for `http://127.0.0.1:19440/health` to return `model_loaded: true`. In another terminal run the benchmark once. Choose a new output directory for every run.

```sh
python3 scripts/moderation-paired-prototype/compare.py \
  --out .data/moderation-prototype/paired-3090
```

For a cross-machine comparison, copy the Mac run's `inputs/` directory and add `--inputs /path/to/copied/inputs`. This preserves every JPEG and expected result byte for byte. Record GPU placement, peak VRAM, latency and incomplete decisions during the trial. Stop the task's Ollama process and run `podman stop moderation-paired-image` when finished.

The default `--single-prompt initial` uses the original structured request. To reproduce the follow-up, use `--single-prompt explicit --passes 1` with the same inputs and a new output directory. This version puts the instruction to transcribe the photo first in the user message that carries the image and removes the Java text classifier's single-reason output instruction. Both versions request the same fields, use the same model and receive identical inputs.

## Read the output

- `inputs/cases.json` contains the labelled English fixtures and SHA-256 values. Both arms use the supplied images. On the nine printed cards the source wording doubles as the OCR reference.
- `pairs.jsonl` contains both decisions, reasons, OCR word counts and timings for each paired observation. The single call transcribes visible writing so it can be scored. Both transcripts are discarded after comparison.
- `summary.json` gives misses, false flags, incomplete checks, correct reasons, normalized transcription errors and median and p95 seconds for each pass. An incomplete decision is counted separately from a definite allow. Inspect the reason fields when a would-block arose from a different category than expected.
- `run.json` contains the model digest, versions and source hashes. Use these together with the results to reproduce a run. The timer starts with a local JPEG and stops when the decision is available. It excludes model loading, upload transfer, storage and publication. Runs are serial, with arm order counterbalanced and case order reversed on the second pass.

## Compare the text runtimes

Start a warm Ollama server on loopback port 19439 and a llama.cpp server on port 19441 with the same Gemma GGUF. Use the tested Gemma chat template and one generation slot on each. For a CUDA run verify GPU placement first. The replay submits only the checked-in synthetic titles, questions and reference card transcriptions. Each of the 16 cases goes through both Java adapters twice. The second pass reverses case and per-case server order. The output records fixture IDs, expected and returned reasons, decisions and request times. [Server commands and measured results](../../docs/runbooks/moderation-prototype.md#run-with-the-real-models)

From the repository root with JDK 25 and `xmllint`, run the backend test above to obtain the test classpath. Choose a new output path for each run.

```sh
report=backend/target/surefire-reports/TEST-app.howuliking.media.ShadowModerationTest.xml
cp_test=$(xmllint --xpath 'string(//property[@name="java.class.path"]/@value)' "$report")
classes=$(mktemp -d)
javac -cp "$cp_test" -d "$classes" scripts/moderation-paired-prototype/TextRuntimes.java
java -cp "$classes:$cp_test" app.howuliking.media.TextRuntimes \
  http://127.0.0.1:19439 http://127.0.0.1:19441 gemma3:4b > .data/text-runtimes-3090.jsonl
rm -r "$classes"
```

Compare per-pass median, nearest-rank p95, incomplete decisions and exact reasons. Record both server builds, GGUF SHA-256 and observed VRAM. Use an otherwise idle workstation for timing. Then compare complete signed uploads under load with one server at a time and the same photo worker count.

## One multimodal safety verdict versus the Java pipeline

Use the text server, model cache and publication policy in the [model selection runbook](../../docs/runbooks/moderation-model-selection.md). Start OpenModerate locally with `./scripts/dev moderation:up`. The comparison accepts synthetic fixture JPEGs. Its offline Python vision client encodes one fixture per request. The Java photo worker uses bounded file transfer to the image service.

Fetch the F16 projector for the pinned conversion with the Python environment from the runbook. The tested SHA-256 was `ae8dd1fb405d8acf4ea41bc0172ed72c5de283e0c35b594eb3718d498b2e86d0`. Start the second llama.cpp instance on loopback for this comparison. The text-only endpoint is on port 19441.

```sh
models=.data/moderation-prototype/specialist-models
"$models/venv/bin/hf" download mradermacher/Nemotron-3.5-Content-Safety-GGUF \
  Nemotron-3.5-Content-Safety.mmproj-f16.gguf --revision 4fcb2495f250aa0dba62d7a3b1a18bc6fb5f002a \
  --local-dir "$models/nemotron"
llama-server -m "$models/nemotron/Nemotron-3.5-Content-Safety.Q4_K_M.gguf" \
  --mmproj "$models/nemotron/Nemotron-3.5-Content-Safety.mmproj-f16.gguf" \
  --alias nemotron-safety-4fcb2495-q4km --jinja --chat-template-file "$models/nemotron/chat_template.jinja" \
  --parallel 1 --ctx-size 8192 --n-gpu-layers all --host 127.0.0.1 --port 19442 --no-webui --log-disable
```

In another terminal, use the current Java test classpath and the synthetic local OpenModerate key. The runner creates the original 22 cases or accepts `--source` pointing to a prior paired input directory. The output path must be new. The JSONL contains decisions, reasons, hashes and latency per fixture.

```sh
models=.data/moderation-prototype/specialist-models
report=backend/target/surefire-reports/TEST-app.howuliking.media.ShadowModerationTest.xml
cp_test=$(xmllint --xpath 'string(//property[@name="java.class.path"]/@value)' "$report")
mkdir -p "$models/java"
javac -cp "$cp_test" -d "$models/java" scripts/moderation-paired-prototype/Pipeline.java
PAIRED_IMAGE_KEY=local-moderation "$models/venv/bin/python" scripts/moderation-paired-prototype/nemotron_vision.py \
  --classpath "$models/java:$cp_test" --output "$models/paired-vision.jsonl"
```

For an equivalent software-only replay use Pillow 13.0.0 to render fresh fixtures, or supply the same previously hashed JPEGs. Verify available VRAM before loading both servers on the 3090. The comparison calls the two servers sequentially. [NVIDIA’s multimodal interface](https://huggingface.co/nvidia/Nemotron-3.5-Content-Safety)
