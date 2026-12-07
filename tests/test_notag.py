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
            "br": "VYCOZ", "m": "JOTA", "c": "SBLK", "cd": "", "z": "52-21"},
           {"b": "ZZ0003", "d": "VYCOZ JOTA SBLK", "s": "GIE", "p": 299.0, "q": 0, "st": "C", "k": "f",
            "br": "VYCOZ", "m": "JOTA", "c": "SBLK", "cd": "", "z": "52-21"},
           {"b": "ZZ0001", "d": "VYCOZ PASS LGRY", "s": "GIE", "p": 279.0, "q": 0, "st": "C", "k": "f",
            "br": "VYCOZ", "m": "PASS", "c": "LGRY", "cd": "LIGHT GREY", "z": "52-18", "w": 1},
           {"b": "ZZ0009", "d": "OLD", "s": "GIE", "p": 99.0, "q": 0, "st": "O", "k": "f",
            "br": "VYCOZ", "m": "OLD", "c": "X", "cd": "", "z": "50"}]}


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
    assert set(rows) == {"JOTA", "PASS"}                         # discontinued, no stock: not shown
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
    r = c.post("/api/notag/typed", json={"brand": "Vycoz", "model": "Pass <b>", "colour": "lgry", "size": "52-18"})
    assert r.status_code == 200
    rep = json.loads((tmp / "notag" / "reports.json").read_text(encoding="utf-8"))["reports"][0]
    assert rep["kind"] == "typed" and "<" not in rep["model"]


def test_agent_states_reach_the_page_and_staff_can_answer(nt_client):
    c, tmp = nt_client
    c.post("/api/notag/typed", json={"brand": "Vycoz", "model": "Jota", "colour": "s", "size": "52"})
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
    assert c.post("/api/notag/none", json={"id": typed}).status_code == 200
    assert c.post("/api/notag/remove", json={"id": pick}).status_code == 200
    saved = {x["id"]: x for x in json.loads((tmp / "notag" / "reports.json").read_text(encoding="utf-8"))["reports"]}
    assert saved[typed]["none_of"] and saved[pick]["removed"]
    assert c.post("/api/notag/remove", json={"id": "../../x"}).status_code == 400


def test_new_tile_sits_after_stocktake(monkeypatch):
    monkeypatch.setattr(lists, "layout_get", lambda: {"order": ["a", "stocktake", "b"], "hidden": []})
    out = lists.apply_layout([{"id": "b"}, {"id": "notag", "after": "stocktake"}, {"id": "stocktake"}, {"id": "a"}])
    assert [t["id"] for t in out] == ["a", "stocktake", "notag", "b"]


def test_page_route_is_wired():
    js = open("static/app.js", encoding="utf-8").read()
    assert "renderNoTag" in js and "#\\/notag" in js and "Add to print list" in js and "It's not in the list" in js
