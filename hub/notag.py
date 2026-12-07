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
path, not two. Look-alike records (same supplier, model, colour code and size) show as ONE row; the agent
chooses which record gets the label. The count page's "No label? Add it here" entries go down the same
path on the agent side.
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


def data_dir() -> Path:
    return Path(os.getenv("CEC_HUB_NOTAG_DIR", str(BASE_DIR / "data" / "frame-no-tag")))


def reports_path() -> Path:
    return data_dir() / "reports.json"


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _read() -> dict:
    try:
        d = json.loads(reports_path().read_text(encoding="utf-8"))
        if isinstance(d, dict) and isinstance(d.get("reports"), list):
            return d
    except (OSError, ValueError):
        pass
    return {"version": 1, "reports": []}


def _write(d: dict) -> None:
    p = reports_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    d["updated"] = _now()
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, indent=1), encoding="utf-8")
    os.replace(tmp, p)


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


def group_key(f: dict) -> str:
    """Same supplier + model + colour code + size = one row. No model = its own row."""
    if not _k(f.get("m")):
        return "b:" + str(f.get("b"))
    return "|".join((f.get("k") or "f", f.get("s") or "", _k(f.get("m")), _k(f.get("c")), _k(f.get("z"))))


def frame_rows(cat: dict) -> dict:
    """The catalogue as page rows: {rows: [{key, b, bs, br, s, m, c, cd, z, p, pmax, k, d, w, st}], ...}.
    Only current records (and any record with stock) - a discontinued record with nothing on the shelf is
    not a frame anyone holds. Prices copied from the record."""
    groups = {}
    for f in (cat.get("frames") or {}).values():
        if f.get("st") not in ("C", "") and not (f.get("q") or 0) > 0:
            continue
        g = groups.setdefault(group_key(f), [])
        g.append(f)
    rows = []
    for key, fs in groups.items():
        fs.sort(key=lambda f: str(f.get("b")))
        f = fs[0]
        prices = [float(x.get("p") or 0) for x in fs]
        rows.append({"key": key, "b": f.get("b"), "bs": [x.get("b") for x in fs], "br": f.get("br") or "",
                     "s": f.get("s") or "", "m": f.get("m") or "", "c": f.get("c") or "", "cd": f.get("cd") or "",
                     "z": f.get("z") or "", "p": min(prices), "pmax": max(prices), "k": f.get("k") or "f",
                     "d": f.get("d") or "", "w": sum(int(x.get("w") or 0) for x in fs)})
    rows.sort(key=lambda r: (r["br"] or r["s"], r["m"], r["c"], r["z"]))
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
    "held_new": "Not in Optomate yet. Mark adds it. Nothing to do.",
    "check": "Two records could be it. Pick the one on the arm.",
    "answered": "Picked below.",
}


def list_view(cfg: dict) -> dict:
    """Today's reports and anything older still open, newest first, each with the agent's state."""
    agent = agent_record(cfg)
    rec = agent.get("reports") or {}
    today = f"{datetime.now():%Y-%m-%d}"
    out = []
    for r in _read()["reports"]:
        if r.get("removed"):
            continue
        a = rec.get(r["id"]) or {}
        state = a.get("state") or "new"
        label = a.get("label") or "Waiting"
        if not (str(r.get("t", ""))[:10] == today or state in ("new", "would_queue", "over_limit", "error",
                                                                 "check", "needs_mark", "held_new", "queued")):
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
                    "matched": bool(a.get("matched")), "candidates": cands if state == "check" else []})
    out.sort(key=lambda x: x.get("t") or "", reverse=True)
    return {"reports": out, "mode": agent.get("mode") or "test", "updated": agent.get("updated")}


def open_barcodes(cfg: dict) -> set:
    """Barcodes with a report today that is not closed, so the page can say "On the print list"."""
    return {r["barcode"] for r in list_view(cfg)["reports"]
            if r.get("barcode") and r["state"] not in ("already", "printed", "answered", "removed")}


# --- writes (this page's own file only) ------------------------------------------------------

def _what(cat_row: dict) -> str:
    return " ".join(x for x in (cat_row.get("br") or cat_row.get("s"), cat_row.get("m") or cat_row.get("d"),
                                cat_row.get("c"), cat_row.get("z")) if x)


def _prune(d: dict) -> None:
    cut = (datetime.now() - timedelta(days=KEEP_DAYS)).isoformat()
    d["reports"] = [r for r in d["reports"] if str(r.get("t", "")) >= cut][-MAX_REPORTS:]


def add_pick(barcode, qty, by, cat: dict, answers: str = "") -> dict:
    b = stocktake.norm_barcode(barcode)
    f = stocktake.lookup(cat, b) if cat.get("frames") else None
    if not b or f is None:
        return {"error": "That frame isn't in the list any more. Press Refresh and try again."}
    q = _qty(qty)
    if q is None:
        return {"error": "How many: 1 to 20."}
    row = {"id": _new_id(), "t": _now(), "by": stocktake._who(by), "kind": "pick", "barcode": f.get("b"),
           "group": sorted(str(v.get("b")) for v in cat["frames"].values() if group_key(v) == group_key(f)),
           "qty": q, "what": _what(f)}
    if answers:
        if not ID_RE.match(answers):
            return {"error": "That row isn't there any more."}
        row["answers"] = answers
    with _lock:
        d = _read()
        _prune(d)
        d["reports"].append(row)
        _write(d)
    return {"ok": True, "report": row}


def add_typed(data: dict, by) -> dict:
    d0 = data or {}
    e = {k: stocktake.clean_text(d0.get(k), 40) for k in ("brand", "model", "colour", "size")}
    if not e["model"]:
        return {"error": "Type the model as it is printed on the arm."}
    if not e["brand"]:
        return {"error": "Type the brand."}
    q = _qty(d0.get("qty"))
    if q is None:
        return {"error": "How many: 1 to 20."}
    row = {"id": _new_id(), "t": _now(), "by": stocktake._who(by), "kind": "typed", **e, "qty": q,
           "what": " ".join(x for x in e.values() if x)}
    with _lock:
        d = _read()
        _prune(d)
        d["reports"].append(row)
        _write(d)
    return {"ok": True, "report": row}


def _update(rid: str, by, **changes) -> dict:
    if not ID_RE.match(str(rid or "")):
        return {"error": "That row isn't there any more."}
    with _lock:
        d = _read()
        r = next((x for x in d["reports"] if x.get("id") == rid), None)
        if r is None or r.get("removed"):
            return {"error": "That row isn't there any more."}
        r.update(changes, changed_at=_now(), changed_by=stocktake._who(by))
        _write(d)
    return {"ok": True}


def remove(rid, by) -> dict:
    return _update(rid, by, removed=True)


def none_of(rid, by) -> dict:
    return _update(rid, by, none_of=True)
