"""Jobs arrived page (hub/jobscan.py + routes). The agent engine is faked: no subprocess
reaches Optomate or Twilio here."""

import importlib
import json
import logging
import subprocess

import pytest

from hub import jobscan


class Proc:
    def __init__(self, stdout="", returncode=0):
        self.stdout, self.returncode, self.stderr = stdout, returncode, ""


@pytest.fixture
def agent(tmp_path):
    (tmp_path / "orders").mkdir()
    (tmp_path / "orders" / "jobscan.py").write_text("# fake", encoding="utf-8")
    return {"optomate_agent": {"agent_dir": str(tmp_path), "python": "py.exe"}}


class _Calls(list):
    """Stands in for subprocess.run: records each call, answers with noise + one JSON line."""
    reply = {"ok": True, "lines": []}
    raise_exc = None
    stdout = None

    def __call__(self, cmd, **kw):
        self.append((cmd, kw))
        if self.raise_exc:
            raise self.raise_exc
        return Proc(self.stdout if self.stdout is not None else "noise\n" + json.dumps(self.reply))


@pytest.fixture
def calls(monkeypatch):
    seen = _Calls()
    monkeypatch.setattr(jobscan.subprocess, "run", seen)
    return seen


# --- helpers ------------------------------------------------------------------

def test_clean_ids_dedupes_strips_zeros_and_splits_bad():
    good, bad = jobscan.clean_ids(["35144", "035144", " 35145 ", "abc<x>", "", None, "1234567890"])
    assert good == ["35144", "35145"] and bad == ["abcx", "1234567890"]
    assert jobscan.clean_ids("35144") == (["35144"], [])
    assert jobscan.clean_ids(None) == ([], [])


def test_clean_ids_keeps_glasses_contacts_type():
    # contacts orders share numbers with glasses jobs (agent quirk #87): the type a user
    # picked travels as G/C and is never dropped or merged with the bare number
    good, bad = jobscan.clean_ids(["G035144", "c5100", "CL5100", "5100", "X5100", "G", "C:7"])
    assert good == ["G35144", "C5100", "5100", "C7"] and bad == ["X5100", "G"]


def test_typed_keys_reach_the_engine(agent, calls):
    calls.reply = {"ok": True, "counts": {}, "results": []}
    jobscan.confirm(agent, ["G5100", "C5101"], 2)
    assert calls[0][0][-2:] == ["--ids", "G5100,C5101"]


def test_not_connected_without_agent_engine(tmp_path):
    out = jobscan.lookup({"optomate_agent": {"agent_dir": str(tmp_path)}}, ["1"])
    assert out["ok"] is False and out["connected"] is False
    assert jobscan.status({}).get("connected") is False


def test_lookup_runs_the_engine_with_validated_ids_only(agent, calls):
    calls.reply = {"ok": True, "lines": [{"id": 35144, "state": "ok"}]}
    out = jobscan.lookup(agent, ["35144", "x;rm", "35144"])
    cmd, kw = calls[0]
    assert cmd == ["py.exe", "-m", "orders.jobscan", "lookup", "--json", "--ids", "35144"]
    assert kw["cwd"] == agent["optomate_agent"]["agent_dir"]
    assert [l["state"] for l in out["lines"]] == ["ok", "bad"]


def test_lookup_of_only_rubbish_never_runs_the_engine(agent, calls):
    out = jobscan.lookup(agent, ["hello"])
    assert calls == [] and out["lines"] == [{"id": "hello", "state": "bad", "reason": "Not a job number"}]
    assert jobscan.lookup(agent, [])["ok"] is False


def test_confirm_refuses_when_count_differs_from_dialog(agent, calls):
    out = jobscan.confirm(agent, ["1", "2"], 3)
    assert out["ok"] is False and "Nothing changed" in out["error"] and calls == []
    assert jobscan.confirm(agent, [], 0)["ok"] is False


def test_confirm_passes_ids(agent, calls):
    calls.reply = {"ok": True, "nothing_changed": True, "counts": {"would": 2}, "results": []}
    out = jobscan.confirm(agent, ["1", "2"], "2")
    assert calls[0][0][3:] == ["confirm", "--json", "--ids", "1,2"]
    assert out["nothing_changed"]
    assert calls[0][1]["timeout"] == jobscan.TIMEOUTS["confirm"]


def test_confirm_timeout_says_rescan(agent, calls):
    calls.raise_exc = subprocess.TimeoutExpired("x", 1)
    out = jobscan.confirm(agent, ["1"], 1)
    assert out["timeout"] and "Scan the cards again" in out["error"]


def test_unreadable_answer(agent, calls):
    calls.stdout = "Traceback...\n"
    assert "readable" in jobscan.lookup(agent, ["1"])["error"]
    assert "Scan the cards again" in jobscan.confirm(agent, ["1"], 1)["error"]


def test_engine_failure_to_start(agent, calls):
    calls.raise_exc = OSError("no python")
    assert jobscan.status(agent)["connected"] is False


# --- routes -------------------------------------------------------------------

@pytest.fixture
def client(tmp_path, monkeypatch, agent):
    cfg = tmp_path / "config"
    cfg.mkdir()
    (cfg / "integrations.json").write_text(json.dumps(agent), encoding="utf-8")
    monkeypatch.setenv("CEC_HUB_CONFIG_DIR", str(cfg))
    monkeypatch.delenv("CEC_HUB_INTEGRATIONS", raising=False)
    import app as app_module
    importlib.reload(app_module)
    app_module.app.config["TESTING"] = True
    fake = _Calls()
    monkeypatch.setattr(jobscan.subprocess, "run", fake)
    with app_module.app.test_client() as c:
        c.fake = fake
        yield c


def test_routes_are_no_store(client):
    client.fake.reply = {"ok": True, "gates": {"dry_run": True}, "mode_words": "TEST MODE"}
    r = client.get("/api/jobscan/status")
    assert r.status_code == 200 and r.headers["Cache-Control"] == "no-store"
    r = client.post("/api/jobscan/lookup", json={"ids": ["90001"]})
    assert r.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("method,url", [("get", "/api/jobscan/status"),
                                        ("post", "/api/jobscan/lookup"),
                                        ("post", "/api/jobscan/confirm")])
def test_routes_are_staff_only(client, method, url):
    r = getattr(client, method)(url, json={"ids": ["1"], "expected": 1},
                                environ_base={"REMOTE_ADDR": "192.168.1.50"})
    assert r.status_code == 403 and r.get_json()["staff_needed"] is True
    r = getattr(client, method)(url, json={"ids": ["1"], "expected": 1},
                                headers={"X-Checkin-Key": "k"})
    assert r.status_code == 403
    assert client.fake == []


def test_confirm_route_logs_counts_never_names(client, caplog):
    client.fake.reply = {"ok": True, "nothing_changed": True, "texted": 0,
                         "counts": {"done": 0, "would": 1, "skipped": 0, "failed": 0},
                         "results": [{"id": 90001, "name": "ZZTEST, Alex", "message": "Hi Alex"}]}
    with caplog.at_level(logging.INFO):
        r = client.post("/api/jobscan/confirm", json={"ids": ["90001"], "expected": 1})
    assert r.status_code == 200 and r.get_json()["results"][0]["name"] == "ZZTEST, Alex"
    assert "Jobs arrived: confirm TEST MODE - done 0, would 1" in caplog.text
    assert "ZZTEST" not in caplog.text and "Alex" not in caplog.text


def test_confirm_route_mismatch_is_400(client):
    r = client.post("/api/jobscan/confirm", json={"ids": ["1", "2"], "expected": 1})
    assert r.status_code == 400 and client.fake == []


def test_tile_and_route_wired():
    from pathlib import Path
    root = Path(__file__).resolve().parent.parent
    tiles = json.loads((root / "config" / "tiles.example.json").read_text(encoding="utf-8"))
    assert any(t["link"] == "#/jobs-arrived" for t in tiles["tiles"])
    js = (root / "static" / "app.js").read_text(encoding="utf-8")
    assert "#\\/jobs-arrived$/, fn: renderJobsArrived" in js
    assert "/api/jobscan/confirm" in js and "expected: ids.length" in js


def test_confirm_passes_replacement_lens_jobs(agent, calls):
    # Mark 4 Nov 2026: own frame, patient has it - only confirmed glasses jobs go through
    calls.reply = {"ok": True, "nothing_changed": True, "counts": {"would": 2}, "results": []}
    jobscan.confirm(agent, ["G1", "C2"], 2, ["G1", "C2", "G9", "x"])
    assert calls[0][0][3:] == ["confirm", "--json", "--ids", "G1,C2", "--own", "G1"]


def test_confirm_without_replacement_lens_jobs_sends_no_own(agent, calls):
    calls.reply = {"ok": True, "nothing_changed": True, "counts": {"would": 1}, "results": []}
    jobscan.confirm(agent, ["G1"], 1)
    assert "--own" not in calls[0][0]


def test_preview_runs_the_agent_dry(agent, calls):
    calls.reply = {"ok": True, "texts": [{"key": "G1", "text": "Would text", "message": "Hi"}]}
    out = jobscan.preview(agent, ["G1", "C2"], ["G1"])
    assert calls[0][0][3:] == ["preview", "--json", "--ids", "G1,C2", "--own", "G1"]
    assert out["texts"][0]["message"] == "Hi"


def test_preview_of_nothing_never_runs_the_engine(agent, calls):
    assert jobscan.preview(agent, [], []) == {"ok": True, "texts": []} and calls == []


# --- 25 Nov 2026 (Mark: "build all 3"): Don't text, Not texted yet, Text now --------------------

def test_engine_runs_without_a_console_window(agent, calls):
    jobscan.status(agent)
    assert calls[0][1]["creationflags"] == getattr(subprocess, "CREATE_NO_WINDOW", 0)


def test_confirm_passes_dont_text_holds_for_confirmed_jobs_only(agent, calls):
    calls.reply = {"ok": True, "counts": {}, "results": []}
    jobscan.confirm(agent, ["G1", "C2"], 2, None, ["G1:knows", "G9:rest", "c2:REST"])
    assert calls[0][0][3:] == ["confirm", "--json", "--ids", "G1,C2", "--hold", "G1:knows,C2:rest"]


def test_confirm_with_a_hold_but_no_reason_changes_nothing(agent, calls):
    out = jobscan.confirm(agent, ["G1"], 1, None, ["G1:"])
    assert out["ok"] is False and "reason" in out["error"] and calls == []
    out = jobscan.confirm(agent, ["G1"], 1, None, ["G1:knows;rm"])
    assert out["ok"] is False and calls == []


def test_preview_passes_holds(agent, calls):
    calls.reply = {"ok": True, "texts": []}
    jobscan.preview(agent, ["G1"], [], {"G1": "check"})
    assert calls[0][0][-2:] == ["--hold", "G1:check"]


def test_not_texted_runs_the_engine_list(agent, calls):
    calls.reply = {"ok": True, "rows": [], "more": 0}
    jobscan.not_texted(agent)
    assert calls[0][0][3:] == ["nottexted", "--json"] and calls[0][1]["timeout"] == jobscan.TIMEOUTS["nottexted"]


def test_text_now_previews_dry_then_sends(agent, calls):
    calls.reply = {"ok": True, "results": [{"message": "Hi"}]}
    jobscan.text_now(agent, "G35144")
    jobscan.text_now(agent, "C5100", send=True)
    assert calls[0][0][3:] == ["resend", "--json", "--ids", "G35144", "--dry"]
    assert calls[1][0][3:] == ["resend", "--json", "--ids", "C5100"]


@pytest.mark.parametrize("key", ["35144", "G1,G2", "x", "", None, "G35144;rm"])
def test_text_now_and_remove_take_one_typed_job_only(agent, calls, key):
    assert jobscan.text_now(agent, key, send=True)["ok"] is False
    assert jobscan.remove(agent, key, "Karen")["ok"] is False
    assert calls == []


def test_remove_passes_a_clean_staff_name(agent, calls):
    calls.reply = {"ok": True, "key": "G1", "saved": True}
    jobscan.remove(agent, "G1", "Karen <script>")
    assert calls[0][0][3:] == ["remove", "--json", "--ids", "G1", "--who", "Karen script", "--why", "called"]
    jobscan.remove(agent, "G1", "")
    assert calls[1][0][-3] == "someone (no name picked)"


def test_no_text_needed_passes_the_reason_code_only(agent, calls):
    calls.reply = {"ok": True, "key": "G1", "saved": True}
    jobscan.remove(agent, "G1", "Karen", "collected")
    assert calls[0][0][-2:] == ["--why", "collected"]
    assert jobscan.remove(agent, "G1", "Karen", "x; rm")["ok"] is False and len(calls) == 1


@pytest.mark.parametrize("method,url", [("get", "/api/jobscan/nottexted"),
                                        ("post", "/api/jobscan/textnow"),
                                        ("post", "/api/jobscan/remove")])
def test_not_texted_routes_are_staff_only(client, method, url):
    r = getattr(client, method)(url, json={"key": "G1", "send": True},
                                environ_base={"REMOTE_ADDR": "192.168.1.50"})
    assert r.status_code == 403 and client.fake == []


def test_textnow_route_sends_only_on_send_true(client, caplog):
    client.fake.reply = {"ok": True, "texted": 1, "results": [{"id": 1, "name": "ZZTEST, Alex", "message": "Hi Alex"}]}
    client.post("/api/jobscan/textnow", json={"key": "G1", "send": "yes"})
    assert client.fake[-1][0][-1] == "--dry"                    # anything but true = preview only
    with caplog.at_level(logging.INFO):
        r = client.post("/api/jobscan/textnow", json={"key": "G1", "send": True})
    assert r.status_code == 200 and "--dry" not in client.fake[-1][0]
    assert "Text now by" in caplog.text and "Alex" not in caplog.text and "ZZTEST" not in caplog.text


def test_remove_route_uses_the_staff_cookie(client):
    client.fake.reply = {"ok": True, "key": "G1", "saved": True}
    client.set_cookie("hub_staff", "Karen")
    r = client.post("/api/jobscan/remove", json={"key": "G1"})
    assert r.status_code == 200 and client.fake[-1][0][-4:] == ["--who", "Karen", "--why", "called"]
    r = client.post("/api/jobscan/remove", json={"key": "G1", "why": "collected"})
    assert client.fake[-1][0][-2:] == ["--why", "collected"]


def test_page_wires_dont_text_and_not_texted():
    from pathlib import Path
    js = (Path(__file__).resolve().parent.parent / "static" / "app.js").read_text(encoding="utf-8")
    assert "/api/jobscan/nottexted" in js and "/api/jobscan/textnow" in js and "/api/jobscan/remove" in js
    assert "{ ids, expected: ids.length + also.length, own, hold, also }" in js and "Don't text" in js
    assert "This can't be undone." in js and "send: true" in js


def test_text_now_passes_the_frame_answer_from_the_preview(agent, calls):
    calls.reply = {"ok": True, "results": [], "covers": []}
    jobscan.text_now(agent, "G1")                                   # no answer: the agent uses what Confirm saved
    jobscan.text_now(agent, "G1", own_raw=["G1", "C2", "x"])
    jobscan.text_now(agent, "G1", send=True, own_raw=[])            # "Frame is here" on every job
    assert "--own" not in calls[0][0]
    assert calls[1][0][-2:] == ["--own", "G1"] and calls[1][0][-3] == "--dry"
    assert calls[2][0][-2:] == ["--own", "none"] and "--dry" not in calls[2][0]


# --- older jobs never texted (Mark, 3 Dec 2026) ---------------------------------------------------

def test_confirm_passes_older_jobs_typed_only_and_counts_them(agent, calls):
    calls.reply = {"ok": True, "nothing_changed": True, "counts": {"would": 1, "old": 1}, "results": []}
    out = jobscan.confirm(agent, ["G1"], 2, ["G1", "G7"], None, ["G7", "8", "G1", "x"])
    assert out["ok"] and calls[0][0][3:] == ["confirm", "--json", "--ids", "G1", "--own", "G1,G7", "--also", "G7"]
    # the dialog's number counts the older jobs: a mismatch changes nothing
    assert jobscan.confirm(agent, ["G1"], 1, None, None, ["G7"])["ok"] is False and len(calls) == 1


def test_older_jobs_alone_can_be_confirmed_and_previewed(agent, calls):
    calls.reply = {"ok": True, "texts": []}
    jobscan.preview(agent, [], None, None, ["C5"])
    assert calls[0][0][3:] == ["preview", "--json", "--also", "C5"]
    jobscan.confirm(agent, [], 1, None, None, ["C5"])
    assert calls[1][0][3:] == ["confirm", "--json", "--also", "C5"]


def test_page_sends_older_jobs_on_confirm():
    from pathlib import Path
    js = (Path(__file__).resolve().parent.parent / "static" / "app.js").read_text(encoding="utf-8")
    assert "expected: ids.length + also.length" in js and "On the shelf - add" in js
