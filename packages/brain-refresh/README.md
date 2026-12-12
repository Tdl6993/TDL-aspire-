# tdl-brain-refresh

Generator improvements for **TDL Brain** pages that **Alex can adopt**.

This package is a **staging-first** refresh CLI. It does **not** replace Alex’s live production run until an explicit cutover decision.

## What it does

- Reads an explicit `approved_sops` list from `decisions.json` (never treats a filename `approved` as authority)
- Renders markdown SOP pages with **Eastern** “As of …” timestamps
- Runs a **privacy gate** before writing shared pages (rejects net profit / credentials)
- Writes to **staging** first, records **added / updated / unchanged / orphans** in `changes.md`
- Optional `--promote` copies staging → live pages only after a second privacy verify
- Optional `--manifest` writes `manifest.json`

## CLI

```bash
# from monorepo root
python -m tdl_brain_refresh.refresh \
  --pages-dir data/pages \
  --staging-dir data/staging \
  --decisions packages/brain-refresh/samples/decisions.json \
  --manifest

# after reviewing staging + changes.md
python -m tdl_brain_refresh.refresh \
  --pages-dir data/pages \
  --staging-dir data/staging \
  --decisions packages/brain-refresh/samples/decisions.json \
  --promote
```

Install editable (optional):

```bash
pip install -e packages/brain-refresh
tdl-brain-refresh --help
```

## Sample decisions

See `samples/decisions.json`:

| SOP id | Effective |
| --- | --- |
| `rain` | 2027-01-04 |
| `vehicle-w9-coi` | unknown (decision logged Dec 10) |

## Cutover note

Until cutover, Alex continues the live refresh path. Use this package to:

1. Generate staging output side-by-side
2. Diff via `changes.md` / orphans
3. Confirm privacy rejects are correct
4. Only then flip `--promote` / wire into the live job

Do not point production consumers at staging alone.
