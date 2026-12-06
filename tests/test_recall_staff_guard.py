"""Recalls, Health fund texts and Who-got-what carry patient lists (and the recall send), so they
sit behind the same staff guard as Check-in (6 Dec 2026). Before this, any device on the practice
network could read them. The agent's own engines are not configured here, so an allowed request
gets the "not connected" answer, never a real patient list."""

import importlib
import json

import pytest

LAN = {"REMOTE_ADDR": "192.168.1.50"}       # a front-desk PC, not the server

GUARDED = [
    ("GET", "/api/staff/check", None),
    ("GET", "/api/recall/history", None),
    ("GET", "/api/recall/success", None),
    ("GET", "/recall-chase-sheet", None),
    ("GET", "/recall-chase-sheet?month=2026-12", None),
    ("GET", "/recall-preview/2026-12/T0", None),
    ("POST", "/api/recall/preview", {"month": "2026-12", "touch": "T0"}),
    ("POST", "/api/recall/deselect", {"month": "2026-12", "touch": "T0", "pids": []}),
    ("POST", "/api/recall/send", {"month": "2026-12", "touch": "T0", "hash": "x"}),
    ("POST", "/api/recall/chasesheet", {"month": "2026-12"}),
    ("POST", "/api/fundsms/preview", {"touch": "HF1"}),
    ("POST", "/api/fundsms/deselect", {"touch": "HF1", "pids": []}),
    ("POST", "/api/fundsms/send", {"touch": "HF1", "hash": "x"}),
    ("POST", "/api/contactlog/search", {"q": "Smith"}),
    ("POST", "/api/contactlog/timeline", {"pid": 1}),
    # Medicare worklist: given name + surname initial and claim status, plus Karen's ticks
    ("GET", "/api/medicare", None),
    ("POST", "/api/medicare/mark", {"key": "k", "status": "resubmitted"}),
    ("POST", "/api/medicare/tick", {"lines": []}),
    # Lens jobs (prescriptions), order check (job data), to-do and credits lists (free text
    # can name patients) and stock approval (changes a file)
    ("GET", "/api/lenses/jobs", None),
    ("GET", "/api/order-check?order=12345", None),
    ("GET", "/api/tasks", None),
    ("POST", "/api/tasks", {"action": "add", "text": "x"}),
    ("GET", "/api/credits", None),
    ("POST", "/api/credits", {"action": "add", "text": "x"}),
    ("POST", "/api/stock/approve", {"filename": "x.csv"}),
    ("POST", "/api/lenses/upload", {}),            # replaces a lens price list
]


@pytest.fixture
def client(tmp_path, monkeypatch):
    cfg = tmp_path / "integrations.json"
    cfg.write_text(json.dumps({"checkin": {"staff_code": "test-code-9"}}), encoding="utf-8")
    monkeypatch.setenv("CEC_HUB_INTEGRATIONS", str(cfg))
    from hub import lists
    monkeypatch.setattr(lists, "HUB_DATA", tmp_path)        # to-do writes never touch data\
    import app as app_module
    importlib.reload(app_module)
    app_module.app.config["TESTING"] = True
    with app_module.app.test_client() as c:
        yield c


def _call(client, method, url, body, **kw):
    if method == "GET":
        return client.get(url, **kw)
    return client.post(url, json=body, **kw)


@pytest.mark.parametrize("method,url,body", GUARDED)
def test_locked_for_a_front_desk_pc_without_the_staff_code(client, method, url, body):
    r = _call(client, method, url, body, environ_base=LAN)
    assert r.status_code == 403
    assert r.get_json()["staff_needed"] is True
    assert r.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("method,url,body", GUARDED)
def test_the_ipad_can_never_open_them(client, method, url, body):
    r = _call(client, method, url, body, headers={"X-Checkin-Key": "ipad"})
    assert r.status_code == 403 and r.get_json().get("ipad") is True


@pytest.mark.parametrize("method,url,body", GUARDED)
def test_open_once_unlocked_and_always_on_the_server(client, method, url, body):
    # the server itself (loopback, the test client's default) is always allowed
    assert _call(client, method, url, body).status_code != 403
    r = client.post("/api/checkin/staff/unlock", json={"code": "test-code-9"}, environ_base=LAN)
    assert r.status_code == 200
    assert _call(client, method, url, body, environ_base=LAN).status_code != 403


def test_wrong_code_does_not_unlock(client):
    r = client.post("/api/checkin/staff/unlock", json={"code": "nope"}, environ_base=LAN)
    assert r.status_code == 403
    assert client.get("/api/recall/history", environ_base=LAN).status_code == 403


def test_recalls_pages_ask_for_the_staff_code_first():
    """The two pages check once, before loading any list, and show the unlock panel."""
    from pathlib import Path
    js = (Path(__file__).resolve().parents[1] / "static" / "app.js").read_text(encoding="utf-8")
    assert 'staffUnlocked(renderRecalls, "Recalls")' in js
    assert 'staffUnlocked(renderHealthFund, "Health fund texts")' in js
    assert 'ciUnlockPanel(r.data, renderMedicare, "Medicare")' in js
    for page in ("renderTodo", "renderPanel", "renderCredits", "renderStock"):
        assert f"staffUnlocked({page}," in js
