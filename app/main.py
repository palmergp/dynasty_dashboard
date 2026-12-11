"""FastAPI app: JSON API + static single-page UI. Run with `run.ps1` or
`.venv\\Scripts\\python -m uvicorn app.main:app --reload`."""
from __future__ import annotations

import datetime as dt
import json
import socket
import threading
import time

import segno
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import (agenda, buylow, calcfit, checks, config, counter, deadline, draftday, draftprep, drafts, feed, future, health, lineup, live, market,
               goalplan, headshots, journey, offers, offseason, opportunity, pickhistory, pickups, pitch, plan, playerstats, rankings, recap, records, retro, rookieclass, rookies, roster, season, seasonal,
               secondhalf, sleeper, store, suggest, target, timing, track, trade, tradetree, waivers, wrapped)
from .config import ROOT
from .league import League
from .values import SOURCE_LABELS

app = FastAPI(title="Front Office")
app.add_middleware(GZipMiddleware, minimum_size=1000)  # JSON shrinks ~10x: much faster pages on phones
_lock = threading.Lock()
_state: dict = {"league": None, "built": 0.0}
_STARTED = time.time()  # when this server process started, to spot server code changed since


def league(force: bool = False) -> League:
    with _lock:
        if force or _state["league"] is None:
            _state["league"] = League(config.load(), force=force)
            _state["built"] = time.time()
            _remember_name(_state["league"])
            _snapshot(_state["league"])
        return _state["league"]


def _snapshot(lg):
    """This week's track-record snapshot (once a week; a no-op the rest of the time)."""
    try:
        track.snapshot(lg)
    except Exception as e:  # never block a build over it
        print(f"track snapshot failed: {e}")


def _remember_name(lg):
    """Label the league's saved profile with its name (shown in Settings › Saved leagues)."""
    cfg = config.load()
    lid = str(cfg["league_id"])
    prof = cfg["profiles"].get(lid, {})
    if prof.get("name") != lg.info.get("name") or not all(k in prof for k in config.PROFILE_KEYS):
        config.save({"profiles": {**cfg["profiles"], lid: {**prof, "name": lg.info.get("name")}}})


def _auto_refresh():
    """Rebuild every few minutes. Cached data is only re-downloaded once its normal time-to-live
    has passed (live Sleeper data: 15 minutes), so this is cheap."""
    while True:
        minutes = config.load().get("auto_refresh_minutes") or 0
        time.sleep(max(minutes, 1) * 60)
        if minutes and _state["league"] is not None:
            try:
                _rebuild()
            except Exception as e:  # keep serving the last good build
                print(f"auto-refresh failed: {e}")


@app.on_event("startup")
def _start_refresher():
    threading.Thread(target=_auto_refresh, daemon=True).start()


def _rebuild():
    """Rebuild from cache after a user edit (notes, overrides, settings). Fast: no network."""
    with _lock:
        _state["league"] = League(config.load())
        _state["built"] = time.time()
    _snapshot(_state["league"])


def _clean(obj):
    if isinstance(obj, dict):
        return {k: _clean(v) for k, v in obj.items() if not k.startswith("_")}
    if isinstance(obj, (list, tuple)):
        return [_clean(v) for v in obj]
    if isinstance(obj, set):
        return sorted(obj)
    return obj


def _team_summary(lg, t):
    keys = ("roster_id", "owner_id", "manager", "team_name", "avatar", "wins", "losses", "ties", "fpts",
            "window", "window_source", "contend_score", "starter_redraft", "dynasty_total", "pick_total",
            "avg_age_weighted", "needs", "surplus", "need_now", "need_future", "depth_z",
            "franchise_value", "franchise_score", "franchise_rank")
    out = {k: t.get(k) for k in keys}
    tend = lg.tendencies.get(t["owner_id"]) or {}
    out["tags"] = tend.get("tags", [])
    out["n_trades"] = tend.get("n_trades", 0)
    out["is_me"] = lg.me is not None and t["roster_id"] == lg.me["roster_id"]
    return out


@app.get("/api/overview")
def overview():
    lg = league()
    return _clean({
        "league": {"name": lg.info.get("name"), "season": lg.season, "teams": len(lg.teams),
                   "superflex": lg.superflex, "slots": lg.slots, "weeks_played": lg.weeks_played,
                   "pick_seasons": lg.pick_seasons, "ppr": (lg.info.get("scoring_settings") or {}).get("rec"),
                   "history": lg.history},
        "me": lg.me["roster_id"] if lg.me else None,
        "teams": [_team_summary(lg, t) for t in lg.team_list()],
        "sources": {s: {"label": SOURCE_LABELS[s], "players": len(v), "weight": lg.values.weights.get(s)}
                    for s, v in lg.values.by_source.items()},
        "source_errors": lg.values.errors,
        "built": _state["built"],
        "config": lg.cfg,
    })


@app.get("/api/team/{rid}")
def team(rid: int):
    lg = league()
    t = lg.teams.get(rid)
    if not t:
        raise HTTPException(404, "No such team")
    out = _team_summary(lg, t)
    out.update({k: t[k] for k in ("players", "picks", "starters", "sell_candidates", "pos_now", "pos_future")})
    out["tendencies"] = lg.tendencies.get(t["owner_id"]) or {}
    out["manager_note"] = lg.user_data["manager_notes"].get(t["owner_id"] or "", "")
    out["trades"] = [x for x in lg.parsed_trades if any(s["user_id"] == t["owner_id"] for s in x["sides"])]
    return _clean(out)


@app.get("/api/players")
def players():
    lg = league()
    rows = []
    for t in lg.teams.values():
        for a in t["players"]:
            o = a.get("age_outlook")
            rows.append({**a, "owner": t["manager"], "owner_rid": t["roster_id"],
                         "age_outlook": {"verdict": o["verdict"], "y1_pct": o["y1_pct"]} if o else None})
    rows.sort(key=lambda a: -a["value"])
    return _clean(rows)


@app.get("/api/player/{pid}")
def player(pid: str):
    lg = league()
    if pid not in lg.players_db:
        raise HTTPException(404, "No such player")
    from .league import capital_note, player_notes
    owner = next((t for t in lg.teams.values() for a in t["players"] if a["id"] == pid), None)
    a = next((x for x in owner["players"] if x["id"] == pid), None) if owner else lg.annotate(lg.player_asset(pid))
    if not owner:
        a["notes"] = player_notes(a, lg)
    draft = rookies.player_draft(lg, pid)
    pr = ((lg.rookies or {}).get("prospects") or {}).get(pid)
    if draft and pr:  # the draft card says it, with more
        a = {**a, "notes": [n for n in a.get("notes") or [] if n != capital_note(pr)]}
    A = lg.aging
    hist = A["hist"]
    series = hist["values"].get(pid) or [None] * len(hist["dates"])
    return _clean({
        "contract": _contract(lg, pid, a),
        "player": a, "owner": owner["manager"] if owner else None, "owner_rid": owner["roster_id"] if owner else None,
        "is_mine": bool(owner and lg.me and owner["roster_id"] == lg.me["roster_id"]),
        "dates": hist["dates"], "history": [round(v) if v is not None else None for v in series],
        "outlook": a.get("age_outlook"), "draft": draft,
        "curve": [{"age": age, "ratio": r["ratio"], "n": r["n"]} for age, r in sorted((A["curve"].get(a["pos"]) or {}).items())],
    })


def _contract(lg, pid: str, a: dict) -> dict | None:
    """His contract from OverTheCap (via the breakout model's copy), or None when there's none on file."""
    g = (lg.opportunity.get("_gsis") or {}).get(pid)
    c = (lg.opportunity.get("_contracts") or {}).get(g) if g else None
    if not c:
        return None
    o = lg.opportunity["players"].get(pid) or {}
    return opportunity.contract_view(c, lg.season, a.get("years_exp"), o.get("contract"))


@app.get("/api/headshot/{pid}")
def headshot(pid: str):
    """A player's photo (Sleeper's headshot, kept on this server). 404 when he has none; pages
    show his initials then."""
    f = headshots.path(pid)
    if not f:
        raise HTTPException(404, "No photo", headers={"Cache-Control": "public, max-age=86400"})
    return FileResponse(f, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=604800"})


@app.get("/api/player/{pid}/history")
def player_history(pid: str):
    """Every move he's made in this league: drafted, traded, claimed, picked up, dropped."""
    lg = league()
    if pid not in lg.players_db:
        raise HTTPException(404, "No such player")
    return _clean(journey.player(lg, pid))


@app.get("/api/player/{pid}/stats")
def player_stats(pid: str):
    """His game log and season totals (this season, or last until week 1 is done)."""
    lg = league()
    if pid not in lg.players_db:
        raise HTTPException(404, "No such player")
    S = _memo("season-stats", lg, lambda: playerstats.build(lg, playerstats.stats_season(lg)))
    return _clean(playerstats.player(lg, pid, S) or {"season": S["season"], "games": None})


_card_lock = threading.Lock()  # the first card after a rebuild downloads; later ones wait and reuse it


@app.get("/api/player/{pid}/card")
def player_card(pid: str):
    """The hover card: who he is and where he's rostered, his last five weeks, and his last
    three seasons in this league's scoring."""
    lg = league()
    if pid not in lg.players_db:
        raise HTTPException(404, "No such player")
    owner = next((t for t in lg.teams.values() for a in t["players"] if a["id"] == pid), None)
    a = next((x for x in owner["players"] if x["id"] == pid), None) if owner else lg.player_asset(pid)
    with _card_lock:
        S = _memo("season-stats", lg, lambda: playerstats.build(lg, playerstats.stats_season(lg)))
        past = []
        for yr in (S["season"] - 1, S["season"] - 2):
            try:
                past.append((yr, _memo(f"card-season:{yr}", lg, lambda yr=yr: playerstats.seasons(lg, yr))))
            except Exception as e:  # an old season that won't download shouldn't sink the card
                print(f"season totals {yr} failed: {e}")
    end = ((lg.opportunity["players"].get(pid) or {}).get("contract") or {}).get("end")
    return _clean({
        **{k: a.get(k) for k in ("id", "name", "pos", "nfl_team", "age", "years_exp", "injury", "value")},
        "owner": owner["manager"] if owner else None, "owner_rid": owner["roster_id"] if owner else None,
        "mine": bool(owner and lg.me and owner["roster_id"] == lg.me["roster_id"]),
        "contract": None if end is None or end < lg.season else "contract year" if end == lg.season else f"signed through {end}",
        **playerstats.card(lg, pid, S, past),
    })


@app.get("/api/picks")
def picks():
    lg = league()
    rows = [{**p, "owner": t["manager"]} for t in lg.teams.values() for p in t["picks"]]
    rows.sort(key=lambda a: (a["season"], a["round"], -a["value"]))
    return _clean(rows)


class AssetRef(BaseModel):
    kind: str
    id: str


class TradeIn(BaseModel):
    a_rid: int
    a_gives: list[AssetRef]
    b_rid: int
    b_gives: list[AssetRef]


def _trade(body: TradeIn):
    """(league, A's assets, B's assets) for a proposed trade, validated."""
    lg = league()
    if body.a_rid not in lg.teams or body.b_rid not in lg.teams or body.a_rid == body.b_rid:
        raise HTTPException(400, "Pick two different teams")

    def resolve(refs, rid):
        out = []
        for r in refs:
            a = lg.asset(r.kind, r.id)
            if not a or a["roster_id"] != rid:
                raise HTTPException(400, f"Asset {r.id} is not on that roster")
            out.append(a)
        return out
    return lg, resolve(body.a_gives, body.a_rid), resolve(body.b_gives, body.b_rid)


@app.post("/api/evaluate")
def evaluate(body: TradeIn):
    lg, a_gives, b_gives = _trade(body)
    return _clean(trade.evaluate(lg, body.a_rid, a_gives, body.b_rid, b_gives))


class PlanTrade(BaseModel):
    b_rid: int
    a_gives: list[AssetRef]
    b_gives: list[AssetRef]


class PlanIn(BaseModel):
    trades: list[PlanTrade]
    goal: str | None = None  # the proposal goal the plan came from, for when to make each trade


@app.post("/api/plan")
def trade_plan(body: PlanIn):
    """Several of your trades together: conflicts, the combined effect on your team, and when to
    make each one."""
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    trades = [t.model_dump() for t in body.trades]
    R = plan.run(lg, trades)
    T = timing.for_refs(lg, trades, goalplan.goal_spec(body.goal))
    R["timing"] = T and {"trades": T["trades"], "schedule": T["schedule"], "locked": T["locked"]}
    return _clean(R)


@app.post("/api/plan/next")
def plan_next(body: PlanIn):
    """Trade suggestions assuming the plan's trades go through."""
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    return _clean(plan.next_trades(lg, [t.model_dump() for t in body.trades]))


class OfferIn(BaseModel):
    b_rid: int
    a_gives: list[AssetRef]   # what you'd send
    b_gives: list[AssetRef]   # what you'd get
    date: str                 # YYYY-MM-DD: the offer is valued on this day
    sent_by: str              # them | me
    outcome: str              # declined | countered | accepted | pending | withdrawn
    note: str = ""


class OfferUpdate(BaseModel):
    date: str | None = None
    sent_by: str | None = None
    outcome: str | None = None
    note: str | None = None


def _offers(lg):
    return _memo("offers", lg, lambda: _clean(offers.valued(lg)))


@app.get("/api/offers")
def offer_log():
    """Offers you've logged, valued on their dates and now."""
    lg = league()
    return {"offers": _offers(lg), "outcomes": offers.OUTCOMES, "weight": offers.OFFER_WEIGHT}


@app.get("/api/offers/assets")
def offer_assets():
    """Every player and pick an offer can name, wherever it is now (for logging past offers)."""
    lg = league()
    return _memo("offer-assets", lg, lambda: _clean(offers.catalog(lg)))


@app.post("/api/offers")
def offer_add(body: OfferIn):
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    them = lg.teams.get(body.b_rid)
    if not them or them is lg.me:
        raise HTTPException(400, "Pick the other team in the offer.")
    row = {"date": body.date, "user_id": them["owner_id"], "roster_id": body.b_rid, "sent_by": body.sent_by, "outcome": body.outcome,
           "my_gives": [a.model_dump() for a in body.a_gives], "my_gets": [a.model_dump() for a in body.b_gives], "note": body.note.strip()}
    try:
        out = offers.add(lg.cfg["league_id"], row)
    except ValueError as e:
        raise HTTPException(400, str(e))
    _rebuild()
    return {"ok": True, "offer": out}


@app.patch("/api/offers/{oid}")
def offer_update(oid: str, body: OfferUpdate):
    try:
        out = offers.update(league().cfg["league_id"], oid, body.model_dump())
    except KeyError:
        raise HTTPException(404, "No such offer")
    except ValueError as e:
        raise HTTPException(400, str(e))
    _rebuild()
    return {"ok": True, "offer": out}


@app.delete("/api/offers/{oid}")
def offer_delete(oid: str):
    if not offers.delete(league().cfg["league_id"], oid):
        raise HTTPException(404, "No such offer")
    _rebuild()
    return {"ok": True}


class PlanSettings(BaseModel):
    keep: list[str] = []      # "kind:id" of yours it never trades away
    sell: list[str] = []      # "kind:id" of yours you want moved
    skip: list[int] = []      # roster ids it doesn't trade with
    max_trades: int = goalplan.MAX_TRADES
    spend: float = goalplan.MAX_FRANCHISE_DROP
    deep: bool = False        # look ahead: slower, finds chains of trades


class ProposeIn(PlanSettings):
    goal: str = "1"
    prefix: list[PlanTrade] = []  # trades you've already picked, in order
    ban: list[PlanTrade] = []     # deals not to propose (turned down)


def _propose(lg, goal: str, raw: dict) -> dict:
    """A proposed plan for a goal and settings, cached per league build (a few dozen at most)."""
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    if goal not in goalplan.GOALS:
        raise HTTPException(400, f"goal must be one of {', '.join(goalplan.GOALS)}")
    O = goalplan.options(raw)
    cache = _memo("goalplans", lg, dict)
    key = (goal, json.dumps(O, sort_keys=True))
    if key not in cache:
        out = _clean(goalplan.propose(lg, goal, O))
        while len(cache) >= 32:
            cache.pop(next(iter(cache)))
        cache[key] = out
    return cache[key]


@app.get("/api/plan/propose")
def plan_propose(goal: str = "1"):
    """A sample plan: a few trades chosen to make you good in a target year (default settings)."""
    return _propose(league(), goal, {})


@app.post("/api/plan/propose")
def plan_propose_with(body: ProposeIn):
    """A plan with your settings: keep, sell, skip, trades, franchise to spend, look ahead, and
    trades you've already picked (prefix) or that were turned down (ban)."""
    return _propose(league(), body.goal, body.model_dump())


@app.post("/api/plan/compare")
def plan_compare(body: PlanSettings):
    """A plan for every goal with these settings, side by side (the franchise score at its best year)."""
    lg = league()
    rows = []
    for goal in goalplan.COMPARE:
        R = _propose(lg, goal, body.model_dump())
        h = R["year_index"]
        T, N, F = R.get("timeline"), R.get("now"), R["franchise_path"]
        value = R.get("kind") == "franchise"
        rows.append({"goal": goal, "kind": R.get("kind"), "resolved": R.get("resolved"), "label": R["label"], "year": R["year"], "year_index": h,
                     "trades": len(R["trades"]),
                     "rank": T["rank"] if T else [[R["start"]["rank"]], [R["end"]["rank"]]], "years": T["years"] if T else [R["year"]],
                     "odds": None if value else ([R["start"]["odds"], R["end"]["odds"]] if h else ([N["playoff_pct"][0], N["playoff_pct"][1]] if N else None)),
                     "strength": [R["start"]["strength"], R["end"]["strength"]], "franchise": R["franchise"]["score"],
                     "franchise_then": [F["score"][0][h], F["score"][1][h]], "seconds": R.get("seconds")})
    return {"rows": rows}


@app.get("/api/plan/saved")
def plan_saved():
    """Your saved trade plan (kept on the server, so every device sees it) and Propose a plan's
    settings. Trades still to do are checked against the league: done when they've happened,
    stale when something in them has moved."""
    lg = league()
    lid = lg.cfg["league_id"]
    data = store.load(lid)
    P = data.get("plan") or {}
    trades = P.get("trades") or []
    if lg.me and trades:
        trades, changed = plan.track(lg, trades)
        if changed:
            store.set_section(lid, "plan", {**P, "trades": [{k: v for k, v in t.items() if k not in ("stale", "when")} for t in trades]})
    if lg.me and trades:  # when to make the ones still to do
        todo = [i for i, t in enumerate(trades) if t.get("status", "todo") == "todo"]  # numbered as the page numbers them
        T = timing.for_refs(lg, [trades[i] for i in todo], goalplan.goal_spec(P.get("goal")))
        for i, w in zip(todo, (T or {}).get("trades") or []):
            if w:
                trades[i] = {**trades[i], "when": {k: w[k] for k in ("type", "label", "when", "date", "gain", "notes")}}
    S = goalplan.options(data.get("plan_settings"))
    return {"plan": {"trades": trades, "goal": P.get("goal"), "saved": P.get("saved")},
            "settings": {k: v for k, v in S.items() if k not in ("prefix", "ban")}}


class SavedTrade(PlanTrade):
    status: str = "todo"            # todo | done | declined
    at: str | None = None           # when it was done or declined
    acc: float | None = None        # their acceptance odds when it went into the plan
    names: dict[str, str] = {}      # "kind:id" -> name, for assets that later leave the league
    manager: str | None = None


class SavedPlan(BaseModel):
    trades: list[SavedTrade] = []
    goal: str | None = None         # the proposal goal it came from, if any


@app.put("/api/plan/saved")
def plan_save(body: SavedPlan):
    for t in body.trades:
        if t.status not in ("todo", "done", "declined"):
            raise HTTPException(400, "status must be todo, done or declined")
    if body.goal is not None and body.goal not in goalplan.GOALS:
        raise HTTPException(400, "Unknown goal")
    lid = league().cfg["league_id"]
    store.set_section(lid, "plan", {"trades": [t.model_dump() for t in body.trades], "goal": body.goal,
                                    "saved": dt.date.today().isoformat()})
    return plan_saved()


@app.put("/api/plan/settings")
def plan_settings(body: PlanSettings):
    S = goalplan.options(body.model_dump())
    store.set_section(league().cfg["league_id"], "plan_settings", {k: v for k, v in S.items() if k not in ("prefix", "ban")})
    return plan_saved()


@app.post("/api/trade-impact")
def trade_impact(body: TradeIn):
    """Both teams' playoff odds and projected draft slot before and after the trade."""
    lg, a_gives, b_gives = _trade(body)
    return _clean(season.trade_impact(lg, body.a_rid, a_gives, body.b_rid, b_gives) or {"teams": []})


@app.post("/api/pitch")
def trade_pitch(body: TradeIn):
    """A message to send with the offer, from Team A to Team B."""
    lg, a_gives, b_gives = _trade(body)
    if not a_gives or not b_gives:
        raise HTTPException(400, "Add assets to both sides first")
    return pitch.write(lg, trade.evaluate(lg, body.a_rid, a_gives, body.b_rid, b_gives))


@app.post("/api/counter")
def counter_offer(body: TradeIn):
    """Smallest changes that make a proposed trade work for both sides (from team A's side)."""
    lg = league()
    if body.a_rid not in lg.teams or body.b_rid not in lg.teams or body.a_rid == body.b_rid:
        raise HTTPException(400, "Pick two different teams")
    find = lambda refs, rid: [a for r in refs for a in [lg.asset(r.kind, r.id)] if a and a["roster_id"] == rid]
    res = counter.fix(lg, body.a_rid, find(body.a_gives, body.a_rid), body.b_rid, find(body.b_gives, body.b_rid))
    slim = lambda xs: [{"kind": a["kind"], "id": a["id"], "name": a["name"]} for a in xs]
    for o in res["options"]:
        o["a_gives"], o["b_gives"] = slim(o["a_gives"]), slim(o["b_gives"])
    return _clean(res)


@app.get("/api/suggestions")
def suggestions(partner: int | None = None, limit: int = 4):
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    if partner is not None:
        out = suggest.for_partner(lg, partner, limit)
        groups = [(partner, out)]
    else:
        out = suggest.partners(lg, min(limit, 3))
        groups = [(p["roster_id"], p["suggestions"]) for p in out]
    try:
        track.log_suggestions(lg, groups)
    except Exception as e:  # the log is a record only
        print(f"suggestion log failed: {e}")
    return _clean(out)


@app.get("/api/drafts")
def draft_report():
    lg = league()
    memo = _state.get("drafts")
    if not memo or memo[0] is not lg:
        memo = (lg, _clean(drafts.analyze(lg)))
        _state["drafts"] = memo
    return {**memo[1], "me": lg.me["roster_id"] if lg.me else None, "me_user": lg.me["owner_id"] if lg.me else None}


@app.get("/api/rankings")
def rankings_report():
    lg = league()
    memo = _state.get("rankings")
    if not memo or memo[0] is not lg:
        memo = (lg, _clean(rankings.analyze(lg)))
        _state["rankings"] = memo
    return {**memo[1], "me": lg.me["roster_id"] if lg.me else None}


@app.get("/api/waivers")
def waiver_report():
    lg = league()
    memo = _state.get("waivers")
    if not memo or memo[0] is not lg:
        memo = (lg, _clean(waivers.analyze(lg)))
        _state["waivers"] = memo
    return {**memo[1], "me": lg.me["roster_id"] if lg.me else None}


def _memo(name, lg, fn):
    memo = _state.get(name)
    if not memo or memo[0] is not lg:
        memo = (lg, fn())
        _state[name] = memo
    return memo[1]


@app.get("/api/pickups")
def pickup_report():
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    w = _memo("waivers", lg, lambda: _clean(waivers.analyze(lg)))

    def build():
        try:  # last week's box scores, for the free agents who just scored big
            S = _memo("season-stats", lg, lambda: playerstats.build(lg, playerstats.stats_season(lg)))
        except Exception as e:
            print(f"season stats failed: {e}")
            S = None
        return _clean(pickups.suggest(lg, w, S if S and S["season"] == lg.season else None))
    out = _memo("pickups", lg, build)
    return {**out, "error": lg.opportunity_error}


@app.get("/api/breakouts")
def breakout_report():
    lg = league()

    def build():
        owner = {a["id"]: t for t in lg.teams.values() for a in t["players"]}
        rows = []
        for pid, o in lg.opportunity["players"].items():
            t = owner.get(pid)
            a = next((x for x in t["players"] if x["id"] == pid), None) if t else lg.annotate(lg.player_asset(pid))
            if o["breakout"] < 5 and a["value"] < 300:
                continue
            rows.append({**a, "owner_rid": t["roster_id"] if t else None, "owner": t["manager"] if t else None,
                         "owner_window": t["window"] if t else None})
        rows.sort(key=lambda r: -r["breakout"])
        return _clean({
            "season": lg.season, "role_season": lg.opportunity["role_season"], "weeks": lg.opportunity["weeks"],
            "players": rows[:400], "shakeups": opportunity.shakeups(lg),
        })
    return {**_memo("breakouts", lg, build), "me": lg.me["roster_id"] if lg.me else None, "error": lg.opportunity_error}


@app.get("/api/backtest")
def backtest_report():
    """Separate from /api/breakouts: the first run downloads several seasons of history."""
    lg = league()
    return _memo("backtest", lg, lambda: _clean(opportunity.backtest_report(lg)))


def _season(lg):
    return lg.sim or _memo("season", lg, lambda: season.simulate(lg))


@app.get("/api/season")
def season_report():
    lg = league()
    return {**_clean(_season(lg)), "me": lg.me["roster_id"] if lg.me else None}


@app.get("/api/draft-prep")
def draft_prep():
    lg = league()
    return _memo("draftprep", lg, lambda: _clean(draftprep.analyze(lg, _season(lg))))


@app.get("/api/wrapped")
def wrapped_seasons():
    """Seasons with games to recap, newest first."""
    lg = league()
    return {"seasons": _memo("wrapped-seasons", lg, lambda: wrapped.seasons(lg))}


@app.get("/api/wrapped/{season}")
def wrapped_season(season: int):
    """One season's story in stats: the wrapped slides and the dashboard behind them."""
    lg = league()
    out = _memo(f"wrapped:{season}", lg, lambda: _clean(wrapped.analyze(lg, season)))
    if not out:
        raise HTTPException(404, f"No games found for {season}.")
    return out


@app.get("/api/rookie-classes")
def rookie_classes():
    """The next two rookie classes: position make-up vs. past classes, and what your picks
    in each are likely to land (KTC devy rankings + mock drafts)."""
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    try:
        return _memo("rookieclasses", lg, lambda: _clean(rookieclass.analyze(lg, _season(lg))))
    except Exception as e:  # KTC's devy page is an extra
        return {"classes": [], "error": f"{type(e).__name__}: {e}"}


@app.get("/api/deadline")
def deadline_report():
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    return _memo("deadline", lg, lambda: _clean(deadline.analyze(lg, _season(lg))))


@app.get("/api/buylow")
def buylow_report():
    lg = league()
    return _memo("buylow", lg, lambda: _clean(buylow.analyze(lg)))


@app.get("/api/future")
def future_report():
    lg = league()
    return _memo("future", lg, lambda: _clean(future.analyze(lg, odds=True)))


@app.get("/api/pick-timing")
def pick_timing():
    lg = league()
    return _memo("picktiming", lg, lambda: _clean(pickhistory.seasonality(lg)))


@app.get("/api/league-prices")
def league_prices():
    lg = league()
    return _memo("prices", lg, lambda: _clean(market.analyze(lg)))


@app.get("/api/target")
def target_report(year: int | None = None):
    lg = league()
    if not lg.me:
        raise HTTPException(400, "Your username wasn't found in the league; check Settings.")
    return _memo(f"target:{year}", lg, lambda: _clean(target.analyze(lg, year)))


@app.get("/api/calculators")
def calculators():
    lg = league()
    return {**_clean(lg.calcfit), "error": lg.calcfit_error}


@app.get("/api/scout")
def scout(b: int, a: int | None = None):
    """Team B as a trade partner for team A (default: you): playoff odds, the calculator their
    trades lean toward, and A's assets it rates above the consensus and B's it rates below."""
    lg = league()
    them = lg.teams.get(b)
    if not them:
        raise HTTPException(404, "No such team")
    mine = lg.teams.get(a) if a is not None else lg.me
    cf = next((m for m in lg.calcfit["managers"] if m["roster_id"] == b), None)
    try:
        odds = next((t for t in _season(lg)["teams"] if t["roster_id"] == b), None)
    except Exception:  # odds are a bonus on this card
        odds = None
    gaps = calcfit.gaps(lg, them, mine["players"] + mine["picks"], them["players"] + them["picks"], limit=6) if mine and mine is not them else None
    return _clean({
        "calc": {k: cf[k] for k in ("lean", "strength", "n", "avg_gain")} if cf else None,
        "min_trades": lg.calcfit.get("min_trades"), "calc_error": lg.calcfit_error, "gaps": gaps,
        "odds": {k: odds[k] for k in ("playoff_pct", "title_pct", "proj_wins", "avg_slot")} if odds else None,
        "offers": [o for o in _offers(lg) if o["user_id"] == them["owner_id"]] if mine is lg.me else [],
    })


@app.get("/api/checks")
def model_checks():
    lg = league()
    return _memo("checks", lg, lambda: _clean(checks.analyze(lg)))


@app.get("/api/recap")
def weekly_recap(week: int | None = None):
    lg = league()
    return _memo(f"recap:{week}", lg, lambda: _clean(recap.analyze(lg, week)))


@app.get("/api/rookie-hits")
def rookie_hits():
    """Rookie pick hit rates by round and position, and how long value lasts by position.
    The first run downloads about 26 seasons of nflverse stats and DP's July value files."""
    lg = league()
    if lg.rookies is None:
        raise HTTPException(503, f"Couldn't load rookie history: {lg.rookies_error}")
    return _memo("rookies", lg, lambda: _clean({k: v for k, v in lg.rookies.items() if k != "drafted"}))


@app.get("/api/secondhalf")
def second_half(roster_id: int | None = None):
    """Second-half outlook and win-now trade targets for a team (default: yours)."""
    lg = league()
    return _memo(f"secondhalf:{roster_id}", lg,
                 lambda: _clean({**secondhalf.targets(lg, roster_id), "deadline": deadline._deadline(lg)}))


@app.get("/api/track-record")
def track_record():
    """How the app's start/sit, second-half, value and trade calls have turned out."""
    lg = league()
    return _memo("track", lg, lambda: _clean(track.analyze(lg)))


@app.get("/api/draftday")
def draft_day(replay: bool = False, at: int | None = None):
    """The rookie draft room: live while the draft runs (not memoized), or a replay of the last one."""
    lg = league()
    if replay:
        return _memo(f"draftday:{at}", lg, lambda: _clean(draftday.analyze(lg, True, at)))
    return _clean(draftday.analyze(lg))


@app.get("/api/offseason")
def offseason_checklist():
    lg = league()
    return _memo("offseason", lg, lambda: _clean(offseason.build(lg)))


@app.get("/api/matchup")
def live_matchup(roster_id: int | None = None, week: int | None = None):
    """A matchup with live points, game status, win chance and big plays. The current week
    isn't memoized: its data refreshes on short timers while games are on."""
    lg = league()
    if week is None or week == lineup.current_week(lg):
        return _clean(live.analyze(lg, roster_id, week))
    return _memo(f"matchup:{roster_id}:{week}", lg, lambda: _clean(live.analyze(lg, roster_id, week)))


@app.get("/api/lineup")
def weekly_lineup(roster_id: int | None = None, week: int | None = None):
    """Start/sit for a team this week (default: yours)."""
    lg = league()
    return _memo(f"lineup:{roster_id}:{week}", lg, lambda: _clean(lineup.analyze(lg, roster_id, week)))


@app.get("/api/roster-room")
def roster_room():
    lg = league()
    return _memo("roster", lg, lambda: _clean(roster.analyze(lg)))


@app.get("/api/seasonal")
def player_seasons():
    """Dynasty value by calendar month for each position and age group, and when your
    players are usually worth the most."""
    lg = league()

    def build():
        S = lg.seasonal
        mine = []
        for a in (lg.me or {}).get("players", []):
            o = seasonal.outlook(S, a["pos"], a["age"]) if a["value"] >= seasonal.MIN_VALUE else None
            if o:
                mine.append({"id": a["id"], "name": a["name"], "pos": a["pos"], "age": a["age"], "value": a["value"],
                             **{k: o[k] for k in ("group", "best", "best_pct", "worst", "worst_pct")}})
        return _clean({**S, "mine": sorted(mine, key=lambda m: -m["best_pct"])})
    return _memo("seasonal", lg, build)


@app.get("/api/calendar")
def season_calendar():
    lg = league()
    return _memo("calendar", lg, lambda: _clean(agenda.build(lg, _season(lg))))


@app.get("/api/health")
def data_health():
    lg = league()
    return {**_clean(health.report(lg)), "built": _state["built"]}


@app.get("/api/status")
def status():
    return {"built": _state["built"], "auto_refresh_minutes": config.load().get("auto_refresh_minutes"), "version": _ui_version(),
            "restart_needed": _server_code_changed()}


def _server_code_changed() -> bool:
    """True when any of the server's Python files changed after this process started: the page
    loads new scripts on reload, but the server keeps running its old code until restarted."""
    return any(f.stat().st_mtime > _STARTED + 2 for f in (ROOT / "app").glob("*.py"))


def _ui_version() -> int:
    """Changes whenever the page's code changes, so an open tab can tell it's running an old copy."""
    return int(max((ROOT / "static" / f).stat().st_mtime for f in ("index.html", "app.js", "shell.js", "charts.js", "styles.css")))


def _lan_ip() -> str | None:
    """This computer's address on the local network (the interface that routes outward).
    Connecting a UDP socket sends nothing; it only picks the route."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
        return None if ip.startswith("127.") else ip
    except OSError:
        return None


@app.get("/api/phone")
def phone(request: Request):
    """The address to open on a phone on the same Wi-Fi, a QR code for it, and whether the
    server is actually listening there (run.ps1 -LocalOnly or a 127.0.0.1 uvicorn isn't)."""
    ip = _lan_ip()
    port = request.url.port or 80
    if not ip:
        return {"url": None, "reachable": False, "svg": None}
    try:
        socket.create_connection((ip, port), timeout=0.5).close()
        reachable = True
    except OSError:
        reachable = False
    url = f"http://{ip}:{port}"
    return {"url": url, "reachable": reachable, "svg": segno.make(url, error="m").svg_inline(scale=5, border=2, light="#fff")}


@app.get("/api/feed")
def feed_report():
    lg = league()
    return _clean(feed.changes(lg))


@app.post("/api/feed/seen")
def feed_seen():
    feed.mark_seen(league())
    return {"ok": True}


class TodoIn(BaseModel):
    id: str
    done: bool


@app.get("/api/todo")
def todo_marks():
    """Home's "Do this next" items you've checked off (item id -> day), so they stay checked on
    every device."""
    return {"done": store.load(league().cfg["league_id"])["todo_done"]}


@app.post("/api/todo")
def todo_mark(body: TodoIn):
    if not body.id.strip() or len(body.id) > 300:
        raise HTTPException(400, "Bad item id")
    return {"done": store.set_todo(league().cfg["league_id"], body.id, body.done)}


@app.get("/api/trade-review")
def trade_review():
    lg = league()
    out = _memo("retro", lg, lambda: _clean(retro.get(lg)))
    return {**out, "me": lg.me["owner_id"] if lg.me else None}


@app.get("/api/trade-tree/{tid}")
def trade_tree(tid: str):
    """Where each side's return from a trade went next, and next, until today."""
    lg = league()
    R = _memo("retro", lg, lambda: _clean(retro.get(lg)))
    out = tradetree.build(R, tid)
    if not out:
        raise HTTPException(404, "No such trade")
    return {**out, "me": lg.me["owner_id"] if lg.me else None}


@app.get("/api/records")
def record_book():
    lg = league()
    out = _memo("records", lg, lambda: _clean(records.analyze(lg)))
    return {**out, "me": lg.me["owner_id"] if lg.me else None}


@app.get("/api/trades")
def trades():
    return _clean(list(reversed(league().parsed_trades)))


class NoteIn(BaseModel):
    kind: str  # manager | player
    key: str
    text: str


@app.post("/api/notes")
def notes(body: NoteIn):
    section = {"manager": "manager_notes", "player": "player_notes"}.get(body.kind)
    if not section:
        raise HTTPException(400, "kind must be manager or player")
    store.set_entry(league().cfg["league_id"], section, body.key, body.text.strip())
    _rebuild()
    return {"ok": True}


class WindowIn(BaseModel):
    user_id: str
    window: str | None  # contend | middle | rebuild | None (auto)


@app.post("/api/window")
def window(body: WindowIn):
    if body.window not in (None, "", "contend", "middle", "rebuild"):
        raise HTTPException(400, "bad window")
    lg = league()
    if lg.me and body.user_id == lg.me["owner_id"]:
        config.save({"my_strategy": body.window or "auto"})
    else:
        store.set_entry(lg.cfg["league_id"], "window_overrides", body.user_id, body.window)
    _rebuild()
    return {"ok": True}


class OverrideIn(BaseModel):
    kind: str  # player | pick
    key: str   # sleeper id, or "2027-1" / "1" for picks
    value: float | None


@app.post("/api/override")
def override(body: OverrideIn):
    sub = {"player": "players", "pick": "pick_multipliers"}.get(body.kind)
    if not sub:
        raise HTTPException(400, "kind must be player or pick")
    lid = league().cfg["league_id"]
    store.set_entry(lid, "overrides", body.key, body.value, subsection=sub)
    _rebuild()
    return {"ok": True, "overrides": store.load_overrides(lid)}


@app.get("/api/overrides")
def overrides():
    return store.load_overrides(league().cfg["league_id"])


def _open_league(updates: dict) -> dict:
    """Build the league these settings describe, then save and switch to it. Building first
    means a bad ID or username leaves the app (and every saved league) as it was. Saving
    only ever writes the profile of the league being opened."""
    new = config.merged(updates)
    try:
        lg = League(new)
    except Exception as e:
        why = (f"Sleeper has no league with ID {new['league_id']}. Check the ID"
               if "404" in str(e) or "no league" in str(e) or "NoneType" in str(e) else str(e))
        raise HTTPException(400, f"Couldn't load that league, so nothing was saved. {why}.")
    cfg = config.save(updates)
    lid = str(cfg["league_id"])
    config.save({"profiles": {lid: {**cfg["profiles"].get(lid, {}), "name": lg.info.get("name")}}})
    with _lock:
        _state["league"], _state["built"] = lg, time.time()
    _snapshot(lg)
    warning = None if lg.me else f"{new['username']} isn't a manager in {lg.info.get('name')}; pick your team in Settings."
    return {"config": config.load(), "league": lg.info.get("name"), "season": lg.season, "teams": len(lg.teams), "warning": warning}


@app.post("/api/config")
def set_config(body: dict):
    """Settings for the open league (and app-wide valuation settings). Switching or adding
    leagues goes through /api/leagues, so a typo here can't overwrite another league."""
    body = {k: v for k, v in body.items() if k not in ("league_id", "profiles")}
    new, old = config.merged(body), config.load()
    if any(new.get(k) != old.get(k) for k in ("username", "linked_league_ids")):
        return _open_league(body)
    cfg = config.save(body)
    _rebuild()
    lg = league()
    warning = None if lg.me else f"{cfg['username']} isn't a manager in {lg.info.get('name')}; pick your team in Settings."
    return {"config": cfg, "league": lg.info.get("name"), "season": lg.season, "teams": len(lg.teams), "warning": warning}


@app.get("/api/leagues")
def saved_leagues():
    cfg = config.load()
    return {"active": str(cfg["league_id"]),
            "leagues": [{"league_id": lid, **p} for lid, p in cfg["profiles"].items()]}


@app.get("/api/leagues/lookup")
def league_lookup(league_id: str):
    """A league's name and teams, straight from Sleeper, so you can pick yours before adding it."""
    lid = league_id.strip()
    if not lid.isdigit():
        raise HTTPException(400, "A Sleeper league ID is a long number, e.g. 1327705946058686464.")
    try:
        info = sleeper.league(lid)
        if not info:
            raise ValueError
        users = {u["user_id"]: u for u in sleeper.users(lid) or []}
        rosters = sleeper.rosters(lid) or []
    except Exception:
        raise HTTPException(400, f"Sleeper has no league with ID {lid}. Check the ID.")
    teams = []
    for r in rosters:
        u = users.get(r.get("owner_id")) or {}
        if not u:
            continue  # an orphaned team has no manager to view as
        teams.append({"roster_id": r["roster_id"], "username": u.get("display_name"),
                      "team_name": (u.get("metadata") or {}).get("team_name") or "", "wins": (r.get("settings") or {}).get("wins")})
    teams.sort(key=lambda t: (t["username"] or "").lower())
    saved = config.load()["profiles"].get(lid)
    return {"league_id": lid, "name": info.get("name"), "season": info.get("season"), "status": info.get("status"),
            "total_rosters": info.get("total_rosters"), "teams": teams, "saved": bool(saved),
            "saved_username": (saved or {}).get("username")}


class LeagueIn(BaseModel):
    league_id: str
    username: str
    my_strategy: str = "auto"
    linked_league_ids: list[str] = []


@app.post("/api/leagues")
def add_league(body: LeagueIn):
    """Add a league (or re-add one) and open it, viewing as the chosen team."""
    lid = body.league_id.strip()
    if body.my_strategy not in ("auto", "rebuild", "contend"):
        raise HTTPException(400, "Strategy must be auto, rebuild or contend.")
    return _open_league({"league_id": lid, "username": body.username.strip(), "my_strategy": body.my_strategy,
                         "linked_league_ids": [x.strip() for x in body.linked_league_ids if x.strip()]})


@app.post("/api/leagues/{league_id}/open")
def open_saved_league(league_id: str):
    try:
        updates = config.profile_settings(league_id)
    except KeyError:
        raise HTTPException(404, "That league isn't saved; add it first.")
    return _open_league(updates)


@app.delete("/api/leagues/{league_id}")
def forget_league(league_id: str):
    try:
        config.remove_profile(league_id)
    except KeyError:
        raise HTTPException(404, "That league isn't saved.")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.post("/api/refresh")
def refresh():
    league(force=True)
    return {"ok": True, "built": _state["built"]}


@app.middleware("http")
async def revalidate_pages(request, call_next):
    """The page and its scripts must be rechecked on every load: without this, browsers
    (and home-screen apps) keep running an old app.js against a newer server. Unchanged
    files still come back as a quick 304 through their ETag."""
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")
