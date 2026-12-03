"""Print: the sheets staff print most, one click each (Mark, 3 Dec 2026: "maybe cec hub can have a
'print' section with commonly printed stuff").

The list lives in config/print_list.json (tracked: names, groups and Drive ids only, no patient data).
Each sheet is printed straight from the practice Drive folder that Google Drive keeps synced on this
PC (G:\\My Drive\\3 Price sheets, order forms, supplier contacts), so nothing is copied and a newer
sheet dropped into Drive (e.g. "PRICE SHEET - ZEISS Single Vision (Feb 2027).pdf") is picked up by
itself. When the Hub cannot read that folder (a different Windows login, Drive not running) every
row still opens the sheet on Google Drive, where staff print it.

No patient data: no staff code needed, like the price sheets.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

LIST_FILE = Path(__file__).resolve().parent.parent / "config" / "print_list.json"
DEFAULT_DIR = Path("G:/My Drive/3 Price sheets, order forms, supplier contacts")
DRIVE_FILE = "https://drive.google.com/file/d/{}/view"
SKIP_DIRS = ("old", "superseded", "archive")
_ID = re.compile(r"^[a-z0-9-]{1,40}$")
_MONTHS = {m: i for i, m in enumerate(
    ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}
_DATED = re.compile(r"\((?:[^)]*\s)?([A-Za-z]{3})[a-z]*\s+(\d{4})\)")


def load_list(path: Path | None = None) -> dict:
    try:
        data = json.loads((path or LIST_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"groups": []}
    return data if isinstance(data, dict) else {"groups": []}


def sheets_dir(cfg: dict) -> Path:
    d = ((cfg or {}).get("print_sheets") or {}).get("dir")
    return Path(d) if d else DEFAULT_DIR


def _skipped(p: Path, root: Path) -> bool:
    try:
        parts = p.relative_to(root).parts[:-1]
    except ValueError:
        return True
    return any(any(w in part.lower() for w in SKIP_DIRS) for part in parts)


def _date_key(p: Path) -> tuple:
    """(year, month) from "(Nov 2026)" in the name, else (0, 0); file time breaks ties."""
    m = _DATED.search(p.name)
    if m and m.group(1).lower() in _MONTHS:
        return (int(m.group(2)), _MONTHS[m.group(1).lower()])
    return (0, 0)


def find_file(root: Path, prefix: str) -> Path | None:
    """The newest PDF in the folder (and its sub-folders, not Old / superseded) whose name starts
    with prefix (case-insensitive). Newest = the month in the name, then the file time."""
    if not prefix or not root.is_dir():
        return None
    want = prefix.lower()
    best = None
    try:
        files = [p for p in root.rglob("*.pdf") if p.name.lower().startswith(want)]
    except OSError:
        return None
    for p in files:
        if _skipped(p, root):
            continue
        try:
            key = (_date_key(p), p.stat().st_mtime)
        except OSError:
            continue
        if best is None or key > best[0]:
            best = (key, p)
    return best[1] if best else None


def _items(data: dict):
    for g in data.get("groups") or []:
        for it in g.get("items") or []:
            if isinstance(it, dict) and _ID.match(str(it.get("id", ""))):
                yield g, it


SIDES = {"double": "Double-sided"}   # one side is the printer default: say nothing


def _row(it: dict, root: Path, folder_ok: bool) -> dict | None:
    """One row: name, optional note, sides, and ONE action.
    action "print": url is the sheet from the synced folder (local) or, when the Hub can't read
    it, the sheet on Google Drive (external). action "open": another page (Hub or Drive)."""
    row = {"id": it["id"], "name": it.get("name", ""), "note": it.get("note", ""),
           "sides": SIDES.get(it.get("sides", ""), ""), "action": "print", "url": "", "external": False}
    drive = DRIVE_FILE.format(it["drive_id"]) if it.get("drive_id") else ""
    if it.get("hub_link"):
        row.update(action="open", url=it["hub_link"])
    elif it.get("open_only"):
        row.update(action="open", url=drive, external=True)
    else:
        f = find_file(root, it.get("match", "")) if folder_ok else None
        if f is not None:
            row["url"] = f"/print/file/{it['id']}"
        else:
            row.update(url=drive, external=True)
    return row if row["url"] else None


def page(cfg: dict, data: dict | None = None) -> dict:
    """What the Print page shows: groups (name, optional note) of rows."""
    data = data if data is not None else load_list()
    root = sheets_dir(cfg)
    folder_ok = root.is_dir()
    groups = []
    for g in data.get("groups") or []:
        rows = [r for it in g.get("items") or []
                if isinstance(it, dict) and _ID.match(str(it.get("id", "")))
                for r in [_row(it, root, folder_ok)] if r]
        if rows:
            groups.append({"name": g.get("name", ""), "note": g.get("note", ""),
                           "sides": SIDES.get(g.get("sides", ""), ""), "rows": rows})
    return {"groups": groups, "folder_ok": folder_ok}


def file_for(cfg: dict, item_id: str, data: dict | None = None) -> Path | None:
    """The PDF to print for one list item, or None. Only ids on the list, only PDFs in the folder."""
    if not _ID.match(item_id or ""):
        return None
    data = data if data is not None else load_list()
    for _, it in _items(data):
        if it["id"] == item_id and not it.get("hub_link") and not it.get("open_only"):
            return find_file(sheets_dir(cfg), it.get("match", ""))
    return None
