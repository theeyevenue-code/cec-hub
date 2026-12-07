"""Frame has no tag - the Hub page (#/notag).

Order: Mark, 7 Dec 2026, after reading the design (agent repo docs/designs/frame-no-tag-workflow-2026-12-07.md):
"Sure build A". Staff type two or three words off the temple arm, pick the frame from a live list of Optomate
records and press "Add to print list". Nothing on this page writes to Optomate.

What it keeps: ONE file, data\\frame-no-tag\\reports.json (git-ignored): what staff picked or typed, the
quantity and staff first names. No patient data exists here. The agent's frame-invoices job reads it
(python -m inventory.frames.notag, test mode until Mark's "turn on live writes for no-tag labels") and writes
its decisions to its own local-reports\\frame-invoices\\notag-record.json, which this page reads for each
row's state (Waiting / Label ready / Needs Mark / Already done / Which one is it?).

The frame list is the count page's cached catalogue (hub/stocktake.py, the agent's read-only command): one
path, not two. Look-alike records show as ONE row only when they are surely the same frame (Fable review
7 Dec 2026, the same rule as the agent's inventory/frames/notag.py look_key): current, same supplier, brand,
model, colour code, colour words, size and price, a real model and colour code (not blank, not NA /
OPTICAL), and at most one supplier item code. Anything less alike is its own row, so the label goes on the
record staff picked. Discontinued records show greyed.

The count page's "No label? Add it here" entries (from 7 Dec 2026) show in the print list too, so staff can
answer or Remove them; Remove / None of these on one of those writes a small 'ref' row here, never the count.
"""

import json
import os
import re
import secrets
import threading
from datetime import datetime, timedelta
from pathlib import Path

from hub import stocktake

BASE_DIR = Path(__file__).resolve().parent.parent
RECORD_REL = Path("local-reports") / "frame-invoices" / "notag-record.json"
MAX_REPORTS = 5000
KEEP_DAYS = 30          # the page shows today + anything still open; the file keeps 30 days
_lock = threading.Lock()
ID_RE = re.compile(r"^n\d{8}-[0-9a-f]{6}$")
COUNT_RE = re.compile(r"^count:\d{8}-\d{4}-[0-9a-f]{4}:u\d+-[0-9a-f]{2,8}$")
SINCE = "2026-12-07"            # count entries from this day on (the agent's notag.SINCE)
RUN_LIMIT = 20                  # the agent caps a report at one run's labels
PLACEHOLDER = {"", "NA", "NONE", "NIL", "TBA", "TBC", "X", "XX", "XXX", "0", "00", "000", "COL", "COLOR",
               "COLOUR", "UNKNOWN", "MISC", "OPTICAL", "SUNGLASS", "SUNGLASSES", "FRAME", "FRAMES", "SUN", "OPT"}
NO_NAME = "Pick your name at the top first."


class Unreadable(Exception):
    """The reports file is there but won't read: refuse the write rather than start a new empty file."""


def valid_id(rid) -> bool:
    return bool(ID_RE.match(str(rid or "")) or COUNT_RE.match(str(rid or "")))


def data_dir() -> Path:
    return Path(os.getenv("CEC_HUB_NOTAG_DIR", str(BASE_DIR / "data" / "frame-no-tag")))


def reports_path() -> Path:
    return data_dir() / "reports.json"


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _read() -> dict:
    """Missing = empty. There but unreadable (locked, half-written) -> Unreadable: the next write must not
    replace it with an empty list (Fable review 7 Dec 2026)."""
    try:
        d = json.loads(reports_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"version": 1, "reports": []}
    except (OSError, ValueError) as exc:
        raise Unreadable(str(exc)) from exc
    if isinstance(d, dict) and isinstance(d.get("reports"), list):
        return d
    raise Unreadable("not a reports file")


def _write(d: dict) -> None:
    p = reports_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    d["updated"] = _now()
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, indent=1), encoding="utf-8")
    try:
        os.replace(tmp, p)
    except PermissionError:         # the agent's job was reading it for a moment: once more
        import time
        time.sleep(0.5)
        os.replace(tmp, p)


BUSY = {"error": "The print list is busy or damaged - try again in a minute. If it keeps saying this, tell Mark."}


def _who(by):
    """Staff first name from the Hub's name picker, or None (never 'someone')."""
    name = stocktake.clean_text(by, 30)
    return name or None


def _new_id() -> str:
    return f"n{datetime.now():%Y%m%d}-{secrets.token_hex(3)}"


def _qty(v):
    try:
        q = int(v or 1)
    except (TypeError, ValueError):
        return None
    return q if 1 <= q <= 20 else None


# --- the frame list (look-alikes as one row) ------------------------------------------------

def _k(s) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(s or "").upper())


def _real(v) -> str:
    k = _k(v)
    return "" if k in PLACEHOLDER else k


def _current(f: dict) -> bool:
    return f.get("st") in ("C", "")


def group_key(f: dict) -> str:
    """Records with the same key are one frame. Kept in step with the agent's look_key (inventory/frames/
    notag.py): kind, supplier, brand, model, colour code, colour words, size, price, and only for a current
    record with a real model and colour code. Anything else: its own row (key = its barcode)."""
    m, cc = _real(f.get("m")), _real(f.get("cc"))
    if not (m and cc and _current(f)):
        return "b:" + str(f.get("b"))
    try:
        price = f"{float(f.get('p') or 0):.2f}"
    except (TypeError, ValueError):
        price = "0.00"
    return "|".join((f.get("k") or "f", f.get("s") or "", _k(f.get("br")), m, cc, _k(f.get("cd")), _k(f.get("z")),
                     price))


def groups(cat: dict) -> dict:
    """key -> records. A group holding two or more supplier item codes is split back into single rows (two
    codes = two frames)."""
    raw = {}
    for f in (cat.get("frames") or {}).values():
        raw.setdefault(group_key(f), []).append(f)
    out = {}
    for key, fs in raw.items():
        if len(fs) > 1 and sum(1 for f in fs if f.get("sc")) > 1:
            for f in fs:
                out["b:" + str(f.get("b"))] = [f]
        else:
            out[key] = fs
    return out


def frame_rows(cat: dict) -> dict:
    """The catalogue as page rows: {rows: [{key, b, bs, br, s, m, cc, cd, z, p, k, d, w, old}], ...}. Every
    record: discontinued ones come greyed (old), so a frame from an old range is still findable. Prices
    copied from the record."""
    rows = []
    for key, fs in groups(cat).items():
        fs.sort(key=lambda f: str(f.get("b")))
        f = fs[0]
        rows.append({"key": key, "b": f.get("b"), "bs": [x.get("b") for x in fs], "br": f.get("br") or "",
                     "s": f.get("s") or "", "m": f.get("m") or "", "cc": f.get("cc") or "", "cd": f.get("cd") or "",
                     "z": f.get("z") or "", "p": f.get("p"), "k": f.get("k") or "f",
                     "d": f.get("d") or "", "w": sum(int(x.get("w") or 0) for x in fs), "old": not _current(f)})
    rows.sort(key=lambda r: (r["old"], r["br"] or r["s"], r["m"], r["cc"], r["z"]))
    return {"rows": rows, "loaded": cat.get("loaded"), "error": cat.get("error"),
            "suppliers": cat.get("suppliers") or {}}


# --- the agent's record (read only) ----------------------------------------------------------

def agent_record(cfg: dict) -> dict:
    d = ((cfg or {}).get("optomate_agent") or {}).get("agent_dir")
    p = Path(os.getenv("CEC_HUB_NOTAG_RECORD") or (Path(d) / RECORD_REL if d else ""))
    if not str(p) or not p.is_file():
        return {}
    try:
        r = json.loads(p.read_text(encoding="utf-8"))
        return r if isinstance(r, dict) else {}
    except (OSError, ValueError):
        return {}


STAFF_NOTE = {
    "would_queue": "Test mode: the label is not queued yet.",
    "over_limit": "Many labels today - it goes on the next run.",
    "error": "Couldn't queue it - trying again.",
    "queued": "Print it: Touch > Barcode Queue.",
    "printed": "Label printed.",
    "needs_mark": "Mark sets the price. Nothing to do.",
    "held_new": "New frame: not in Optomate yet - waits for Mark's go to create records. Nothing to do.",
    "check": "Two records could be it. Pick the one on the arm.",
    "answered": "Picked below.",
    "gone": "Not in Optomate any more - add it with \"It's not in the list\".",
    "expired": "Test mode only. Add it again if it still has no tag.",
}
LOCKED = ("queued", "printed")      # in the Barcode Queue: Remove is refused (delete it there)
OPEN_STATES = ("new", "would_queue", "over_limit", "error", "check", "needs_mark", "held_new", "queued", "gone")


def count_entries() -> list:
    """The count page's No-label entries from SINCE, from every count session (read-only here)."""
    out = []
    d = stocktake.data_dir()
    if not d.is_dir():
        return out
    for p in sorted(d.glob("*.json")):
        try:
            s = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(s, dict) or not s.get("id"):
            continue
        for u in s.get("unlabelled") or []:
            if not isinstance(u, dict) or not u.get("id") or str(u.get("t") or "")[:10] < SINCE:
                continue
            try:
                q = max(1, min(RUN_LIMIT, int(u.get("qty") or 1)))
            except (TypeError, ValueError):
                q = 1
            out.append({"id": f"count:{s['id']}:{u['id']}", "t": u.get("t"), "by": u.get("by"), "kind": "typed",
                        "qty": q, "from_count": True,
                        "what": " ".join(str(x) for x in (u.get("supplier"), u.get("model"), u.get("colour"),
                                                          u.get("size")) if x)})
    return out


def _all_reports(d: dict) -> list:
    """Page reports + count entries, with the page's 'ref' rows (Remove / None of these) laid over them."""
    refs = {r["id"]: r for r in d["reports"] if r.get("kind") == "ref"}
    out = [r for r in d["reports"] if r.get("kind") != "ref"]
    for c in count_entries():
        c.update({k: v for k, v in (refs.get(c["id"]) or {}).items() if k in ("removed", "none_of")})
        out.append(c)
    return out


def list_view(cfg: dict) -> dict:
    """Today's reports and anything older still open, newest first, each with the agent's state."""
    agent = agent_record(cfg)
    rec = agent.get("reports") or {}
    today = f"{datetime.now():%Y-%m-%d}"
    out = []
    try:
        d = _read()
    except Unreadable:
        return {"reports": [], "mode": agent.get("mode") or "test", "updated": agent.get("updated"),
                "error": BUSY["error"]}
    for r in _all_reports(d):
        if r.get("removed"):
            continue
        a = rec.get(r["id"]) or {}
        state = a.get("state") or "new"
        label = a.get("label") or "Waiting"
        if not (str(r.get("t", ""))[:10] == today or state in OPEN_STATES):
            continue
        rv = a.get("record") or {}
        cands = [{"b": c.get("barcode"), "d": " ".join(x for x in (c.get("brand"), c.get("desc"), c.get("size")) if x),
                  "p": c.get("price")} for c in (a.get("candidates") or [])]
        why = a.get("why") or ""
        note = STAFF_NOTE.get(state, "")
        if state == "already":
            note = why[:1].upper() + why[1:] + "." if why else "Done already."
        out.append({"id": r["id"], "t": r.get("t"), "by": r.get("by"), "qty": r.get("qty", 1), "kind": r.get("kind"),
                    "what": r.get("what") or "", "barcode": rv.get("barcode") or r.get("barcode") or "",
                    "state": state, "label": label, "note": note,
                    "matched": bool(a.get("matched")), "candidates": cands if state == "check" else [],
                    "from_count": bool(r.get("from_count")), "can_remove": state not in LOCKED})
    out.sort(key=lambda x: x.get("t") or "", reverse=True)
    return {"reports": out, "mode": agent.get("mode") or "test", "updated": agent.get("updated")}


def open_barcodes(cfg: dict) -> set:
    """Barcodes with a report today that is not closed, so the page can say "On the print list"."""
    return {r["barcode"] for r in list_view(cfg)["reports"]
            if r.get("barcode") and r["state"] not in ("already", "printed", "answered", "removed")}


# --- writes (this page's own file only) ------------------------------------------------------

def _what(cat_row: dict) -> str:
    return " ".join(x for x in (cat_row.get("br") or cat_row.get("s"), cat_row.get("m") or cat_row.get("d"),
                                cat_row.get("cc"), cat_row.get("z")) if x)


def _prune(d: dict) -> None:
    cut = (datetime.now() - timedelta(days=KEEP_DAYS)).isoformat()
    # a 'ref' row (Remove / None of these on a count entry) stays while counts are kept: dropping it would reopen it
    d["reports"] = [r for r in d["reports"] if r.get("kind") == "ref" or str(r.get("t", "")) >= cut][-MAX_REPORTS:]


def _group_of(f: dict, cat: dict) -> list:
    for fs in groups(cat).values():
        if any(x is f for x in fs):
            return sorted(str(x.get("b")) for x in fs)
    return [str(f.get("b"))]


def add_pick(barcode, qty, by, cat: dict, answers: str = "") -> dict:
    who = _who(by)
    if not who:
        return {"error": NO_NAME}
    b = stocktake.norm_barcode(barcode)
    f = stocktake.lookup(cat, b) if cat.get("frames") else None
    if not b or f is None:
        return {"error": "That frame isn't in the list any more. Press Refresh and try again."}
    if answers and not valid_id(answers):
        return {"error": "That row isn't there any more."}
    with _lock:
        try:
            d = _read()
        except Unreadable:
            return dict(BUSY)
        if answers:                 # "This one": the quantity of the row it answers, never 1 (S3)
            orig = next((r for r in _all_reports(d) if r.get("id") == answers), None)
            if orig is None or orig.get("removed"):
                return {"error": "That row isn't there any more."}
            q = _qty(orig.get("qty")) or RUN_LIMIT
        else:
            q = _qty(qty)
            if q is None:
                return {"error": "How many: 1 to 20."}
        row = {"id": _new_id(), "t": _now(), "by": who, "kind": "pick", "barcode": f.get("b"),
               "group": _group_of(f, cat), "qty": q, "what": _what(f)}
        if answers:
            row["answers"] = answers
        _prune(d)
        d["reports"].append(row)
        _write(d)
    return {"ok": True, "report": row}


def add_typed(data: dict, by) -> dict:
    who = _who(by)
    if not who:
        return {"error": NO_NAME}
    d0 = data or {}
    e = {k: stocktake.clean_text(d0.get(k), 40) for k in ("brand", "model", "colour", "size")}
    missing = [w for k, w in (("brand", "brand"), ("model", "model"), ("colour", "colour"), ("size", "size"))
               if not e[k]]
    if missing:
        return {"error": "Type all four as printed on the arm. Missing: " + ", ".join(missing) + "."}
    q = _qty(d0.get("qty"))
    if q is None:
        return {"error": "How many: 1 to 20."}
    row = {"id": _new_id(), "t": _now(), "by": who, "kind": "typed", **e, "qty": q,
           "what": " ".join(x for x in e.values() if x)}
    with _lock:
        try:
            d = _read()
        except Unreadable:
            return dict(BUSY)
        _prune(d)
        d["reports"].append(row)
        _write(d)
    return {"ok": True, "report": row}


def _update(rid: str, by, **changes) -> dict:
    who = _who(by)
    if not who:
        return {"error": NO_NAME}
    if not valid_id(rid):
        return {"error": "That row isn't there any more."}
    with _lock:
        try:
            d = _read()
        except Unreadable:
            return dict(BUSY)
        if COUNT_RE.match(rid):     # a count-page entry: a 'ref' row here, the count itself is untouched
            if not any(c["id"] == rid for c in count_entries()):
                return {"error": "That row isn't there any more."}
            r = next((x for x in d["reports"] if x.get("id") == rid and x.get("kind") == "ref"), None)
            if r is None:
                r = {"id": rid, "kind": "ref", "t": _now()}
                d["reports"].append(r)
        else:
            r = next((x for x in d["reports"] if x.get("id") == rid), None)
        if r is None or r.get("removed"):
            return {"error": "That row isn't there any more."}
        r.update(changes, changed_at=_now(), changed_by=who)
        _write(d)
    return {"ok": True}


def remove(rid, by, cfg: dict | None = None) -> dict:
    """Refused once the label is in the Barcode Queue (S5): removing the row would not remove the label."""
    state = ((agent_record(cfg).get("reports") or {}).get(str(rid or "")) or {}).get("state")
    if state in LOCKED:
        return {"error": "Already in the Barcode Queue. Delete it there."}
    return _update(rid, by, removed=True)


def none_of(rid, by) -> dict:
    return _update(rid, by, none_of=True)
