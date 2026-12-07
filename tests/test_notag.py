"""Frame has no tag page (Mark 7 Dec 2026, "Sure build A"): look-alikes as one row, "Label already
waiting", add / typed / remove / answer / none, the agent's states read back, no-store. No agent, no
Optomate: the catalogue and the agent's record are fakes. Every frame and barcode is invented."""
import importlib
import json

import pytest

from hub import lists
from hub import notag as nt
from hub import stocktake as st

CAT = {"ok": True, "loaded": "2026-12-07T09:00:00", "suppliers": {"GIE": "Green Infinity"},
       "frames": [
           {"b": "ZZ0002", "d": "VYCOZ JOTA SBLK", "s": "GIE", "p": 299.0, "q": 1, "st": "C", "k": "f",
            "br": "VYCOZ", "m": "JOTA", "cc": "SBLK", "cd": "", "z": "52-21"},
           {"b": "ZZ0003", "d": "VYCOZ JOTA SBLK", "s": "GIE", "p": 299.0, "q": 0, "st": "C", "k": "f",
            "br": "VYCOZ", "m": "JOTA", "cc": "SBLK", "cd": "", "z": "52-21"},
           {"b": "ZZ0001", "d": "VYCOZ PASS LGRY", "s": "GIE", "p": 279.0, "q": 0, "st": "C", "k": "f",
            "br": "VYCOZ", "m": "PASS", "cc": "LGRY", "cd": "LIGHT GREY", "z": "52-18", "w": 1},
           {"b": "ZZ0009", "d": "OLD", "s": "GIE", "p": 99.0, "q": 0, "st": "O", "k": "f",
            "br": "VYCOZ", "m": "OLD", "cc": "X", "cd": "", "z": "50"}]}


@pytest.fixture
def nt_client(tmp_path, monkeypatch):
    monkeypatch.setenv("CEC_HUB_NOTAG_DIR", str(tmp_path / "notag"))
    monkeypatch.setenv("CEC_HUB_NOTAG_RECORD", str(tmp_path / "record.json"))
    monkeypatch.setenv("CEC_HUB_STOCKTAKE_DIR", str(tmp_path / "stocktake"))
    monkeypatch.delenv("CEC_HUB_INTEGRATIONS", raising=False)
    st.reset_cache()
    monkeypatch.setattr(st, "run_catalogue", lambda cfg: CAT)
    import app as app_module
    importlib.reload(app_module)
    app_module.app.config["TESTING"] = True
    with app_module.app.test_client() as c:
        c.set_cookie("hub_staff", "Karen")
        yield c, tmp_path
    st.reset_cache()


def test_lookalikes_are_one_row_and_waiting_labels_show(nt_client):
    c, _ = nt_client
    r = c.get("/api/notag/frames")
    assert r.headers["Cache-Control"] == "no-store"
    rows = {x["m"]: x for x in r.get_json()["rows"]}
    assert set(rows) == {"JOTA", "PASS", "OLD"} and rows["OLD"]["old"]          # discontinued: shown greyed
    assert rows["JOTA"]["bs"] == ["ZZ0002", "ZZ0003"] and rows["JOTA"]["w"] == 0
    assert rows["PASS"]["w"] == 1 and rows["PASS"]["cd"] == "LIGHT GREY"


def test_add_to_print_list_writes_only_the_reports_file(nt_client):
    c, tmp = nt_client
    r = c.post("/api/notag/add", json={"barcode": "zz0003", "qty": 2})
    assert r.status_code == 200
    saved = json.loads((tmp / "notag" / "reports.json").read_text(encoding="utf-8"))
    rep = saved["reports"][0]
    assert rep["kind"] == "pick" and rep["barcode"] == "ZZ0003" and rep["qty"] == 2 and rep["by"] == "Karen"
    assert rep["group"] == ["ZZ0002", "ZZ0003"] and nt.ID_RE.match(rep["id"])
    lst = c.get("/api/notag/list").get_json()
    assert lst["reports"][0]["label"] == "Waiting" and lst["mode"] == "test"
    assert c.post("/api/notag/add", json={"barcode": "NOPE"}).status_code == 400
    assert c.post("/api/notag/add", json={"barcode": "ZZ0002", "qty": 99}).status_code == 400


def test_typed_needs_brand_and_model(nt_client):
    c, tmp = nt_client
    assert c.post("/api/notag/typed", json={"brand": "Vycoz"}).status_code == 400
    r = c.post("/api/notag/typed", json={"brand": "Vycoz", "model": "Pass", "colour": "lgry"})
    assert r.status_code == 400 and "size" in r.get_json()["error"]                 # all four required
    r = c.post("/api/notag/typed", json={"brand": "Vycoz", "model": "Pass <b>", "colour": "lgry", "size": "52-18"})
    assert r.status_code == 200
    rep = json.loads((tmp / "notag" / "reports.json").read_text(encoding="utf-8"))["reports"][0]
    assert rep["kind"] == "typed" and "<" not in rep["model"]


def test_agent_states_reach_the_page_and_staff_can_answer(nt_client):
    c, tmp = nt_client
    c.post("/api/notag/typed", json={"brand": "Vycoz", "model": "Jota", "colour": "s", "size": "52", "qty": 3})
    c.post("/api/notag/add", json={"barcode": "ZZ0002"})
    reps = json.loads((tmp / "notag" / "reports.json").read_text(encoding="utf-8"))["reports"]
    typed, pick = reps[0]["id"], reps[1]["id"]
    (tmp / "record.json").write_text(json.dumps({"mode": "test", "reports": {
        typed: {"state": "check", "label": "Which one is it?", "candidates": [
            {"barcode": "ZZ0002", "desc": "VYCOZ JOTA SBLK", "price": 299.0}]},
        pick: {"state": "queued", "label": "Label ready", "record": {"barcode": "ZZ0002"}}}}), encoding="utf-8")
    lst = {x["id"]: x for x in c.get("/api/notag/list").get_json()["reports"]}
    assert lst[typed]["label"] == "Which one is it?" and lst[typed]["candidates"][0]["b"] == "ZZ0002"
    assert lst[pick]["label"] == "Label ready" and "Barcode Queue" in lst[pick]["note"]
    r = c.post("/api/notag/answer", json={"id": typed, "barcode": "ZZ0002"})
    assert r.status_code == 200 and r.get_json()["report"]["answers"] == typed
    assert r.get_json()["report"]["qty"] == 3                                     # S3: not 1
    assert c.post("/api/notag/none", json={"id": typed}).status_code == 200
    r = c.post("/api/notag/remove", json={"id": pick})                           # S5: in the queue -> refused
    assert r.status_code == 400 and "Delete it there" in r.get_json()["error"]
    saved = {x["id"]: x for x in json.loads((tmp / "notag" / "reports.json").read_text(encoding="utf-8"))["reports"]}
    assert saved[typed]["none_of"] and not saved[pick].get("removed")
    assert c.post("/api/notag/remove", json={"id": "../../x"}).status_code == 400


def test_new_tile_sits_after_stocktake(monkeypatch):
    monkeypatch.setattr(lists, "layout_get", lambda: {"order": ["a", "stocktake", "b"], "hidden": []})
    out = lists.apply_layout([{"id": "b"}, {"id": "notag", "after": "stocktake"}, {"id": "stocktake"}, {"id": "a"}])
    assert [t["id"] for t in out] == ["a", "stocktake", "notag", "b"]


def test_page_route_is_wired():
    js = open("static/app.js", encoding="utf-8").read()
    assert "renderNoTag" in js and "#\\/notag" in js and "Add to print list" in js and "It's not in the list" in js
    assert "setInterval" in js and "Pick your name at the top first." in js


# --- Fable review 7 Dec 2026 ----------------------------------------------------------------------

def _fr(b, cc="", cd="", p=299.0, sc=0, st_="C", m="KOLIN", br="VYCOZ"):
    r = {"b": b, "d": f"{br} {m}", "s": "GIE", "p": p, "q": 1, "st": st_, "k": "f", "br": br, "m": m, "cc": cc,
         "cd": cd, "z": "56-18"}
    if sc:
        r["sc"] = 1
    return r


def test_m1_rows_join_only_when_surely_the_same_frame():
    cat = {"frames": {
        # KOLIN: colour code blank -> three rows (the live mistake put a black frame's label on a grey one)
        "20000431": _fr("20000431", cd="GRY"), "20000433": _fr("20000433", cd="GRY"), "20000435": _fr("20000435", cd="BLK"),
        # Magnolia: same code, different colour words -> two rows
        "M1": _fr("M1", "2355", "BLACK/YELLOW", m="MAGNOLIA", br="BILL BASS"),
        "M2": _fr("M2", "2355", "PURPLE/BLUE", m="MAGNOLIA", br="BILL BASS"),
        # Ana Hickmann: same everything but price -> two rows
        "A1": _fr("A1", "T01", p=405.0, m="AH6545", br="ANA HICKMANN"), "A2": _fr("A2", "T01", p=383.0, m="AH6545", br="ANA HICKMANN"),
        # Maui Jim 'NA' -> two rows; FETC 'OPTICAL' -> two rows
        "MJ1": _fr("MJ1", "NA", m="KAWIKA", br="MAUI JIM"), "MJ2": _fr("MJ2", "NA", m="KAWIKA", br="MAUI JIM"),
        "F1": _fr("F1", "BLK", m="OPTICAL", br="FETC"), "F2": _fr("F2", "BLK", m="OPTICAL", br="FETC"),
        # two supplier item codes -> two rows; truly the same -> one row
        "C1": _fr("C1", "SBLK", m="JOTA", sc=1), "C2": _fr("C2", "SBLK", m="JOTA", sc=1),
        "S1": _fr("S1", "LGRY", m="PASS", sc=1), "S2": _fr("S2", "LGRY", m="PASS")}}
    rows = nt.frame_rows(cat)["rows"]
    multi = [r["bs"] for r in rows if len(r["bs"]) > 1]
    assert multi == [["S1", "S2"]]
    assert len(rows) == 14


def test_m2_unreadable_file_refuses_the_write_and_keeps_it(nt_client):
    c, tmp = nt_client
    f = tmp / "notag" / "reports.json"
    f.parent.mkdir(parents=True)
    f.write_text('{"reports": [', encoding="utf-8")                                 # half-written
    r = c.post("/api/notag/add", json={"barcode": "ZZ0002"})
    assert r.status_code == 400 and "busy" in r.get_json()["error"]
    assert f.read_text(encoding="utf-8") == '{"reports": ['                          # never wiped
    assert c.get("/api/notag/list").get_json()["error"]


def test_no_name_is_refused_never_someone(nt_client):
    c, _ = nt_client
    c.delete_cookie("hub_staff")
    r = c.post("/api/notag/add", json={"barcode": "ZZ0002"})
    assert r.status_code == 400 and "name" in r.get_json()["error"]


def test_s2_count_entries_show_and_can_be_removed_without_touching_the_count(nt_client):
    c, tmp = nt_client
    d = tmp / "stocktake"
    d.mkdir()
    sess = {"version": 1, "id": "20261207-0900-abcd", "name": "Vycoz", "scans": [], "unlabelled": [
        {"id": "u1-ab12", "t": "2026-12-07T09:10:00", "supplier": "GIE", "model": "PASS", "colour": "LGRY",
         "size": "52-18", "qty": 45, "by": "Karen"}]}
    (d / "20261207-0900-abcd.json").write_text(json.dumps(sess), encoding="utf-8")
    rows = c.get("/api/notag/list").get_json()["reports"]
    cid = "count:20261207-0900-abcd:u1-ab12"
    row = next(r for r in rows if r["id"] == cid)
    assert row["from_count"] and row["qty"] == 20                                    # capped to one run
    r = c.post("/api/notag/answer", json={"id": cid, "barcode": "ZZ0001"})
    assert r.status_code == 200 and r.get_json()["report"]["qty"] == 20
    assert c.post("/api/notag/remove", json={"id": cid}).status_code == 200
    assert all(x["id"] != cid for x in c.get("/api/notag/list").get_json()["reports"])
    assert json.loads((d / "20261207-0900-abcd.json").read_text(encoding="utf-8")) == sess    # count untouched
    saved = json.loads((tmp / "notag" / "reports.json").read_text(encoding="utf-8"))["reports"]
    assert any(x["id"] == cid and x["kind"] == "ref" and x["removed"] for x in saved)
