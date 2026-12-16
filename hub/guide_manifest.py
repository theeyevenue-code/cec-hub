"""Update one guide in config/guides.manifest.json in one line.

    python -m hub.guide_manifest update <guide-id> <new.pdf> --version "rev 8, Nov 2026" --approval "Mark approved rev 8 FINAL <date> (...)"

Copies the PDF into send_guide.guides_dir (from config\\integrations.json, else
the default), works out its SHA-256, and rewrites that one entry's path,
version, sha256 and approval_ref. Nothing else changes. Then commit the
manifest. An --approval reference is required: an unapproved file never goes in.

    python -m hub.guide_manifest add <new-id> <new.pdf> --title "..." --family "Dry eye" --stage GENERAL
        --classification care --version "Dec 2026" --approval "Mark approved <date> (...)" [--language zh]

Adds a guide that is not in the manifest yet, with the same checks. An id that is already there
is refused (use update), and so is a file name another guide already uses.

    python -m hub.guide_manifest list      (what is in the manifest, and whether each file still matches)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

from hub import integrations, sendguide


def _cfg() -> dict:
    base = Path(__file__).resolve().parent.parent / "config"
    path = Path(os.getenv("CEC_HUB_INTEGRATIONS") or base / "integrations.json")
    return integrations.load_integrations(path) if path.is_file() else {}


def _put_pdf(cfg: dict, pdf: Path, approval: str) -> str:
    """Check the PDF, copy it into guides_dir, return its SHA-256."""
    if not approval.strip():
        raise SystemExit("--approval is required")
    if not sendguide.SAFE_FILE_RE.match(pdf.name):
        raise SystemExit("File name must be plain letters/numbers and end .pdf")
    raw = pdf.read_bytes()
    if not raw.startswith(b"%PDF-"):
        raise SystemExit("That isn't a PDF")
    dest_dir = sendguide.guides_dir(cfg)
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / pdf.name
    if pdf.resolve() != dest.resolve():
        shutil.copyfile(pdf, dest)
    return hashlib.sha256(raw).hexdigest()


def _load(cfg: dict) -> tuple[Path, dict]:
    mpath = sendguide.manifest_path(cfg)
    return mpath, json.loads(mpath.read_text(encoding="utf-8"))


def _save(mpath: Path, data: dict) -> None:
    mpath.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def update(cfg: dict, gid: str, pdf: Path, version: str, approval: str) -> dict:
    mpath, data = _load(cfg)
    entry = next((g for g in data.get("guides", []) if g.get("id") == gid), None)
    if entry is None:
        raise SystemExit(f"No guide with id {gid!r} in {mpath}")
    sha = _put_pdf(cfg, pdf, approval)
    entry.update(path=pdf.name, version=version, sha256=sha, approval_ref=approval)
    _save(mpath, data)
    return entry


STAGES = ("GENERAL", "DECIDING", "COLLECTING", "ONGOING", "INSTRUCTIONS")


def add(cfg: dict, gid: str, pdf: Path, *, title: str, family: str, stage: str, classification: str,
        version: str, approval: str, language: str = "en") -> dict:
    mpath, data = _load(cfg)
    guides = data.setdefault("guides", [])
    if any(g.get("id") == gid for g in guides):
        raise SystemExit(f"{gid!r} is already in {mpath}: use update")
    if any(str(g.get("path", "")).lower() == pdf.name.lower() for g in guides):
        raise SystemExit(f"Another guide already uses the file name {pdf.name}")
    if not (sendguide.GUIDE_ID_RE.match(gid) and sendguide.TITLE_RE.match(title)
            and sendguide.FAMILY_RE.match(family) and sendguide.LANG_RE.match(language)
            and stage in STAGES and classification in sendguide.PRINT_CLASSES):
        raise SystemExit("Bad id, title, family, stage, language or classification")
    sha = _put_pdf(cfg, pdf, approval)
    entry = {"id": gid, "title": title, "family": family, "version": version, "stage": stage,
             "language": language, "path": pdf.name, "sha256": sha, "approval_ref": approval,
             "classification": classification, "active": True}
    guides.append(entry)
    _save(mpath, data)
    return entry


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="python -m hub.guide_manifest")
    sub = p.add_subparsers(dest="cmd", required=True)
    u = sub.add_parser("update")
    u.add_argument("guide_id")
    u.add_argument("pdf", type=Path)
    u.add_argument("--version", required=True)
    u.add_argument("--approval", required=True)
    n = sub.add_parser("add")
    n.add_argument("guide_id")
    n.add_argument("pdf", type=Path)
    for opt in ("title", "family", "stage", "classification", "version", "approval"):
        n.add_argument(f"--{opt}", required=True)
    n.add_argument("--language", default="en")
    sub.add_parser("list")
    a = p.parse_args(argv)
    cfg = _cfg()
    if a.cmd == "update":
        e = update(cfg, a.guide_id, a.pdf, a.version, a.approval)
        print(f"{e['id']}: {e['path']} {e['version']} sha256 {e['sha256']}")
    elif a.cmd == "add":
        e = add(cfg, a.guide_id, a.pdf, title=a.title, family=a.family, stage=a.stage,
                classification=a.classification, version=a.version, approval=a.approval,
                language=a.language)
        print(f"added {e['id']}: {e['path']} {e['version']} sha256 {e['sha256']}")
    else:
        for g in sendguide.guides_for_page(cfg):
            print(f"{g['id']:24} {g['language']:4} {g['version']:18} {'OK' if g['ok'] else g['problem']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
