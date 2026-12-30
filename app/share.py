"""Build a read-only copy of the app that needs no server, to publish for friends to browse.

    .\\share.ps1                 (or: python -m app.share)

It writes a folder (site/ by default). Upload the folder to any static host, such as
Cloudflare Pages, Netlify or GitHub Pages. The folder holds the app's pages and each league-wide
page's data as it is right now: rankings, season odds, recaps, Wrapped, the record book, trade
history and trees, drafts, pickups, managers and player pages, with photos.

What it leaves out, so league mates can't see your hand:
  - Your notes, value overrides, team-window overrides, offer log, trade plans and to-dos. The
    snapshot is built from a copy of data/ without them, so they aren't in it at all.
  - The pages built around your own team: Home, matchup, lineup, calendar, offseason, roster
    room, find trades, sell list, evaluate, plan, draft prep, draft day, offer log, track record
    and free agents.
  - Your point of view: no team is "you", so every visitor sees the league the same way.
    --as-me keeps your team as "you" (highlighted, "(you)" labels).
  - Scouting pages anyone could use against you: breakouts, buy low, second half.
    --tools adds them.

Anything that changes data (saving, refreshing, the trade tools) isn't there; the copy is a
snapshot, so build it again to update it.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
MARK = ".front-office-share"  # marks a folder this script made, so a rebuild may clear it

# League-wide pages, shared by default. Deep pages under them (a manager, a player, a week's
# recap, a season's Wrapped, a trade tree) come along.
PAGES = ["#/rankings", "#/season", "#/future", "#/team", "#/recap", "#/wrapped", "#/records", "#/history",
         "#/prices", "#/drafts", "#/waivers", "#/players", "#/hitrates"]
TOOLS = ["#/breakouts", "#/buylow", "#/secondhalf"]  # --tools
MINE = ["#/pickups"]  # --as-me --tools: built around your roster, so only from your point of view

# Endpoints each page loads (the frontend's api() calls), fetched once each. The first is the
# page itself; the rest are cards that load after it (the page still works without them).
ENDPOINTS = {
    "#/rankings": ["/api/rankings"], "#/season": ["/api/season"], "#/future": ["/api/future"],
    "#/team": ["/api/drafts"], "#/records": ["/api/records"], "#/history": ["/api/trade-review"],
    "#/prices": ["/api/league-prices", "/api/calculators"], "#/drafts": ["/api/drafts"], "#/waivers": ["/api/waivers"],
    "#/players": ["/api/players"], "#/hitrates": ["/api/rookie-hits"], "#/breakouts": ["/api/breakouts", "/api/backtest"],
    "#/buylow": ["/api/buylow", "/api/checks"], "#/secondhalf": ["/api/secondhalf"], "#/pickups": ["/api/pickups"],
    "#/recap": ["/api/recap"], "#/wrapped": ["/api/wrapped"],
}
PLAYER_KEYS = ("id", "player_id", "pid", "became_id", "sleeper_id", "drafted")  # fields that hold a player's Sleeper id


def key(path: str) -> str:
    """The snapshot file for an API address: /api/recap?week=3 -> recap_week-3, /api/player/4046/stats
    -> player.4046.stats. static/app.js has the same function (staticKey); keep them in step."""
    base, _, q = path.removeprefix("/api/").partition("?")
    parts = [unquote(base).replace("/", ".")]
    parts += [unquote(x).replace("=", "-", 1) for x in sorted(x for x in q.split("&") if x)]
    return re.sub(r"[^A-Za-z0-9_.-]", "", "_".join(parts))


def _player_ids(obj, out: set):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in PLAYER_KEYS and isinstance(v, str):
                out.add(v)
            else:
                _player_ids(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _player_ids(v, out)


def _working_copy(src: Path, as_me: bool) -> Path:
    """A throwaway copy of data/ holding only what the snapshot may show: the downloaded cache and
    the league settings. Notes, overrides, offers, plans and to-dos stay behind."""
    work = Path(tempfile.mkdtemp(prefix="front-office-share-"))
    shutil.copytree(src / "cache", work / "cache", ignore=shutil.ignore_patterns("*.tmp"))
    cfg = json.loads((src / "config.json").read_text(encoding="utf-8")) if (src / "config.json").exists() else {}
    lid = str(cfg.get("league_id") or "")
    prof = (cfg.get("profiles") or {}).get(lid, {})
    cfg.update({"auto_refresh_minutes": 0, "profiles": {lid: {"name": prof.get("name")}} if lid else {}})
    if not as_me:
        cfg.update({"username": "\u2014nobody\u2014", "my_strategy": "auto"})  # matches no manager
    (work / "config.json").write_text(json.dumps(cfg), encoding="utf-8")
    return work


def _prepare_out(out: Path):
    if out.exists() and any(out.iterdir()):
        if not (out / MARK).exists():
            sys.exit(f"{out} already has files that this script didn't make. Pick another folder with --out.")
        shutil.rmtree(out)
    (out / "data").mkdir(parents=True)
    (out / "img").mkdir()
    (out / MARK).write_text("Made by python -m app.share. Rebuilding clears this folder.\n", encoding="utf-8")


def _copy_app(out: Path, site: dict):
    """The app's files with addresses made relative (so the site works in any folder), and the
    snapshot's settings in index.html."""
    static = ROOT / "static"
    for f in static.iterdir():
        if f.is_dir():
            shutil.copytree(f, out / f.name)
        elif f.name not in ("index.html", "manifest.json", "styles.css"):
            shutil.copy2(f, out / f.name)
    css = (static / "styles.css").read_text(encoding="utf-8").replace('url("/static/', 'url("')
    (out / "styles.css").write_text(css, encoding="utf-8")
    man = json.loads((static / "manifest.json").read_text(encoding="utf-8"))
    man.update({"start_url": "./", "scope": "./", "description": f"{site['league']}: a snapshot from Front Office"})
    for i in man.get("icons", []):
        i["src"] = i["src"].removeprefix("/static/")
    (out / "manifest.json").write_text(json.dumps(man, indent=2), encoding="utf-8")
    html = (static / "index.html").read_text(encoding="utf-8").replace('"/static/', '"')
    html = html.replace("<title>Front Office</title>", f"<title>{_esc(site['league'])} · Front Office</title>\n"
                        '  <meta name="robots" content="noindex, nofollow">')
    boot = f"<script>window.STATIC_SITE = {json.dumps(site, separators=(',', ':'))};</script>\n  "
    html = html.replace('<script src="charts.js">', boot + '<script src="charts.js">', 1)
    (out / "index.html").write_text(html, encoding="utf-8")
    (out / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")
    # With a 404.html, Cloudflare Pages and Netlify answer a missing file with a 404 (without one,
    # Pages serves index.html instead).
    (out / "404.html").write_text('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex">'
                                  f'<title>Not found</title><p>Not in this snapshot. <a href="./">Open {_esc(site["league"])}</a></p>\n',
                                  encoding="utf-8")
    # Cloudflare Pages and Netlify read _headers: the snapshot's data never changes under a
    # build, but a new build should show up on the next visit.
    (out / "_headers").write_text("/*\n  X-Robots-Tag: noindex\n  Cache-Control: public, max-age=300\n/img/*\n  Cache-Control: public, max-age=604800\n",
                                  encoding="utf-8")


def _esc(s) -> str:
    return str(s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def build(out: Path, as_me=False, tools=False, photos=True, home="#/recap", log=print) -> dict:
    src = Path(os.environ.get("DTH_DATA_DIR") or ROOT / "data")
    if not (src / "cache").exists():
        sys.exit(f"No data in {src}. Start the app once (.\\run.ps1) so it downloads the league, then try again.")
    t0 = time.time()
    work = _working_copy(src, as_me)
    os.environ["DTH_DATA_DIR"] = str(work)  # before the app is imported: its config reads this once
    try:
        import warnings
        warnings.filterwarnings("ignore", message=".*httpx2.*")  # Starlette's test client still works with httpx
        from fastapi.testclient import TestClient
        from . import headshots, main
        client = TestClient(main.app)  # in-process; no startup events, so no background refresher
        el = lambda: f"({time.time() - t0:.0f}s)"
        log("Building the league from the cached data...")
        lg = main.league()
        log(f"League built {el()}")
        pages = PAGES + (TOOLS if tools else []) + (MINE if tools and as_me else [])
        _prepare_out(out)
        saved: dict[str, object] = {}
        failed: list[str] = []

        def get(path: str, required=False):
            k = key(path)
            if k in saved:
                return saved[k]
            r = client.get(path)
            if r.status_code != 200:
                failed.append(f"{path} ({r.status_code})")
                if required:
                    raise RuntimeError(f"{path} failed: {r.text[:300]}")
                return None
            data = r.json()
            if path.startswith("/api/scout"):  # no trade advice against them, no logged offers
                data.update({"gaps": None, "offers": []})
            saved[k] = data
            (out / "data" / f"{k}.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
            return data

        ov = get("/api/overview", required=True)
        ov["config"] = {"league_id": ov["config"].get("league_id"), "username": ""}  # settings stay private
        (out / "data" / f"{key('/api/overview')}.json").write_text(json.dumps(ov, separators=(",", ":")), encoding="utf-8")
        ok_pages = []
        for p in pages:
            first, *extra = ENDPOINTS[p]
            if get(first) is None:
                log(f"  left out {p}: its data didn't load")
                continue
            ok_pages.append(p)
            for e in extra:
                get(e)
        rids = [t["roster_id"] for t in ov["teams"]]
        if "#/team" in ok_pages:
            for rid in rids:
                get(f"/api/team/{rid}")
                get(f"/api/scout?b={rid}")
        if "#/recap" in ok_pages:
            for w in saved[key("/api/recap")].get("weeks") or []:
                get(f"/api/recap?week={w}")
        if "#/wrapped" in ok_pages:
            for s in saved[key("/api/wrapped")].get("seasons") or []:
                get(f"/api/wrapped/{s['season']}")
        trees = []
        if "#/history" in ok_pages:
            for t in saved[key("/api/trade-review")].get("trades") or []:
                if t.get("id") and get(f"/api/trade-tree/{t['id']}") is not None:
                    trees.append(str(t["id"]))

        ids: set[str] = set()
        for data in list(saved.values()):
            _player_ids(data, ids)
        ids = sorted(i for i in ids if i in lg.players_db)
        log(f"League pages saved {el()}. Player pages: {len(ids)}...")
        players = []
        for n, pid in enumerate(ids, 1):
            if get(f"/api/player/{pid}") is not None:
                players.append(pid)
                get(f"/api/player/{pid}/history")
                get(f"/api/player/{pid}/stats")
                get(f"/api/player/{pid}/card")
            if n % 250 == 0:
                log(f"  {n} of {len(ids)}")

        n_photos, no_photo = 0, []
        if photos:
            log(f"Player pages saved {el()}. Photos...")
            digits = [p for p in players if p.isdigit()]

            def photo(pid):
                f = headshots.path(pid)
                if f:
                    shutil.copy2(f, out / "img" / f"{pid}.jpg")
                return bool(f)
            with ThreadPoolExecutor(8) as ex:
                have = list(ex.map(photo, digits))
            n_photos = sum(have)
            no_photo = [p for p, h in zip(digits, have) if not h]

        site = {"built": dt.datetime.now().isoformat(timespec="minutes"), "league": ov["league"]["name"],
                "season": ov["league"]["season"], "pages": ok_pages, "home": home if home in ok_pages else ok_pages[0],
                "players": players, "trees": trees, "photos": photos, "no_photo": no_photo, "you": bool(as_me and ov.get("me") is not None)}
        _copy_app(out, site)
        size = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
        files = sum(1 for f in out.rglob("*") if f.is_file())
        summary = {"out": str(out), "pages": ok_pages, "players": len(players), "photos": n_photos, "files": files,
                   "mb": round(size / 1e6, 1), "seconds": round(time.time() - t0), "failed": failed}
        return summary
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build a read-only snapshot of the app to publish (no server needed).")
    ap.add_argument("--out", default=str(ROOT / "site"), help="folder to write (default: site/)")
    ap.add_argument("--as-me", action="store_true", help="keep your team as 'you' (highlighted) instead of a neutral view")
    ap.add_argument("--tools", action="store_true", help="also share the scouting pages: breakouts, buy low, second half")
    ap.add_argument("--no-photos", action="store_true", help="leave out player photos (smaller; initials instead)")
    ap.add_argument("--home", default="#/recap", help="the page the site opens on (default: #/recap)")
    a = ap.parse_args(argv)
    s = build(Path(a.out).resolve(), as_me=a.as_me, tools=a.tools, photos=not a.no_photos, home=a.home)
    print(f"\nDone in {s['seconds']}s: {s['files']} files, {s['mb']} MB in {s['out']}")
    print(f"Pages: {', '.join(s['pages'])}")
    print(f"Player pages: {s['players']}, photos: {s['photos']}")
    if s["failed"]:
        print(f"{len(s['failed'])} requests failed (those parts show as not in the snapshot): {', '.join(s['failed'][:12])}"
              + (" ..." if len(s["failed"]) > 12 else ""))
    print(f"\nTo look at it here: .\\share.ps1 -Preview, or python -m http.server 8010 --directory \"{s['out']}\" and open http://127.0.0.1:8010")
    print("To publish: upload the folder to Cloudflare Pages, Netlify or GitHub Pages (README: Share a snapshot).")


if __name__ == "__main__":
    main()
