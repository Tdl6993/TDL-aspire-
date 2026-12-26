#!/usr/bin/env python3
"""CLI: regenerate Brain pages into staging with privacy + change detection.

Does NOT replace Alex's live run until an explicit cutover.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from .privacy import check_shared_page_privacy

EASTERN = ZoneInfo("America/New_York")


def eastern_now() -> datetime:
    return datetime.now(EASTERN)


def as_of_line(dt: datetime | None = None) -> str:
    when = dt or eastern_now()
    # e.g. As of Sat Dec 12, 2026 6:36 PM ET
    return f"As of {when.strftime('%a %b %-d, %Y %-I:%M %p')} ET"


def load_decisions(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise SystemExit("decisions.json must be an object")
    return data


def approved_sops(decisions: dict) -> list[dict]:
    """Explicit approved SOP list — never infer from a filename 'approved'."""
    sops = decisions.get("approved_sops")
    if sops is None:
        # Alternate key some drafts use
        sops = decisions.get("sops_approved")
    if not isinstance(sops, list):
        raise SystemExit(
            "decisions.json must include an explicit 'approved_sops' array "
            "(never rely on a filename named 'approved')"
        )
    out: list[dict] = []
    for item in sops:
        if not isinstance(item, dict):
            raise SystemExit("each approved_sops entry must be an object")
        if "id" not in item or "title" not in item:
            raise SystemExit("each approved_sops entry needs id and title")
        out.append(item)
    return out


def content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def render_sop_page(sop: dict, generated_at: datetime) -> str:
    effective = sop.get("effective") or "unknown"
    owner = sop.get("owner") or "Ops"
    body = sop.get("body") or sop.get("summary") or "_No body provided in decisions.json._"
    lines = [
        f"# {sop['title']}",
        "",
        "**Status:** approved",
        f"**Effective:** {effective}",
        f"**Owner:** {owner}",
        f"**{as_of_line(generated_at)}**",
        "",
        body.strip(),
        "",
    ]
    if sop.get("source_decision"):
        lines.insert(-1, f"_Source decision: {sop['source_decision']}_")
        lines.append("")
    return "\n".join(lines)


def file_fingerprint(path: Path) -> str | None:
    if not path.is_file():
        return None
    return content_hash(path.read_text(encoding="utf-8"))


def collect_md_relpaths(root: Path) -> set[str]:
    if not root.exists():
        return set()
    return {p.relative_to(root).as_posix() for p in root.rglob("*.md")}


def write_changes_md(
    changes_path: Path,
    *,
    added: list[str],
    updated: list[str],
    unchanged: list[str],
    orphans: list[str],
    rejected: list[tuple[str, str]],
    generated_at: datetime,
    staging: bool,
) -> None:
    lines = [
        "# Brain refresh changes",
        "",
        f"**{as_of_line(generated_at)}**",
        f"**Mode:** {'staging' if staging else 'direct'}",
        "",
        "## Added",
        *([f"- `{p}`" for p in added] or ["- (none)"]),
        "",
        "## Updated",
        *([f"- `{p}`" for p in updated] or ["- (none)"]),
        "",
        "## Unchanged",
        *([f"- `{p}`" for p in unchanged] or ["- (none)"]),
        "",
        "## Orphans (in pages dir, not produced this run)",
        *([f"- `{p}`" for p in orphans] or ["- (none)"]),
        "",
        "## Privacy rejected",
        *([f"- `{p}` — {reason}" for p, reason in rejected] or ["- (none)"]),
        "",
    ]
    changes_path.parent.mkdir(parents=True, exist_ok=True)
    changes_path.write_text("\n".join(lines), encoding="utf-8")


def promote_staging(staging_dir: Path, pages_dir: Path) -> None:
    if not staging_dir.exists():
        raise SystemExit(f"staging dir missing: {staging_dir}")
    pages_dir.mkdir(parents=True, exist_ok=True)
    for src in staging_dir.rglob("*"):
        if src.is_dir():
            continue
        if src.name == "changes.md":
            # Keep changes.md at staging root; also copy to pages parent sibling if desired
            continue
        rel = src.relative_to(staging_dir)
        dest = pages_dir / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        # Final privacy gate before promote
        if src.suffix.lower() == ".md":
            result = check_shared_page_privacy(src.read_text(encoding="utf-8"))
            if not result.ok:
                raise SystemExit(
                    f"privacy gate failed on promote for {rel}: {', '.join(result.reasons)}"
                )
        shutil.copy2(src, dest)
    # Copy changes.md next to pages for visibility
    staging_changes = staging_dir / "changes.md"
    if staging_changes.exists():
        shutil.copy2(staging_changes, pages_dir / "changes.md")


def run(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="tdl-brain-refresh",
        description="REFERENCE / TEST-ONLY staging helper. Not the live report generator.",
    )
    parser.add_argument(
        "--reference-run",
        action="store_true",
        help="Required. Confirms this is a local reference/test run, not production.",
    )
    parser.add_argument(
        "--pages-dir",
        type=Path,
        default=Path("data/pages"),
        help="Live / comparison pages directory",
    )
    parser.add_argument(
        "--staging-dir",
        type=Path,
        default=Path("data/staging"),
        help="Write generated pages here first",
    )
    parser.add_argument(
        "--decisions",
        type=Path,
        default=Path("packages/brain-refresh/samples/decisions.json"),
        help="Path to decisions.json (explicit approved_sops list)",
    )
    parser.add_argument(
        "--manifest",
        action="store_true",
        help="Write manifest.json summarizing the run",
    )
    parser.add_argument(
        "--promote",
        action="store_true",
        help="After staging + privacy verify, copy staging → pages-dir",
    )
    parser.add_argument(
        "--direct",
        action="store_true",
        help="Write directly to pages-dir (discouraged; staging is default)",
    )
    args = parser.parse_args(argv)

    if args.promote or args.direct:
        print(
            "refusing --promote/--direct: brain-refresh is reference/test-only; "
            "the live daily generator is the only report writer",
            file=sys.stderr,
        )
        return 2
    if not args.reference_run:
        print(
            "brain-refresh is REFERENCE / TEST-ONLY. Re-run with --reference-run "
            "for a local staging sample. Do not schedule or activate this package.",
            file=sys.stderr,
        )
        return 2

    generated_at = eastern_now()
    decisions = load_decisions(args.decisions)
    sops = approved_sops(decisions)

    out_root = args.pages_dir if args.direct else args.staging_dir
    out_root.mkdir(parents=True, exist_ok=True)

    produced: dict[str, str] = {}
    rejected: list[tuple[str, str]] = []

    for sop in sops:
        rel = f"sops/{sop['id']}.md"
        text = render_sop_page(sop, generated_at)
        gate = check_shared_page_privacy(text)
        if not gate.ok:
            rejected.append((rel, "; ".join(gate.reasons)))
            continue
        dest = out_root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8")
        produced[rel] = content_hash(text)

    # Index stub
    index_rel = "index.md"
    index_text = "\n".join(
        [
            "# TDL Brain index",
            "",
            f"**{as_of_line(generated_at)}**",
            "",
            "Generated from decisions.json approved_sops (explicit list).",
            "",
            "## SOPs",
            *(f"- [`{s['id']}`](sops/{s['id']}.md) — {s['title']}" for s in sops),
            "",
        ]
    )
    gate = check_shared_page_privacy(index_text)
    if gate.ok:
        (out_root / index_rel).write_text(index_text, encoding="utf-8")
        produced[index_rel] = content_hash(index_text)
    else:
        rejected.append((index_rel, "; ".join(gate.reasons)))

    compare_root = args.pages_dir
    existing = collect_md_relpaths(compare_root)
    # Ignore changes.md when detecting orphans of content pages
    existing_content = {p for p in existing if p != "changes.md"}

    added: list[str] = []
    updated: list[str] = []
    unchanged: list[str] = []
    for rel, digest in sorted(produced.items()):
        old = file_fingerprint(compare_root / rel)
        if old is None:
            added.append(rel)
        elif old == digest:
            unchanged.append(rel)
        else:
            updated.append(rel)

    orphans = sorted(existing_content - set(produced.keys()))

    changes_path = out_root / "changes.md"
    write_changes_md(
        changes_path,
        added=added,
        updated=updated,
        unchanged=unchanged,
        orphans=orphans,
        rejected=rejected,
        generated_at=generated_at,
        staging=not args.direct,
    )

    if args.manifest:
        manifest = {
            "as_of": as_of_line(generated_at),
            "as_of_iso": generated_at.isoformat(),
            "decisions": str(args.decisions),
            "out_root": str(out_root),
            "produced": produced,
            "added": added,
            "updated": updated,
            "unchanged": unchanged,
            "orphans": orphans,
            "rejected": [{"path": p, "reason": r} for p, r in rejected],
            "promoted": False,
        }
        (out_root / "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )

    if args.promote:
        if args.direct:
            print("warning: --promote ignored with --direct", file=sys.stderr)
        else:
            promote_staging(args.staging_dir, args.pages_dir)
            if args.manifest:
                manifest_path = args.staging_dir / "manifest.json"
                if manifest_path.exists():
                    m = json.loads(manifest_path.read_text(encoding="utf-8"))
                    m["promoted"] = True
                    m["promoted_as_of"] = as_of_line(eastern_now())
                    manifest_path.write_text(json.dumps(m, indent=2) + "\n", encoding="utf-8")
            print(f"promoted staging → {args.pages_dir}")

    print(
        f"{as_of_line(generated_at)} · wrote {len(produced)} pages to {out_root} "
        f"(+{len(added)} ~{len(updated)} ={len(unchanged)} orphans={len(orphans)} "
        f"rejected={len(rejected)})"
    )
    return 1 if rejected else 0


def main() -> None:
    raise SystemExit(run())


if __name__ == "__main__":
    main()
