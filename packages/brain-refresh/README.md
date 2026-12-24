# tdl-brain-refresh — REFERENCE / TEST-ONLY

This package is **not** the live Brain generator.

A daily generator already runs elsewhere and is the only writer of the Markdown reports. Do **not** schedule, activate, promote, or point production consumers at this package. It remains in the repo as a reference and for local tests of staging/privacy ideas from the December 12 pause.

## What it still contains

- A staging-first CLI that can render sample SOP pages from `samples/decisions.json`
- A privacy gate that rejects credential-looking text
- Sample decisions that are fictional fixtures

## What it must not do

- Replace the live daily generator
- Write the private index
- Run on a timer
- Promote into a shared store

## Local reference run

```bash
python -m tdl_brain_refresh.refresh --reference-run \
  --pages-dir data/pages \
  --staging-dir data/staging \
  --decisions packages/brain-refresh/samples/decisions.json
```

`--promote` and `--direct` are refused. This package does not publish index releases.
