# Moderation evaluation

The invited beta uses [observation and owner review](../adr/done/0015-private-beta-moderation.md). Valid uploads publish while the worker checks the main JPEG with CPU OpenModerate, GPU SingGuard 8B and CPU OCR. Phrase rules check submitted wording. The older Nemotron text experiment is off.

## What the trials showed

On the independently labeled full-size holdout, SingGuard detected 91 of 91 strict positives and flagged 9 of 144 allowed images. OpenModerate detected 84 and flagged 31. The same models missed signals on small crops. The evaluation does not establish accuracy on new uploads or justify automatic removal.

For the matched RTX 3090 trial, single-image SingGuard latency was 494 ms median and 677 ms p95. Measure end-to-end queue age separately. See [production settings](../runbooks/application-chart.md#invited-workstation-moderation) and [the review desk](../../apps/moderation/README.md).

## Reproduce an earlier study

Use the files together at revision `3d6a930`. The [reports and datasets](https://github.com/lumx/howuliking-/tree/3d6a930a3177f7632196e9161021f1110ad711e8/docs/research), [replay tools](https://github.com/lumx/howuliking-/tree/3d6a930a3177f7632196e9161021f1110ad711e8/scripts/moderation-paired-prototype) and [original settings](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/research/moderation-model-selection.md) describe the same experiments. The auth smoke and review desk keep their active fixtures in the checkout.
