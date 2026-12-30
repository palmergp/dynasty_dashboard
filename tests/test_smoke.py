r"""End-to-end smoke test: start the app on a copy of your data, load every page in a
headless browser (Edge or Chrome), and check each one rendered without errors.

Skipped unless SMOKE=1, because it needs your data/ folder (or network access) and a
browser. Run it with:  SMOKE=1 .venv/Scripts/python -m pytest tests/test_smoke.py -v
(PowerShell: $env:SMOKE=1; .\.venv\Scripts\python -m pytest tests\test_smoke.py -v)
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
pytestmark = pytest.mark.skipif(not os.environ.get("SMOKE"), reason="set SMOKE=1 to run the browser smoke test")

# Route -> text that only appears once that page has rendered.
ROUTES = {
    "#/": "League landscape", "#/rankings": "Franchise rankings", "#/season": "Playoff odds",
    "#/draftprep": "<h1>Upcoming draft", "#/partners": "<h1>Best trade partners", "#/trade": "Team A gives",
    "#/team": "<h1>Managers", "#/team/1": ">Roster</h2>", "#/team/1/trading": "Manager profile", "#/team/1/trades": ">Trades</h2>",
    "#/drafts/1": "Drafter profile", "#/waivers/1": "All pickups",
    "#/players": "Rostered players", "#/pickups": "<h1>Free agents",
    "#/breakouts": "Breakout watch", "#/drafts": "<h1>Past drafts", "#/waivers": "<h1>Pickup history",
    "#/history": "<h1>Trade history", "#/records": "Record book", "#/settings": "Valuation",
    "#/deadline": "<h1>Deadline sell list", "#/buylow": "<h1>Buy low", "#/future": "<h1>Rebuild timeline", "#/prices": "<h1>League prices",
    "#/recap": ">Scoreboard</h2>", "#/lineup": "<h1>Lineup", "#/secondhalf": "<h1>Second half", "#/roster": "<h1>Roster room", "#/hitrates": "<h1>Rookie pick hit rates",
    "#/calendar": "<h1>Calendar", "#/plan": "<h1>Trade plan", "#/track": "<h1>Track record", "#/offseason": "<h1>Offseason checklist",
    "#/draftday": "<h1>Draft day", "#/wrapped": "<h1>Season wrapped", "#/matchup": "<h1>Matchup", "#/draftday/replay": "Before pick",
}
# Cards that load after the page renders: route -> text that appears once they've loaded.
LATE = {"#/": ('class="todo-check',), "#/deadline": ("By position and age", "Vs. similar players"), "#/trade": ("How they trade",), "#/settings": (" OK</span>",), "#/future": ("Rank after",),
        "#/plan": ("after these trades", "Draft targets", "Which goal to aim for?", "Keep, sell and skip", 'class="plan-when'),
        "#/prices": ("Avg. result on KTC",), "#/buylow": ("Vs. similar players",)}
# How the busiest pages are laid out: route -> markup that must be there.
SHAPE = {"#/partners": ('class="pt-item on"', 'id="pt-detail"'), "#/history": ('class="tr-row', 'class="tg"', 'class="tg-foot'), "#/records": ('class="onpage"', "card rec-sec"),
         "#/breakouts": ('class="fold-btn"', "card foldable folded", 'class="trunc-more"'), "#/pickups": ('class="trunc-more"',)}
API = ["overview", "players", "picks", "suggestions", "drafts", "rankings", "waivers", "pickups", "breakouts",
       "backtest", "season", "draft-prep", "trade-review", "records", "trades", "feed", "status", "team/1",
       "deadline", "buylow", "future", "pick-timing", "league-prices", "phone",
       "target", "calculators", "checks", "recap", "roster-room", "rookie-hits", "seasonal", "calendar", "health", "lineup", "secondhalf",
       "track-record", "draftday", "draftday?replay=1", "offseason", "matchup", "scout?b=1", "rookie-classes", "wrapped", "plan/propose?goal=2", "plan/saved", "offers", "offers/assets", "todo", "leagues", "leagues/lookup?league_id=1327705946058686464"]


def _browser() -> str | None:
    if os.environ.get("SMOKE_BROWSER"):  # e.g. Chrome while a pending Edge update breaks headless Edge
        return os.environ["SMOKE_BROWSER"]
    for name in ("msedge", "chrome", "google-chrome", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    for p in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
              r"C:\Program Files\Google\Chrome\Application\chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"):
        if Path(p).exists():
            return p
    return None


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    data = tmp_path_factory.mktemp("data")
    if (ROOT / "data").exists():
        shutil.copytree(ROOT / "data", data, dirs_exist_ok=True)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "DTH_DATA_DIR": str(data), "PYTHONIOENCODING": "utf-8"}
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port)], cwd=ROOT, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(300):  # the first league build can take a while on a cold cache
            try:
                urllib.request.urlopen(base + "/api/overview", timeout=600).read()
                break
            except Exception:
                time.sleep(1)
        yield base
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()


@pytest.mark.parametrize("path", API)
def test_api(server, path):
    with urllib.request.urlopen(f"{server}/api/{path}", timeout=600) as r:
        assert r.status == 200
        json.loads(r.read())


def test_player_stats(server):
    with urllib.request.urlopen(f"{server}/api/players", timeout=600) as r:
        pid = json.loads(r.read())[0]["id"]
    with urllib.request.urlopen(f"{server}/api/player/{pid}/stats", timeout=600) as r:
        out = json.loads(r.read())
    assert out["season"] and (out["games"] is None or len(out["games"]) == out["weeks"])


def test_player_card(server):
    with urllib.request.urlopen(f"{server}/api/players", timeout=600) as r:
        pid = json.loads(r.read())[0]["id"]
    with urllib.request.urlopen(f"{server}/api/player/{pid}/card", timeout=600) as r:
        out = json.loads(r.read())
    # His last five weeks (newest first) and up to three seasons (newest first, each with games played).
    assert out["name"] and out["pos"] and len(out["recent"]) <= 5 and len(out["seasons"]) <= 3
    assert [g["week"] for g in out["recent"]] == sorted((g["week"] for g in out["recent"]), reverse=True)
    assert [s["season"] for s in out["seasons"]] == sorted((s["season"] for s in out["seasons"]), reverse=True)


def test_headshot(server):
    """A player's photo comes from our server (fetched from Sleeper once, then kept); bad ids 404."""
    with urllib.request.urlopen(f"{server}/api/players", timeout=600) as r:
        pid = json.loads(r.read())[0]["id"]
    try:
        with urllib.request.urlopen(f"{server}/api/headshot/{pid}", timeout=60) as r:
            assert r.headers["Content-Type"] == "image/jpeg" and len(r.read()) > 1000
    except urllib.error.HTTPError as e:  # no photo at Sleeper (or offline with none kept): pages show initials
        assert e.code == 404
    with pytest.raises(urllib.error.HTTPError):
        urllib.request.urlopen(f"{server}/api/headshot/not-a-player", timeout=60)


def test_todo_ticks(server):
    def post(done):
        req = urllib.request.Request(f"{server}/api/todo", data=json.dumps({"id": "smoke:test", "done": done}).encode(),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())["done"]
    assert "smoke:test" in post(True)
    with urllib.request.urlopen(f"{server}/api/todo", timeout=60) as r:
        assert "smoke:test" in json.loads(r.read())["done"]
    assert "smoke:test" not in post(False)


def test_trade_tree(server):
    with urllib.request.urlopen(f"{server}/api/trade-review", timeout=600) as r:
        trades = json.loads(r.read())["trades"]
    if not trades:
        pytest.skip("no trades in this league")
    with urllib.request.urlopen(f"{server}/api/trade-tree/{trades[-1]['id']}", timeout=600) as r:
        out = json.loads(r.read())
    assert len(out["sides"]) >= 2 and all("tree" in s and "summary" in s for s in out["sides"])


def test_player_history(server):
    with urllib.request.urlopen(f"{server}/api/players", timeout=600) as r:
        p = next(x for x in json.loads(r.read()) if x.get("roster_id"))
    with urllib.request.urlopen(f"{server}/api/player/{p['id']}/history", timeout=600) as r:
        out = json.loads(r.read())
    # A rostered player has a current team; every move is dated and in order.
    assert out["now"] and all(m["date"] for m in out["moves"])
    assert [m["date"] for m in out["moves"]] == sorted(m["date"] for m in out["moves"])


@pytest.mark.parametrize("path", ["evaluate", "trade-impact", "pitch", "counter"])
def test_trade_posts(server, path):
    with urllib.request.urlopen(f"{server}/api/players", timeout=600) as r:
        players = [p for p in json.loads(r.read()) if p.get("roster_id")]
    a = players[0]
    b = next(p for p in players if p["roster_id"] != a["roster_id"])
    body = {"a_rid": a["roster_id"], "a_gives": [{"kind": "player", "id": a["id"]}],
            "b_rid": b["roster_id"], "b_gives": [{"kind": "player", "id": b["id"]}]}
    req = urllib.request.Request(f"{server}/api/{path}", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        assert r.status == 200
        out = json.loads(r.read())
    if path == "pitch":
        assert out["text"].startswith("Hey ")


def test_plan_post(server):
    with urllib.request.urlopen(f"{server}/api/overview", timeout=600) as r:
        me = json.loads(r.read())["me"]
    with urllib.request.urlopen(f"{server}/api/players", timeout=600) as r:
        players = json.loads(r.read())
    mine = next(p for p in players if p.get("roster_id") == me)
    other = next(p for p in players if p.get("roster_id") not in (None, me))
    t = {"b_rid": other["roster_id"], "a_gives": [{"kind": "player", "id": mine["id"]}], "b_gives": [{"kind": "player", "id": other["id"]}]}
    body = json.dumps({"trades": [t, t]}).encode()  # the second repeats the first, so it must be flagged and skipped
    req = urllib.request.Request(f"{server}/api/plan", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        out = json.loads(r.read())
    assert [t["skipped"] for t in out["trades"]] == [False, True] and out["problems"]
    assert [c["trades"] for c in out["conflicts"]] == [[0, 1]] and out["conflicts"][0]["pick"] == 0
    # Franchise score before and after, and the roster each year: lineup by slot, picks, QBs.
    assert len(out["franchise"]["score"]) == 2 and out["franchise"]["teams"] >= 2
    assert [v["year"] for v in out["rosters"]] == out["timeline"]["years"]
    for v in out["rosters"]:
        assert v["slots"] and all({"slot", "before", "after"} <= set(s) for s in v["slots"])
        assert {"need", "line", "before", "after"} <= set(v["qb"]) and len(v["points"]) == 2
    req = urllib.request.Request(f"{server}/api/plan/next", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        nxt = json.loads(r.read())
    assert nxt["applied"] == 1 and all(t["roster_id"] != me for t in nxt["suggestions"])


@pytest.mark.parametrize("goal", ["1", "3"])
def test_plan_propose_is_realistic(server, goal):
    """A proposed plan keeps the starting QBs you need, gives up at most 5 franchise points,
    and shows the roster it leaves with a draft target for picks that start."""
    with urllib.request.urlopen(f"{server}/api/plan/propose?goal={goal}", timeout=600) as r:
        out = json.loads(r.read())
    need = out["roster"]["qb"]["need"]
    assert out["end"]["qbs"] >= min(need, out["start"]["qbs"])
    assert out["franchise"]["score"][1] >= out["franchise"]["score"][0] - 5 - 1  # 1 for rounding
    assert all(len(t["franchise"]) == 2 for t in out["trades"])
    assert out["roster"]["year"] == out["year"] and isinstance(out["notes"], list)
    assert all(p["target"] in (None, "QB", "RB", "WR", "TE") for p in out["roster"]["picks"])
    # Playoff odds in the target year, before and after, and for each trade; backup offers; bench depth.
    assert 0 <= out["start"]["odds"] <= 100 and 0 <= out["end"]["odds"] <= 100
    assert all(len(t["odds"]) == 2 and isinstance(t["alts"], list) for t in out["trades"])
    assert all(a["b_rid"] != t["b_rid"] or a["get"] != t["get"] for t in out["trades"] for a in t["alts"])
    assert len(out["roster"]["depth"]) == 2
    assert out["timeline"] is None or len(out["timeline"]["odds"]) == 2


def _post(server, path, body, method="POST"):
    req = urllib.request.Request(f"{server}{path}", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method=method)
    with urllib.request.urlopen(req, timeout=900) as r:
        return json.loads(r.read())


def test_plan_settings_backups_and_compare(server):
    """Keep, skip, fewer trades and a smaller franchise budget are respected; a backup offer can
    be pinned as the first trade; every goal can be compared."""
    with urllib.request.urlopen(f"{server}/api/plan/propose?goal=3", timeout=900) as r:
        base = json.loads(r.read())
    if not base["trades"]:
        pytest.skip("no trades proposed with this data")
    keep = [f"{a['kind']}:{a['id']}" for a in base["trades"][0]["give"]][:1]
    skip = [base["trades"][0]["b_rid"]]
    out = _post(server, "/api/plan/propose", {"goal": "3", "keep": keep, "skip": skip, "max_trades": 2, "spend": 2})
    gave = {f"{a['kind']}:{a['id']}" for t in out["trades"] for a in t["give"]}
    assert len(out["trades"]) <= 2 and not gave & set(keep) and all(t["b_rid"] not in skip for t in out["trades"])
    assert out["franchise"]["score"][1] >= out["franchise"]["score"][0] - 2 - 1
    assert out["settings"]["max_trades"] == 2 and out["settings"]["keep"] == keep
    alt = next((a for t in base["trades"][:1] for a in t["alts"]), None)
    if alt:
        ref = {"b_rid": alt["b_rid"], "a_gives": [{"kind": x["kind"], "id": x["id"]} for x in alt["give"]],
               "b_gives": [{"kind": x["kind"], "id": x["id"]} for x in alt["get"]]}
        pinned = _post(server, "/api/plan/propose", {"goal": "3", "prefix": [ref]})
        assert pinned["trades"][0]["forced"] and pinned["trades"][0]["b_rid"] == alt["b_rid"]
        assert sorted(x["id"] for x in pinned["trades"][0]["get"]) == sorted(x["id"] for x in alt["get"])
    C = _post(server, "/api/plan/compare", {})
    assert [r["goal"] for r in C["rows"]] == ["now", "1", "2", "3", "franchise"] and all(len(r["franchise"]) == 2 for r in C["rows"])
    assert C["rows"][-1]["resolved"].startswith("franchise-") and C["rows"][-1]["odds"] is None


def test_franchise_score_goal_and_timing(server):
    """The franchise score goal: a plan for each year and the best one picked, or a year you pick;
    every trade says when to make it; the plan page and saved plan get timing too."""
    best = _post(server, "/api/plan/propose", {"goal": "franchise"})
    assert best["goal"] == "franchise" and best["kind"] == "franchise" and best["resolved"] == f"franchise-{best['year_index']}"
    assert [c["y"] for c in best["choices"]] == [0, 1, 2, 3] and sum(c["chosen"] for c in best["choices"]) == 1
    chosen = next(c for c in best["choices"] if c["chosen"])
    assert [best["start"]["score"], best["end"]["score"]] == chosen["score"] and best["best_why"]
    one = _post(server, "/api/plan/propose", {"goal": "franchise-2"})
    assert one["kind"] == "franchise" and one["year_index"] == 2 and one["end"]["score"] >= one["start"]["score"]
    assert one["start"]["odds"] is None and len(one["franchise_path"]["score"][0]) == 4
    for R in (best, one):
        for t in R["trades"]:
            assert t["goal_score"][1] >= t["goal_score"][0] - 1 and t["when"]["label"] and "notes" in t["when"]
            assert all(a.get("when") for a in t["alts"])
        assert sorted(n for g in R["schedule"] for n in g["trades"]) == list(range(1, len(R["trades"]) + 1))
    if not one["trades"]:
        return
    P = _post(server, "/api/plan", {"trades": one["refs"], "goal": "franchise-2"})
    assert [w and w["type"] for w in P["timing"]["trades"]] == [t["when"]["type"] for t in one["trades"]]
    trades = [{**ref, "status": "todo"} for ref in one["refs"]]
    saved = _post(server, "/api/plan/saved", {"trades": trades, "goal": "franchise-2"}, method="PUT")
    assert saved["plan"]["goal"] == "franchise-2" and all(t.get("when", {}).get("label") for t in saved["plan"]["trades"])
    _post(server, "/api/plan/saved", {"trades": [], "goal": None}, method="PUT")


def test_saved_plan_round_trip(server):
    """The plan and its settings live on the server; trades are checked against the league."""
    with urllib.request.urlopen(f"{server}/api/plan/propose?goal=1", timeout=900) as r:
        out = json.loads(r.read())
    trades = [{**ref, "status": "todo", "acc": t["acceptance"], "manager": t["manager"],
               "names": {f"{a['kind']}:{a['id']}": a["name"] for a in t["give"] + t["get"]}} for ref, t in zip(out["refs"], out["trades"])]
    saved = _post(server, "/api/plan/saved", {"trades": trades, "goal": "1"}, method="PUT")
    assert saved["plan"]["goal"] == "1" and [t["status"] for t in saved["plan"]["trades"]] == ["todo"] * len(trades)
    assert all(not t.get("stale") for t in saved["plan"]["trades"])  # nothing has moved yet
    with pytest.raises(urllib.error.HTTPError):
        _post(server, "/api/plan/saved", {"trades": [{**trades[0], "status": "maybe"}]} if trades else {"trades": [], "goal": "x"}, method="PUT")
    S = _post(server, "/api/plan/settings", {"keep": ["player:1"], "sell": ["player:1"], "max_trades": 9, "deep": True}, method="PUT")
    assert S["settings"]["keep"] == ["player:1"] and S["settings"]["sell"] == [] and S["settings"]["max_trades"] == 6 and S["settings"]["deep"]
    with urllib.request.urlopen(f"{server}/api/plan/saved", timeout=300) as r:
        again = json.loads(r.read())
    assert again["settings"] == S["settings"] and len(again["plan"]["trades"]) == len(trades)
    _post(server, "/api/plan/settings", {}, method="PUT")
    _post(server, "/api/plan/saved", {"trades": [], "goal": None}, method="PUT")


@pytest.mark.parametrize("path", ["static/manifest.json", "static/icon-192.png", "static/apple-touch-icon.png", "static/logo.svg",
                                  "static/shell.js", "static/fonts/inter-latin-wght-normal.woff2"])
def test_phone_install_files(server, path):
    with urllib.request.urlopen(f"{server}/{path}", timeout=60) as r:
        assert r.status == 200


def _dom(browser, url):
    out = subprocess.run([browser, "--headless=new", "--disable-gpu", "--virtual-time-budget=20000", "--dump-dom", url],
                         capture_output=True, text=True, encoding="utf-8", timeout=180)
    return out.stdout


def test_recap_trade_graphic(server):
    """A recap week with a trade draws it as a graphic: both sides, what each got, and the split."""
    with urllib.request.urlopen(f"{server}/api/overview", timeout=600) as r:
        season = str(json.loads(r.read())["league"]["season"])
    with urllib.request.urlopen(f"{server}/api/recap", timeout=600) as r:
        weeks = json.loads(r.read())["weeks"]
    with urllib.request.urlopen(f"{server}/api/trade-review", timeout=600) as r:
        week = next((t["week"] for t in json.loads(r.read())["trades"] if str(t["season"]) == season and t["week"] in weeks and not t["undone"]), None)
    if week is None:
        pytest.skip("no trade in a completed week this season")
    with urllib.request.urlopen(f"{server}/api/recap?week={week}", timeout=600) as r:
        R = json.loads(r.read())
    t = R["trades"][0]
    assert len(t["sides"]) >= 2 and all("received" in s and "value" in s for s in t["sides"])
    assert all(a.get("label") and a.get("orig") for s in t["sides"] for a in s["received"] if a["kind"] == "pick")
    browser = _browser()
    if not browser:
        pytest.skip("no Edge/Chrome found")
    dom = _dom(browser, f"{server}/#/recap/{week}")
    assert 'class="tg"' in dom and 'class="tg-bar"' in dom and "tg-side" in dom, "the recap's trade graphic didn't render"
    assert "data-js-error" not in dom


@pytest.mark.parametrize("route", list(ROUTES) + ["player"])
def test_page(server, route):
    browser = _browser()
    if not browser:
        pytest.skip("no Edge/Chrome found")
    if route == "player":
        with urllib.request.urlopen(f"{server}/api/players", timeout=600) as r:
            route, marker = f"#/player/{json.loads(r.read())[0]['id']}", "Sell timing"
    else:
        marker = ROUTES[route]
    dom = _dom(browser, f"{server}/{route}")
    assert marker in dom, f"{route}: page didn't render (missing '{marker}')"
    if route.startswith("#/player/"):
        assert "Game log" in dom, f"{route}: the season stats card didn't load"
        assert 'id="pl-contract"' in dom, f"{route}: no contract card"
        assert 'class="jr-moves"' in dom or "No moves in this league" in dom, f"{route}: the history card didn't load"
        with urllib.request.urlopen(f"{server}/api/player/{route.split('/')[-1]}", timeout=300) as r:
            if json.loads(r.read()).get("draft"):
                assert 'id="pl-draft"' in dom and 'id="dc-chart"' in dom, f"{route}: no draft capital card"
    if route == "#/wrapped":
        assert 'class="tg-grid"' in dom or "No trades this season" in dom, f"{route}: the season's trades aren't drawn"
    for bit in SHAPE.get(route, ()):
        assert bit in dom, f"{route}: the page's layout is missing '{bit}'"
    for late in LATE.get(route, ()):
        assert late in dom, f"{route}: a card that loads after the page didn't render (missing '{late}')"
    assert "data-js-error" not in dom, f"{route}: JavaScript error"
    assert "Not found." not in dom
    assert 'aria-current="true"' in dom or route == "#/settings", f"{route}: no section highlighted in the nav"
    if route != "#/settings":
        assert 'aria-current="page"' in dom, f"{route}: no tab highlighted under the section"
    if route.split("/")[1] in ("", "matchup", "lineup", "calendar", "partners", "deadline", "buylow", "breakouts", "secondhalf",
                               "rankings", "season", "future", "recap", "wrapped", "history", "offers", "prices", "draftprep", "draftday"):
        assert 'class="modes"' in dom, f"{route}: the tab's views (pill bar) are missing"
    if route.startswith(("#/team/", "#/drafts/", "#/waivers/", "#/player/")):
        assert 'class="crumbs"' in dom or 'class="mgr-head"' in dom, f"{route}: no breadcrumbs"


def test_share_snapshot(tmp_path):
    """The shared snapshot (python -m app.share) builds from the data, and its pages render with no
    server, from a subfolder: no JavaScript errors or missing files, no private data, the home
    address opens the weekly recap, and a page it leaves out says so."""
    browser = _browser()
    if not browser:
        pytest.skip("no Edge or Chrome found")
    site = tmp_path / "site"
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    out = subprocess.run([sys.executable, "-m", "app.share", "--out", str(site), "--no-photos"], cwd=ROOT, env=env,
                         capture_output=True, text=True, encoding="utf-8", timeout=1200)
    assert out.returncode == 0, out.stdout[-2000:] + out.stderr[-2000:]
    ov = json.loads((site / "data" / "overview.json").read_text(encoding="utf-8"))
    assert ov["me"] is None and not any(t["is_me"] for t in ov["teams"]) and ov["config"]["username"] == ""
    assert not (site / "data" / "plan.saved.json").exists() and not (site / "data" / "offers.json").exists()
    boot = json.loads((site / "index.html").read_text(encoding="utf-8").split("window.STATIC_SITE = ")[1].split(";</script>")[0])
    assert "#/recap" in boot["pages"] and "#/partners" not in boot["pages"] and boot["players"]
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    log = open(tmp_path / "http.log", "w")
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(tmp_path)],
                           stdout=log, stderr=subprocess.STDOUT)
    base = f"http://127.0.0.1:{port}/site/"
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(base, timeout=2).read()
                break
            except Exception:
                time.sleep(0.2)
        pages = {"#/": ("#/recap", ">Scoreboard</h2>"), "#/rankings": ("#/rankings", "Franchise rankings"),
                 "#/team/1/trading": ("#/team/1/trading", "Manager profile"), "#/wrapped": ("#/wrapped", "<h1>Season wrapped"),
                 "#/history": ("#/history", 'class="tr-row'), "#/players": ("#/players", "Rostered players"),
                 f"#/player/{boot['players'][0]}": (f"#/player/{boot['players'][0]}", 'class="pl-id"'),
                 "#/partners": ("#/partners", "Not in this snapshot")}
        for route, (page, marker) in pages.items():
            dom = _dom(browser, base + route)
            assert f'data-page="{page}"' in dom, f"{route}: didn't land on {page}"
            assert marker in dom, f"{route}: page didn't render (missing '{marker}')"
            assert "data-js-error" not in dom and "load-error" not in dom, f"{route}: error"
            assert "isn't in the shared snapshot" not in dom, f"{route}: a card's data is missing from the snapshot"
            assert 'class="static-site"' in dom, f"{route}: not in snapshot mode"
    finally:
        srv.terminate()
        srv.wait(10)
        log.close()
    missing = [line for line in (tmp_path / "http.log").read_text().splitlines() if '" 404 ' in line]
    assert not missing, f"files missing from the snapshot: {missing[:5]}"
