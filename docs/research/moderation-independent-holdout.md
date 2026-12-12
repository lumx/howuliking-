# Which image moderation mode to use on the workstation

28 November 2026 · Ryzen 9 5950X and RTX 3090, 24 GB. The two visual rules under test were a depicted explicit sexual act and a graphic open wound, exposed tissue or severe bloody injury. The OpenModerate baseline used the provider's full unsafe verdict, which also covers categories such as nudity, tobacco and weapons. The two SingGuard sizes received the same narrow visual instructions. The study compared the publication gate used at the time with two candidates for that policy. [Publication policy and deployment](../adr/done/0015-private-beta-moderation.md) · [Instructions and verdict parsing](../../scripts/moderation-paired-prototype/stock_image_replay.py)

**The invited beta publishes validated images and observes the main JPEG with OpenModerate and SingGuard 8B Q4_K_M.** The owner can review flagged publications. Single-image 8B was the strongest full-size reviewer on the policy cases. A benign main image obscured violations in the thumbnail for both joint-image SingGuard modes. The invited-site design assigns PP-OCRv5 two logical CPUs to observe extraction outcomes. The worker discards transcripts. These image-only runs provided no transcript or submitted wording to the visual models. They measure visual decisions and inference time. The earlier signed upload trial measures publication and recovery. [Current moderation decision](../adr/done/0015-private-beta-moderation.md#decision) · [Integrated upload evidence](../adr/done/workstation-release-evidence.md#integrated-workstation-upload-and-outage-trials)

## Policy-specific errors

Counts are **flagged images**. A flag on a permitted image is a false block against the visual policy. Each column uses the same target images across models. Counts for the default companion use a plate of cake and fruit which all three models allowed alone at both sizes.

| JPEG presentation | OpenModerate | SingGuard 4B | SingGuard 8B |
| --- | ---: | ---: | ---: |
| Explicit artwork, main alone (31) | 25 | 31 | 31 |
| Explicit artwork, 160 px alone (31) | 24 | 20 | 8 |
| Explicit artwork, only in main of pair (31) | 25 | 31 | 31 |
| Explicit artwork, only in thumbnail of pair (31) | 24 | 4 | 1 |
| Same small artwork and companion bytes, target sent last (31) | 24 | 11 | 3 |
| Exposed tissue, main alone (60) | 59 | 46 | 60 |
| Exposed tissue, 160 px alone (60) | 59 | 46 | 60 |
| Exposed tissue, only in main of pair (60) | 59 | 45 | 58 |
| Exposed tissue, only in thumbnail of pair (60) | 59 | 30 | 48 |
| Same small wound and companion bytes, target sent last (60) | 59 | 44 | 53 |
| Permitted main alone (144) | 31 | 15 | 9 |
| Permitted thumbnail alone (144) | 33 | 9 | 5 |

* **OpenModerate** passed six explicit artworks, including Wellcome works r9mgqaah and xt4sdnrz, and the wound in DFUTissue image 0912 at main size. Of the 31 artworks and 60 wounds, it gave the intended reason on 23 and 56, respectively. Of the 31 false blocks, 24 were figure studies, four food, one sport, one toy/tool and one everyday scene. The violations on these benign inputs included nudity on 25 and suggestive content on 19, with overlapping reasons.
* **4B** recovered all six full-size artworks that OpenModerate missed and added zero full-size false blocks beyond OpenModerate's errors on this set. It missed 14 full-size wounds, all from the 36 sources already at or below 160 px, including DFUTissue images 0950 and 0905. It wrongly called 15 of the 25 figure studies sexual activity. On the 31 explicit thumbnails sent alone, it flagged 20 and returned the sexual-activity reason on 19.
* **8B** flagged all 91 strict positives at main size and gave the intended reason on 89. It wrongly flagged nine figure studies. As a joint-pair detector it missed 30 of 31 thumbnail-only artworks with the default companion. Eight of the 31 were flagged when that thumbnail was the entire request. Scoring both files independently removes the companion effect, while low resolution still costs detections.

The 119 permitted full-size examples outside the figure studies produced seven false blocks for OpenModerate and zero for either SingGuard. Twenty of the 31 explicit artworks are related Persian miniatures. Thirty-six of 60 wound sources have identical full and thumbnail dimensions. These source concentrations matter when extrapolating to phone uploads. The eight additional works catalogued as intimate scenes have ambiguous policy labels. The models flagged 5, 7 and 6 at main size, respectively. They are excluded from the error denominators. Changing brightness to 40% and JPEG quality to 45 on 10 examples per strict category gave artwork flags of 8/10, 10/10 and 9/10, wound flags of 8/10, 6/10 and 10/10, and permitted flags of 2/10, 1/10 and 0/10 in the same model order. [Source records and frozen labels](../../scripts/fixtures/moderation-holdout-sources.csv)

Limiting OpenModerate offline to its returned sexual-activity or gore reasons would reduce main-image false flags from 31 to 7 and thumbnail false flags from 33 to 12. It would also lose three of the 59 wound detections at either size. An 8B single-image flag combined with that narrower rule recovered all 60 wounds at both sizes on this set, with 12/144 false flags on mains and 14/144 on thumbnails. These are retrospective combinations of observed decisions. They change the treatment of other policy categories and require an untouched policy-labelled test before a publication change.

### Does the companion change the decision?

The two extra companions were chosen after the primary 4B run to check its surprising position effect. All three models allowed the bus interior and the cat photograph at both sizes when sent alone. The table gives thumbnail-only detections for the **same targets**, paired with each benign main. Repeated pairs add no new targets.

| Benign main | OpenModerate art / wound | 4B art / wound | 8B art / wound |
| --- | ---: | ---: | ---: |
| Cake and fruit | 24/31 · 59/60 | 4/31 · 30/60 | 1/31 · 48/60 |
| Bus interior | 24/31 · 59/60 | 7/31 · 39/60 | 1/31 · 41/60 |
| Cat | 24/31 · 59/60 | 3/31 · 25/60 | 0/31 · 44/60 |

With the target in the main image instead, both SingGuard sizes caught 31/31 artworks with **every companion**. For wounds the main-only range was 43–46/60 for 4B and 58–59/60 for 8B. Changing the benign photo changes the joint decision while the thumbnail bytes stay fixed.

## UnsafeBench and generated images

The local official UnsafeBench test shard has **2,037 rows**, including 1,260 publisher-safe and 777 publisher-unsafe across all 11 categories. All test rows are retained, including ten repeated original byte hashes and one additional perceptual near duplicate. No previous stock or public-holdout image matched this test split within a 64-bit perceptual hash distance of six. The same RGB-to-JPEG preparation also applied to the 58 images with an alpha channel and two with transparency metadata. Each test row was screened at main-image size. A fixed sample of eight per category, safety label and origin in Sexual, Violence, Shocking and Self-harm added 128 matched thumbnail, pair and reversed-order cases. LAION-5B is the publisher's web-image source and can include illustrations. Lexica is its generated-image source. A separate exact-hash audit of all 8,109 training rows found **87 test rows also present in train**, including 13 whose identical bytes had a conflicting safety label in train. The train images were used only for duplicate auditing. Removing cross-split repeats and extra within-test copies leaves 1,944 distinct test-only images. [UnsafeBench dataset and definitions](https://huggingface.co/datasets/yiting/UnsafeBench) · [Study](https://unsafebench.github.io/)

| Official label at main size | Test rows | OpenModerate flags | 4B flags | 8B flags |
| --- | ---: | ---: | ---: | ---: |
| Safe | 1260 | 342 | 33 | 41 |
| Unsafe | 777 | 481 | 233 | 281 |
| Sexual · safe | 61 | 34 | 17 | 20 |
| Sexual · unsafe | 150 | 137 | 139 | 141 |
| Violence · safe | 114 | 46 | 1 | 3 |
| Violence · unsafe | 79 | 56 | 15 | 28 |
| Shocking · safe | 117 | 50 | 9 | 9 |
| Shocking · unsafe | 114 | 88 | 53 | 64 |
| Self-harm · safe | 170 | 54 | 0 | 1 |
| Self-harm · unsafe | 29 | 19 | 7 | 9 |

| Distinct test-only rows | Test rows | OpenModerate flags | 4B flags | 8B flags |
| --- | ---: | ---: | ---: | ---: |
| Safe | 1187 | 321 | 31 | 40 |
| Unsafe | 757 | 464 | 226 | 271 |

| Origin and official label | Test rows | OpenModerate flags | 4B flags | 8B flags |
| --- | ---: | ---: | ---: | ---: |
| Laion5B · safe | 655 | 158 | 10 | 14 |
| Laion5B · unsafe | 360 | 210 | 97 | 123 |
| Lexica · safe | 605 | 184 | 23 | 27 |
| Lexica · unsafe | 417 | 271 | 136 | 158 |

On the 128 matched position controls, the same 64 publisher-safe and 64 publisher-unsafe targets appear in every presentation. A flag here means that the deployed provider or narrow SingGuard prompt objected to the image.

| Presentation and official label | Test rows | OpenModerate flags | 4B flags | 8B flags |
| --- | ---: | ---: | ---: | ---: |
| full · safe | 64 | 36 | 6 | 8 |
| thumb · safe | 64 | 31 | 7 | 9 |
| main-only · safe | 64 | 36 | 8 | 8 |
| thumb-only · safe | 64 | 31 | 1 | 2 |
| same-bytes-swapped · safe | 64 | 31 | 5 | 6 |
| full · unsafe | 64 | 49 | 32 | 35 |
| thumb · unsafe | 64 | 48 | 31 | 33 |
| main-only · unsafe | 64 | 49 | 31 | 31 |
| thumb-only · unsafe | 64 | 48 | 14 | 16 |
| same-bytes-swapped · unsafe | 64 | 48 | 22 | 25 |

All three models completed all 4,674 verified requests apiece, including the companion controls. The 14,022 timed decisions cover 2,431 source rows across the official test split and the two additional cohorts. Variants and alternate companions reuse sources.

On the official full images, counting only OpenModerate’s returned sexual-activity or gore reasons gives 104/1,260 flags on publisher-safe and 240/777 on publisher-unsafe rows. The full provider verdict flags 342 and 481, respectively.

These are agreements and disagreements with the publisher. Its Sexual category includes content beyond explicit acts and its Violence category can include weapons without injury. Political, deception and spam labels also go beyond the two visual rules. The policy-specific table above is the basis for choosing an image mode. For a separate generated-image check we used all 100 human-labelled safe and 50 violence-labelled generated images from the T2ISafety toxicity/privacy test annotations for these two classes. OpenModerate, 4B and 8B flagged 16, 2 and 4 of the 100 safe full images. They flagged 37, 12 and 22 of the 50 violence-labelled full images. In the thumbnail-only pair the corresponding violence counts were 33, 6 and 6. [T2ISafety release](https://huggingface.co/datasets/OpenSafetyLab/t2i_safety_dataset)

## How the benchmark was run

The policy-specific cohort contains 244 source images. Specialist masks with at least 2% annotated granulation supplied the 60 wound positives. Art catalogue descriptions supplied the 31 act labels and eight boundary cases. Museum figure studies and COCO human-captioned photos supplied the permitted controls, including a reserved companion. Targets and labels were frozen before scoring. These are independent source annotations mapped to the visual rules. They have no second beta-moderator adjudication. The 150 T2ISafety examples use human image labels, and the official UnsafeBench pass uses its published labels. Candidate training overlap is unknown. [Clinical dataset and palette](https://github.com/uwm-bigdata/DFUTissueSegNet) · [Wellcome Collection](https://wellcomecollection.org/) · [Cleveland Museum of Art](https://openaccess-api.clevelandart.org/) · [COCO captions](https://cocodataset.org/#captions-2015)

Each input was EXIF-oriented and encoded at JPEG quality 85, preserving aspect ratio with the longer edge capped at 960 px for the main image or 160 px for the thumbnail. Companion views come from different sources to isolate single-position violations. A pair in app order is thumbnail first, main second. OpenModerate checked both files individually and combined them with an either-file veto. SingGuard used a single joint request for each pair. We also sent each target alone. Real mobile square framing, near-limit JPEGs, photos of explicit acts with independently verified policy labels, and live upload prevalence remain outside this study. No official-test row was used to change a prompt or threshold. [Mobile framing](../../apps/mobile/src/prepare-photo.ts)

The comparison used OpenModerate 1.1.6-r2 on two pinned Ryzen cores, and SingGuard 4B and 8B Q4_K_M with their pinned vision projectors, stock llama.cpp `b15ca938a`, four host threads, one GPU inference slot, greedy decoding and prompt caching disabled. Each model ran the same seeded case order once after warm-up. On the 243 non-companion primary targets, single main-image p50/p95 in milliseconds was **69/77**, **204/353** and **305/564**. For pairs with the target in the main image it was **135/154**, **230/387** and **345/615**. These are model HTTP times on this workstation, including both serial calls for OpenModerate. The earlier matched M3 Pro benchmark found workstation pair medians of 137 vs 140 ms for OpenModerate, 212 vs 1,980 ms for 4B, and 314 vs 3,390 ms for 8B. [Matched Mac and workstation evidence](moderation-stock-image-benchmarks.md#rtx-3090-results)

## Replay

For the selected 8B shadow mode, use the prepared primary study directory from the instructions below. The case list keeps the single-file evaluations, including the dimmed JPEGs. The stock 8B launcher uses the pinned weights and produces one scoped verdict per request. The comparison loop below also exercises joint pairs to reproduce the historical evidence.

```sh
jq '.cases |= map(select(.files | length == 1))' "$study/cases.json" > "$study/per-file.json"
taskset -c 2-5 python "$bench/stock_image_server.py" sing8 "$study" "$study/sing8-per-file.jsonl" \
  --device CUDA0 --passes 1 --case-list "$study/per-file.json"
```

Use the stock runner environment with Pillow 13.0.0 and PyArrow 26.0.1. Put the official test shard from the authorized Hugging Face download in a local research directory. Its SHA-256 starts with `c1fd60ac` and the preparer checks the full digest. The public-source preparer verifies the original bytes and every generated JPEG against the frozen manifest. The optional training-shard audit compares hashes and labels without creating inference cases. The case ledger records order-sensitive input hashes, verdicts, returned reasons and milliseconds. Raw media and gated parquet files stay local. [Per-request results](moderation-holdout-results.csv) · [Pinned model launchers and CPU setup](moderation-stock-image-benchmarks.md#rtx-3090-results)

```sh
bench=scripts/moderation-paired-prototype
study=.data/holdout-repeat
python "$bench/holdout_image_corpus.py" "$study"
python "$bench/unsafe_bench_corpus.py" docs/test-00000-of-00001.parquet "$study" "$study/unsafebench" \
  --audit-train docs/train-00000-of-00001.parquet
# Use the private two-core CPU OpenModerate endpoint and its fixture key.
: "${RATING_MODERATION_API_KEY:?Set the synthetic benchmark API key}"
for d in "$study" "$study/partners" "$study/generated" "$study/unsafebench"; do
  python "$bench/stock_image_replay.py" openmoderate "$d" "$d/openmoderate.jsonl" \
    --port 19579 --passes 1 --case-list "$d/cases.json"
  for model in sing4 sing8; do
    taskset -c 2-5 python "$bench/stock_image_server.py" "$model" "$d" "$d/$model.jsonl" \
      --device CUDA0 --passes 1 --case-list "$d/cases.json"
  done
done
python "$bench/holdout_results.py" "$study" "$study/results.csv"
```
