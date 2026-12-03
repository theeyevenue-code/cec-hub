"""Print page (Mark, 3 Dec 2026): prints straight from the synced Drive folder, newest sheet wins."""
import os

import pytest

from hub import printlist

LIST = {
    "drive_folder_id": "FOLDER",
    "groups": [
        {"name": "Box labels", "items": [
            {"id": "zeiss-box-labels", "name": "ZEISS box labels", "sides": "double", "match": "ZEISS box labels", "drive_id": "D1"}]},
        {"name": "Price sheets", "items": [
            {"id": "price-sv", "name": "Single vision", "match": "PRICE SHEET - ZEISS Single Vision", "drive_id": "D2"},
            {"id": "form-lab", "name": "Lab job order form", "open_only": True, "drive_id": "D3"},
            {"id": "scanner", "name": "Scanner codes", "hub_link": "#/scanner"},
            {"id": "BAD ID", "name": "dropped"}]},
    ],
}


@pytest.fixture
def folder(tmp_path):
    (tmp_path / "Price sheets" / "Old (superseded)").mkdir(parents=True)
    (tmp_path / "ZEISS box labels (4 per A4, cut).pdf").write_bytes(b"%PDF-1.4 labels")
    sep = tmp_path / "Price sheets" / "PRICE SHEET - ZEISS Single Vision (Sep 2026).pdf"
    nov = tmp_path / "Price sheets" / "PRICE SHEET - ZEISS Single Vision (Nov 2026).pdf"
    sep.write_bytes(b"%PDF sep")
    nov.write_bytes(b"%PDF nov")
    os.utime(nov, (1_000_000, 1_000_000))   # older file time, newer month in the name: the month wins
    old = tmp_path / "Price sheets" / "Old (superseded)" / "PRICE SHEET - ZEISS Single Vision (Dec 2026).pdf"
    old.write_bytes(b"%PDF superseded")
    return tmp_path


def test_newest_month_wins_and_old_folder_is_skipped(folder):
    f = printlist.find_file(folder, "PRICE SHEET - ZEISS Single Vision")
    assert f.name == "PRICE SHEET - ZEISS Single Vision (Nov 2026).pdf"


def test_page_rows(folder):
    page = printlist.page({"print_sheets": {"dir": str(folder)}}, LIST)
    assert page["folder_ok"]
    rows = {r["id"]: r for g in page["groups"] for r in g["rows"]}
    assert "BAD ID" not in rows
    sv = rows["price-sv"]
    assert (sv["action"], sv["url"], sv["external"]) == ("print", "/print/file/price-sv", False)
    lab = rows["form-lab"]
    assert (lab["action"], lab["external"]) == ("open", True) and lab["url"].endswith("/d/D3/view")
    assert (rows["scanner"]["action"], rows["scanner"]["url"]) == ("open", "#/scanner")
    assert rows["zeiss-box-labels"]["sides"] == "Double-sided"
    assert rows["price-sv"]["sides"] == ""   # one side: nothing shown


def test_no_folder_print_opens_drive(tmp_path):
    page = printlist.page({"print_sheets": {"dir": str(tmp_path / "missing")}}, LIST)
    assert not page["folder_ok"]
    rows = {r["id"]: r for g in page["groups"] for r in g["rows"]}
    assert rows["price-sv"]["action"] == "print" and rows["price-sv"]["external"]
    assert rows["price-sv"]["url"].endswith("/d/D2/view")


def test_file_for_only_serves_listed_ids(folder):
    cfg = {"print_sheets": {"dir": str(folder)}}
    assert printlist.file_for(cfg, "zeiss-box-labels", LIST).name.startswith("ZEISS box labels")
    assert printlist.file_for(cfg, "../secret", LIST) is None
    assert printlist.file_for(cfg, "nope", LIST) is None
    assert printlist.file_for(cfg, "scanner", LIST) is None
    assert printlist.file_for(cfg, "form-lab", LIST) is None


def test_shipped_list_is_valid():
    data = printlist.load_list()
    ids = [it["id"] for g in data["groups"] for it in g["items"]]
    assert len(ids) == len(set(ids))
    assert ids[0] == "zeiss-box-labels"
    names = " ".join(it["name"] for g in data["groups"] for it in g["items"])
    assert "Anti-Fatigue" not in names   # staff pages use product names (Digital)
    for g in data["groups"]:
        for it in g["items"]:
            assert it.get("hub_link") or it.get("drive_id")


def test_group_sides_said_once(tmp_path):
    data = {"groups": [{"name": "Price sheets", "sides": "double", "items": [
        {"id": "price-sv", "name": "Single vision", "match": "X", "drive_id": "D"}]}]}
    g = printlist.page({"print_sheets": {"dir": str(tmp_path)}}, data)["groups"][0]
    assert g["sides"] == "Double-sided" and g["rows"][0]["sides"] == ""


def test_thumb_made_once_per_version_and_only_for_listed_pdfs(folder, tmp_path):
    fitz = pytest.importorskip("fitz")
    pdf = folder / "ZEISS box labels (4 per A4, cut).pdf"
    doc = fitz.open(); doc.new_page(); doc.save(str(pdf)); doc.close()
    cfg = {"print_sheets": {"dir": str(folder), "thumb_dir": str(tmp_path / "thumbs")}}
    t1 = printlist.thumb_for(cfg, "zeiss-box-labels", LIST)
    assert t1 and t1.read_bytes().startswith(b"\x89PNG")
    assert printlist.thumb_for(cfg, "zeiss-box-labels", LIST) == t1      # cached
    os.utime(pdf, (2_000_000_000, 2_000_000_000))                         # a newer sheet
    t2 = printlist.thumb_for(cfg, "zeiss-box-labels", LIST)
    assert t2 != t1 and not t1.exists()
    assert printlist.thumb_for(cfg, "scanner", LIST) is None
    assert printlist.thumb_for(cfg, "../x", LIST) is None
    rows = {r["id"]: r for g in printlist.page(cfg, LIST)["groups"] for r in g["rows"]}
    assert rows["zeiss-box-labels"]["thumb"] == "/print/thumb/zeiss-box-labels"
    assert rows["scanner"]["thumb"] == ""


def test_nested_group_and_label_zoom_shipped():
    data = printlist.load_list()
    price = next(g for g in data["groups"] if g["name"] == "Price sheets")
    assert price.get("nest") and price["items"][0]["id"] == "price-all"
    page = printlist.page({"print_sheets": {"dir": "Z:/nowhere"}}, data)
    g = next(g for g in page["groups"] if g["name"] == "Price sheets")
    assert g["nest"] is True and len(g["rows"]) == 6
    labels = next(it for gg in data["groups"] for it in gg["items"] if it["id"] == "zeiss-box-labels")
    assert labels.get("preview_zoom") == 2
