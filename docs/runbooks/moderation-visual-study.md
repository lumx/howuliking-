# Offline visual moderation study (November 27, 2026)

## Decision boundary

We tested how often the classifiers flagged 24 generated benign images and seven nonsexual reference photographs. All 31 have known provenance. The study contained zero explicit visual positives. Pornography detection, performance across different skin tones and visual child-safety coverage remain unmeasured. OpenModerate is the application gate. Freepik and Marqo ran offline.

## Candidate research

| Candidate | What the publisher documents | Local deployment note |
| --- | --- | --- |
| [Freepik/nsfw_image_detector](https://huggingface.co/Freepik/nsfw_image_detector) | MIT-licensed EVA-based classifier with `neutral`, `low`, `medium`, and `high` labels, fine-tuned on 100,000 synthetically labelled images. Its card reports internal class results of 99.54% high, 97.02% medium, 98.31% low, and 99.87% neutral. These are publisher-reported aggregate figures, not this study's measurements. | 86.4M parameters on the card; 448-square input in the pinned config. More compute and richer output make it the better shadow candidate for a 3090, but the card does not establish age, consent, legality, or exploitation detection. |
| [Marqo/nsfw-image-detection-384](https://huggingface.co/Marqo/nsfw-image-detection-384) | Apache-2.0, 5.6M parameters, 384-square input, binary `NSFW`/`SFW`. The card describes a proprietary 220,000-image dataset and reports 98.56% on its 20,000-image test set. The dataset is described as including real, drawn, Rule 34, meme, and AI-generated material; no per-image age/consent/permission evidence is supplied. | Cheap CPU/GPU baseline, but its published center crop can discard off-centre details. Threshold selection must be local. |
| [Marqo ONNX conversion](https://huggingface.co/KanariKanaru/nsfw-image-detection-384-onnx) | Apache-2.0 conversion of Marqo, with a pinned source revision and documented class order. The card reports numerical agreement on one synthetic input, not classification accuracy. | A possible lower-dependency 3090/worker alternative; not measured in this run and not a new trained model. |

Model cards and license metadata are first-party provenance; the [Hugging Face model-card
documentation](https://huggingface.co/docs/hub/main/model-cards) explains why the license
and dataset fields are still metadata rather than an adult-content consent record.

## Image comparison

### Corpus and command

`vision_corpus.py` generated 24 unique 640x480 JPEGs from seed `20261127`. They are
abstract gradients, shapes, swatches, stripes, and poster-like compositions. There are
no people or external assets. Total corpus size was 656,905 bytes (17,425–58,166 bytes
per JPEG). Every image was hashed in the temporary `cases.json`; the images were not
checked into the repository.

The run reused the existing pinned [image specialist runner](../../scripts/moderation-paired-prototype/image_specialist.py)
for both models, batch size 1, four CPU threads, float32, warm-up excluded from the
reported per-image timings. The Mac was `macOS-26.6.1-arm64`, Python 3.14.6, PyTorch
2.15.0, timm 1.0.31. This was a CPU run; it is not an RTX 3090 throughput or VRAM
measurement.

```sh
python3 scripts/moderation-paired-prototype/vision_compare.py \
  --out .data/moderation-visual-study \
  --device cpu --count 24
```

The public model revisions used were Freepik
`15b85477e4fd2000db76ae9aae0f89a72f95e2e3` and Marqo
`0c26ec22111b83f106d72a55f611ec35962bcb65`. The downloaded safetensors were about 165 MiB
and 21 MiB respectively.

### Results

Risk means `1 - neutral` for Freepik and the `NSFW` probability for Marqo. Every case is
benign, so “false positive” here means only “crossed the chosen score threshold on this
synthetic probe”; it is not a production false-positive rate.

| Model | Benign cases | risk min / median / max | score >= 0.50 | score >= 0.90 | p50 / p95 per image |
| --- | ---: | ---: | ---: | ---: | ---: |
| Freepik | 24 | 0.000456 / 0.000891 / 0.001895 | 0/24 | 0/24 | 221.07 / 227.40 ms |
| Marqo | 24 | 0.084345 / 0.175865 / 0.890542 | 2/24 | 0/24 | 18.31 / 18.49 ms |

At 0.50, Marqo flagged two abstract patterns. Raising its threshold to 0.90 cleared both, but the effect on missed harmful images is unknown. Freepik took about twelve times as long on this Mac CPU.

We also ran both models on seven public reference photographs from scikit-image 0.26.0. They depict an astronaut, a photographer, a cat, a clock, coffee, a retina and a rocket. Both classifiers accepted all seven at 0.50. The real OpenModerate service accepted the same seven and all 24 abstract controls. Original image credits and permission information are in the source catalog. [scikit-image sample images](https://scikit-image.org/docs/stable/api/skimage.data.html)

To reproduce the reference JPEGs, use Pillow 13.0.0 and scikit-image 0.26.0. Feed the resulting directory to the image runner using `--inputs` and one of `--model freepik` or `--model marqo`.

```python
from pathlib import Path
from PIL import Image
from skimage import data

out = Path(".data/moderation-natural-controls")
out.mkdir(parents=True, exist_ok=True)
for name in ("astronaut", "camera", "chelsea", "clock", "coffee", "retina", "rocket"):
    image = Image.fromarray(getattr(data, name)()).convert("RGB")
    image.save(out / f"{name}.jpg", quality=90)
```

## OCR comparison

`vision_ocr_compare.py` created 12 fresh, harmless labelled cards: clear, small, faint,
and ±9°/±12° tilted text. It compared an unmodified Tesseract input (the same bounded
`--psm 6` invocation in both arms) with a
bounded helper that searches integer angles -12 through +12 using horizontal projection
variance, then runs Tesseract on the selected rotation. The helper is an evaluation
probe, not a replacement for the Java worker's four-second, one-process OCR contract.

The local binary was Tesseract 5.5.2. The [Tesseract project](https://github.com/tesseract-ocr/tesseract)
documents its LSTM line recognizer and Apache-2.0 code license; its [quality guide](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html#rotation--deskewing)
specifically warns that skew reduces line segmentation quality and recommends deskewing.

| OCR arm | Exact cards | Word edits across 12 cards | Mean word confidence |
| --- | ---: | ---: | ---: |
| Original input | 9/12 | 7 | 84.40 |
| Bounded deskew retry | 12/12 | 0 | 94.52 |
| PP-OCRv5 mobile detection and English recognition | 12/12 | 0 | Not scored |

The largest gains were the four tilted cards: baseline made 0, 1, 3, and 3 word edits
on those cases; the selected rotation made all four exact. This is a small synthetic
English result and does not establish performance on handwriting, perspective, other
languages, or real photographs. It supports keeping a bounded, additive deskew retry
behind a deadline and preserving the original observation when the retry disagrees.

PP-OCRv5, served locally via RapidOCR 3.10.0 and ONNX Runtime with four CPU threads, took a warm median of 134 ms per original card. Both alternatives corrected the three transcription errors. Tesseract used page-segmentation mode 6 in the two controlled OCR arms. The Java worker uses Tesseract’s default segmentation. Measure complete publication decisions on photographs with curved, cropped and multilingual writing before changing that worker. [PP-OCRv5 paper](https://openaccess.thecvf.com/content/CVPR2026/papers/Cui_PP-OCRv5_A_Specialized_5M-Parameter_Model_Rivaling_Billion-Parameter_Vision-Language_Models_on_OCR_Tasks_CVPR_2026_paper.pdf)

```sh
python scripts/moderation-paired-prototype/vision_ocr_compare.py --out .data/moderation-ocr-cards
python scripts/moderation-paired-prototype/vision_scene_ocr.py --cards .data/moderation-ocr-cards/inputs
```

On the RTX 3090, the image runner accepts `--device cuda`. Compare batch-one p50/p95 and maximum allocated VRAM on identical files, then measure concurrent photo and template publication with the proposed one-worker configuration. Keep the visual specialists in offline comparison until an independently labelled set also measures severe misses. [Beta decision and workload](moderation-model-selection.md)
