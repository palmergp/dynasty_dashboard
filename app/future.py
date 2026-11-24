"""Rebuild timeline: every team's projected lineup 1-3 years out, if nobody trades.

- Players: expected value from the age curves (aging.outlook "typical": the age effect
  plus the average change for players at that position and value level, which includes
  falling out of the league), turned into expected points per week by production.py (what
  players at that position, value and age score in this league). "Now" is this season:
  redraft values, through their own curve. Late in a career (QB 34+, RB 29+, WR/TE 31+)
  the age curve can't raise a value (it's thin and skewed toward players who kept going
  that old), and each year carries a growing chance he's done.
- Draft picks: worth their pick value until their draft, then a rookie who starts at that
  value and ages like a typical rookie at his position. The position is open: a pick plays
  whichever position helps that lineup most, and that position is its draft target.
- Strength in a year = the best starting lineup's expected points per week: highest
  projection first, each into the narrowest open slot that takes him, a pick in one slot at
  most. A backup QB projects near 0, so a team with one starting QB in superflex starts
  someone else there and is ranked that way. Franchise value = the value of everything,
  picks included.
- Bench depth: a starter's projection already counts the weeks he misses (byes, injuries) as
  0. In those weeks (production's availability rate for his position) the best bench player
  who can play that slot starts, or a waiver pickup when nobody on the bench beats the wire.
  So a third QB is worth something in superflex, and a fourth almost nothing.
- Playoff odds: SIMS simulated seasons per year. Each player's value moves the way similar
  players' values did over that many years (aging's spread by position and value level:
  busts, and players who beat the average), then becomes points, and each team sets its best
  lineup from that. A team's season then adds its own luck (injuries, hot streaks, and wins
  aren't only points). The same draws are used for an asset wherever it ends up, so before
  and after a trade differ only by the trade.

Dynasty values price in the future, so this is a guide to who will be good when, not exact
standings: breakouts and the waiver wire are only in it as averages.
"""
from __future__ import annotations

import math
import random
from statistics import NormalDist

from . import aging, production
from .league import POSITIONS, SLOT_ELIGIBLE

YEARS = 3
ROOKIE_AGE = 21.8
ROOKIE_MIX = {"WR": 0.4, "RB": 0.3, "QB": 0.15, "TE": 0.15}
OLD_AGE = {"QB": 34, "RB": 29, "WR": 31, "TE": 31}  # late career: no gains from aging, and he may be done
STAY_STEP = 0.06
SIMS = 300               # simulated seasons per year for playoff odds
LUCK = 0.09              # a season's points and wins vs. the lineup's projection, as a share of an average lineup
PICK_EXTRA = 2           # a drafted rookie's outcome is as uncertain as a veteran's this many years further out
SIGMA_YEAR = {"QB": 0.35, "RB": 0.45, "WR": 0.4, "TE": 0.4}  # spread per year when aging has no history


def _memo(lg, name: str) -> dict:
    """A per-league-build cache (shared by a Planned view and its league)."""
    real = getattr(lg, "_lg", lg)
    d = real.__dict__.get(name)
    if d is None:
        d = {}
        setattr(real, name, d)
    return d


def _stay(pos: str | None, age: float | None) -> float:
    """Chance a player this age is still playing a year from now: 1 until his position's
    late-career age, then STAY_STEP less for each year past it (never below 40%)."""
    if age is None or pos not in OLD_AGE:
        return 1.0
    return max(0.4, 1 - STAY_STEP * max(0.0, age - OLD_AGE[pos]))


def _player_path(a: dict) -> list[float]:
    """Projected value now and 1..YEARS years out: the age curve's expected value, except that
    past OLD_AGE a player can't gain value from aging (the few still valued that old are the
    ones who kept playing, so the curve rises there) and might be done (_stay)."""
    path = (a.get("age_outlook") or {}).get("path") or []
    pos, age, v0 = a.get("pos"), a.get("age"), float(a["value"])
    out, age_v, prev, keep = [v0], v0, v0, 1.0
    for y in range(1, YEARS + 1):
        step = path[y - 1] if len(path) >= y else None
        now_age = age + y - 1 if age is not None else None
        keep *= _stay(pos, now_age)
        if step and step.get("typical") is not None and step.get("value"):
            r = step["value"] / (prev or 1)  # the age curve's change over this year
            prev = step["value"]
            if now_age is not None and pos in OLD_AGE and now_age >= OLD_AGE[pos]:
                r = min(r, 1.0)
            age_v *= r
            out.append(age_v * step["typical"] / step["value"] * keep)  # typical / value = the drift for value level
        elif step and step.get("typical") is not None:  # no age-only value to cap: the expected value as given
            out.append(float(step["typical"]) * keep)
        else:
            out.append(v0 * 0.85 ** y * keep)
    return out


def _rookie_factors(lg, value: float, pos: str | None = None) -> list[float]:
    """Value multiple of a newly drafted rookie 0..YEARS years after his draft: at one
    position, or (pos None) a blend of positions in a typical rookie class."""
    memo = _memo(lg, "_rookie_factor_memo")
    key = (pos, aging._band(value))
    if key not in memo:
        curve, drift = lg.aging["curve"], lg.aging["drift"]
        mix = {pos: 1.0} if pos else ROOKIE_MIX
        out = [1.0]
        for k in range(1, YEARS + 1):
            num = den = 0.0
            for p, w in mix.items():
                o = aging.outlook(curve, p, ROOKIE_AGE, value, years=YEARS, drift=drift)
                step = o["path"][k - 1] if o else None
                if step and step.get("typical") is not None:
                    num += w * step["typical"] / (value or 1)
                    den += w
            out.append(num / den if den else 0.85 ** k)
        memo[key] = out
    return memo[key]


def asset_path(lg, a: dict) -> list[float]:
    """Projected value now and 1..YEARS years out, for a player or a draft pick."""
    if a["kind"] == "player":
        return _player_path(a)
    f = _rookie_factors(lg, a["value"])
    return [a["value"] if a["season"] > lg.season + y else a["value"] * f[lg.season + y - a["season"]] for y in range(YEARS + 1)]


def points_path(lg, a: dict) -> list:
    """Expected points per week now and 1..YEARS years out. A player: a number each year. A
    pick: None until its draft, then {position: points} for a rookie at each position."""
    memo = _memo(lg, "_points_memo")
    key = (a["kind"], a["id"], a["value"])
    if key in memo:
        return memo[key]
    M = production.model(lg)
    if a["kind"] == "player":
        vals, age, ye = _player_path(a), a.get("age"), a.get("years_exp") or 0
        out = [production.now(M, a["pos"], a.get("redraft") or 0)]
        out += [production.points(M, a["pos"], vals[y], age + y if age is not None else None, ye + y) for y in range(1, YEARS + 1)]
    else:
        out = []
        for y in range(YEARS + 1):
            k = lg.season + y - a["season"]  # seasons since his draft
            out.append(None if k < 0 else {p: production.points(M, p, a["value"] * _rookie_factors(lg, a["value"], p)[k], ROOKIE_AGE + k, k)
                                           for p in POSITIONS})
    memo[key] = out
    return out


def candidates(lg, assets: list[dict], y: int) -> list[tuple]:
    """(points, position, key, asset) choices for year y's lineup: one per player, one per
    position for a pick that's been drafted by then."""
    out = []
    for a in assets:
        p = points_path(lg, a)[y]
        if p is None:
            continue
        k = (a["kind"], a["id"])
        if a["kind"] == "player":
            if a["pos"] in POSITIONS:
                out.append((p, a["pos"], k, a))
        else:
            out += [(v, pos, k, a) for pos, v in p.items()]
    return out


def _slots(lg) -> dict:
    """Slot rules, plus each position's availability and each slot's waiver-wire level (this
    season and later) from the points model."""
    memo = _memo(lg, "_slot_memo")
    if not memo:
        kinds = sorted(set(lg.slots), key=lambda s: (len(SLOT_ELIGIBLE[s]), lg.slots.index(s)))
        takes = {s: [p for p in POSITIONS if p in SLOT_ELIGIBLE[s]] for s in kinds}
        M = production.model(lg)
        repl = M.get("repl") or {}
        pref = {p: [s for s in kinds if p in SLOT_ELIGIBLE[s]] for p in POSITIONS}
        wire = [{s: max((repl.get(p, (0.0, 0.0))[i] for p in takes[s]), default=0.0) for s in kinds} for i in (0, 1)]
        memo.update(order=list(lg.slots), count={s: lg.slots.count(s) for s in kinds}, pref=pref, takes=takes,
                    avail=dict(M.get("avail") or {}), wire=wire,
                    # Below this a player never plays: every slot he fits has a better waiver pickup.
                    floor=[{p: min((w[s] for s in pref[p]), default=0.0) for p in POSITIONS} for w in wire])
    return memo


def playable(lg, cands: list[tuple], y: int | None) -> list[tuple]:
    """Candidates who could ever play: at least as good as the waiver wire somewhere they fit."""
    fl = _slots(lg)["floor"][0 if y == 0 else 1]
    return [c for c in cands if c[0] >= fl.get(c[1], 0.0)]


def _neg_pts(c):
    return -c[0]


def fill(lg, cands: list[tuple], detail: bool = False, y: int | None = None):
    """The best lineup from candidates: highest projection first, each into the narrowest open
    slot that takes his position; a pick fills one slot at most. Plus bench depth (_depth) for
    the weeks starters miss. Its total, and with detail also the starters' (slot, candidate)
    pairs. y: the year (0 = this season) for the waiver wire; later years by default."""
    S = _slots(lg)
    open_, pref, fl = dict(S["count"]), S["pref"], S["floor"][0 if y == 0 else 1]
    left, used, total, picked = len(S["order"]), set(), 0.0, []
    ranked = sorted(cands, key=_neg_pts)
    for c in ranked:
        if c[0] < fl.get(c[1], 0.0):  # worse than a waiver pickup anywhere he fits: he'd never play
            continue
        if c[2] in used:
            continue
        for s in pref.get(c[1], ()):
            if open_[s]:
                open_[s] -= 1
                left -= 1
                used.add(c[2])
                total += c[0]
                picked.append((s, c))
                break
        if not left:
            break
    if left:  # nobody on the roster for a slot: a waiver pickup plays it
        wire = S["wire"][0 if y == 0 else 1]
        total += sum(n * wire[s] for s, n in open_.items() if n)
    if S["avail"]:
        total += _depth(lg, picked, ranked, used, y, S=S)[0]
    return (total, picked) if detail else total


def _depth(lg, picked: list, ranked: list, used: set, y: int | None, detail: bool = False, S: dict | None = None) -> tuple[float, list]:
    """Points the bench adds: for each starter, (1 - his position's availability) x what plays
    instead, the best bench player who fits his slot or the waiver wire, whichever is more.
    One bench player can cover several starters: they rarely miss the same week."""
    S = S or _slots(lg)
    avail, wire = S["avail"], S["wire"][0 if y == 0 else 1]
    if not avail or not picked:
        return 0.0, []
    need = {s for s, _ in picked}
    best, pick_pos = {}, {}
    for c in ranked:  # highest first, so the first that fits a slot is its best backup
        if c[2] in used:
            continue
        if c[3]["kind"] == "pick":  # a drafted rookie backs up at one position: his best
            if pick_pos.setdefault(c[2], c[1]) != c[1]:
                continue
        for s in S["pref"].get(c[1], ()):
            if s in need and s not in best:
                best[s] = c
        if len(best) == len(need):
            break
    total, cover = 0.0, []
    for s, c in picked:
        miss = 1.0 - avail.get(c[1], 1.0)
        if miss <= 0:
            continue
        sub = best.get(s)
        sub = sub if sub is not None and sub[0] >= wire[s] else None
        pts = sub[0] if sub else wire[s]
        total += miss * pts
        if detail:
            cover.append((s, c, sub, pts, miss))
    return total, cover


def depth_view(lg, cands: list[tuple], y: int) -> tuple[float, dict]:
    """(points the bench adds, starter key -> (backup candidate or None for the wire, his
    points, share of weeks the starter misses))."""
    _, picked = fill(lg, cands, detail=True, y=y)
    used = {c[2] for _, c in picked}
    bonus, cover = _depth(lg, picked, sorted(cands, key=_neg_pts), used, y, detail=True)
    return bonus, {c[2]: (sub, pts, miss) for _, c, sub, pts, miss in cover}


def lineup_points(lg, assets: list[dict], y: int) -> float:
    """Expected points per week of the best starting lineup in year y, bench depth included."""
    return fill(lg, candidates(lg, assets, y), y=y)


# ---------------------------------------------------------------- playoff odds, by simulation
def _playoff_teams(lg) -> int:
    return ((getattr(lg, "info", None) or {}).get("settings") or {}).get("playoff_teams") or 6


def _spread(lg, pos: str, value: float, h: int) -> list[float] | None:
    """Percentiles of an h-year value change as multiples of the average (aging), or None."""
    by = (((getattr(lg, "aging", None) or {}).get("spread") or {}).get(pos)) or {}
    band = aging._band(value)
    rows = by.get(band) or by.get(str(band))
    if not rows:
        return None
    return rows[min(h, len(rows)) - 1]


def _mults(lg, pos: str, value: float, h: int, us: list[float]) -> list[float]:
    """A value multiplier (average 1) for each uniform draw: from the spread of similar players'
    value changes, else a log-normal."""
    qs = _spread(lg, pos, value, h)
    if qs:
        n = len(qs) - 1
        out = []
        for u in us:
            t = u * n
            j = min(int(t), n - 1)
            f = t - j
            out.append(qs[j] * (1 - f) + qs[j + 1] * f)
        return out
    s = SIGMA_YEAR.get(pos, 0.4) * math.sqrt(max(h, 1))
    nd = NormalDist()
    return [math.exp(s * nd.inv_cdf(min(max(u, 1e-6), 1 - 1e-6)) - s * s / 2) for u in us]


def draws(lg, a: dict, y: int):
    """SIMS simulated points-per-week seasons for an asset in year y >= 1: a list for a player,
    {position: list} for a pick drafted by then, None otherwise. His expected value that year
    times a draw from how similar players' values moved, turned into points. The same every
    time it's asked for (common random numbers), wherever the asset is."""
    memo = _memo(lg, "_draw_memo")
    key = (a["kind"], a["id"], a["value"], y)
    if key in memo:
        return memo[key]
    M = production.model(lg)
    ru = random.Random(f"{a['kind']}:{a['id']}")  # one draw per sim for his whole career: a boom stays a boom
    us = [ru.random() for _ in range(SIMS)]
    out = None
    if a["kind"] == "player":
        if a.get("pos") in POSITIONS:
            ev, age, ye = _player_path(a)[y], a.get("age"), a.get("years_exp") or 0
            out = [production.points(M, a["pos"], ev * m, age + y if age is not None else None, ye + y)
                   for m in _mults(lg, a["pos"], a["value"], y, us)]
    else:
        k = lg.season + y - a["season"]  # seasons since his draft
        if k >= 0:
            out = {}
            for p in POSITIONS:
                ev = a["value"] * _rookie_factors(lg, a["value"], p)[k]
                out[p] = [production.points(M, p, ev * m, ROOKIE_AGE + k, k) for m in _mults(lg, p, a["value"], min(k + PICK_EXTRA, YEARS), us)]
    memo[key] = out
    return out


def team_sims(lg, assets: list[dict], y: int) -> list[float]:
    """A roster's lineup points per week (bench depth included) in each simulated season."""
    memo = _memo(lg, "_team_sim_memo")
    key = (y, frozenset((a["kind"], a["id"], a["value"]) for a in assets))
    out = memo.get(key)
    if out is not None:
        return out
    # A pick is drafted at one position, chosen before anyone knows how he turns out: the one
    # he starts at in the projected lineup, else his best projection.
    _, picked = fill(lg, candidates(lg, assets, y), detail=True, y=y)
    as_pos = {c[2]: c[1] for _, c in picked if c[3]["kind"] == "pick"}
    rows = []
    for a in assets:
        d = draws(lg, a, y)
        if d is None:
            continue
        k = (a["kind"], a["id"])
        if isinstance(d, dict):
            proj = points_path(lg, a)[y]
            p = as_pos.get(k) or max(proj, key=proj.get)
            rows.append((p, k, a, d[p]))
        else:
            rows.append((a["pos"], k, a, d))
    out = [fill(lg, [(xs[s], p, k, a) for p, k, a, xs in rows], y=y) for s in range(SIMS)]
    if len(memo) > 4000:
        memo.clear()
    memo[key] = out
    return out


def _luck(lg, rid, y: int) -> list[float]:
    memo = _memo(lg, "_luck_memo")
    if (rid, y) not in memo:
        if "avg" not in memo:
            real = getattr(lg, "_lg", lg)
            xs = [lineup_points(real, t["players"] + t["picks"], 1) for t in real.teams.values()]
            memo["avg"] = sum(xs) / len(xs) if xs else 100.0
        r = random.Random(f"luck:{rid}:{y}")
        memo[(rid, y)] = [LUCK * memo["avg"] * r.gauss(0, 1) for _ in range(SIMS)]
    return memo[(rid, y)]


def now_playoff_odds(lg) -> dict:
    """roster_id -> this season's playoff odds from the season simulation ({} once it's over)."""
    sim = getattr(lg, "sim", None) or {}
    return {t["roster_id"]: t.get("playoff_pct") for t in sim.get("teams") or []} if sim.get("weeks_left") else {}


def playoff_odds(lg, teams: dict, y: int) -> dict:
    """roster_id -> % of simulated year-y seasons in which that team's lineup (plus its luck)
    ranks inside the playoff spots. teams: roster_id -> its players and picks."""
    n = _playoff_teams(lg)
    sims = {rid: team_sims(lg, assets, y) for rid, assets in teams.items()}
    luck = {rid: _luck(lg, rid, y) for rid in teams}
    rids, hits = list(teams), dict.fromkeys(teams, 0)
    for s in range(SIMS):
        for rid in sorted(rids, key=lambda r: -(sims[r][s] + luck[r][s]))[:n]:
            hits[rid] += 1
    return {rid: round(100 * h / SIMS, 1) for rid, h in hits.items()}


def qb_line(lg, y: int) -> float:
    """Points per week a starting-caliber QB projects at least (production.QB_LINE_RANK)."""
    M = production.model(lg)
    return M["qb_line_now"] if y == 0 else M["qb_line"]


def starting_qbs(lg, picked: list[tuple], y: int) -> int:
    """Starting-caliber QBs in a lineup from fill(..., detail=True)."""
    line = qb_line(lg, y)
    return sum(1 for _, c in picked if c[1] == "QB" and c[0] >= line)


def analyze(lg, odds: bool = False) -> dict:
    """Every team's projected lineup now and 1..YEARS years out; with odds, also each team's
    playoff odds every year (this season's from the season simulation)."""
    n_playoff = (lg.info.get("settings") or {}).get("playoff_teams") or 6
    labels = ["Now"] + [str(lg.season + y) for y in range(1, YEARS + 1)]
    M = production.model(lg)
    teams = []
    for t in lg.teams.values():
        assets = t["players"] + t["picks"]
        strength = [round(lineup_points(lg, assets, y), 1) for y in range(YEARS + 1)]
        franchise = [round(sum(asset_path(lg, a)[y] for a in assets)) for y in range(YEARS + 1)]
        y2 = min(2, YEARS)
        players = [a for a in t["players"] if a["kind"] == "player"]
        core = sorted(players, key=lambda a: -_player_path(a)[y2])[:8]
        teams.append({"roster_id": t["roster_id"], "manager": t["manager"], "is_me": bool(lg.me and t["roster_id"] == lg.me["roster_id"]),
                      "window": t["window"], "strength": strength, "franchise": franchise,
                      "core": [{"id": a["id"], "name": a["name"], "pos": a["pos"], "age": a["age"], "path": [round(v) for v in _player_path(a)],
                                "pts": [round(v, 1) for v in points_path(lg, a)]} for a in core],
                      "picks": [{"name": pk["name"], "season": pk["season"], "path": [round(v) for v in asset_path(lg, pk)]} for pk in t["picks"]]})
    for y in range(YEARS + 1):
        order = sorted(teams, key=lambda t: -t["strength"][y])
        for i, t in enumerate(order):
            t.setdefault("rank", [None] * (YEARS + 1))[y] = i + 1
    if odds:  # this season from the season simulation, later years from simulated seasons
        rosters = {t["roster_id"]: t["players"] + t["picks"] for t in lg.teams.values()}
        later = [playoff_odds(lg, rosters, y) for y in range(1, YEARS + 1)]
        now_odds = now_playoff_odds(lg)
        for t in teams:
            t["odds"] = [now_odds.get(t["roster_id"])] + [o[t["roster_id"]] for o in later]
    line = [sorted((t["strength"][y] for t in teams), reverse=True)[min(n_playoff, len(teams)) - 1] for y in range(YEARS + 1)]
    me = next((t for t in teams if t["is_me"]), None)
    summary = None
    if me:
        first = next((labels[y] for y in range(YEARS + 1) if me["rank"][y] <= n_playoff), None)
        summary = {"first_playoff_year": first, "rank": me["rank"], "gap": [round(me["strength"][y] - line[y], 1) for y in range(YEARS + 1)],
                   "ahead_in": {labels[y]: [t["manager"] for t in sorted(teams, key=lambda t: t["rank"][y]) if t["rank"][y] < me["rank"][y]][:5]
                                for y in range(1, YEARS + 1)}}
    teams.sort(key=lambda t: t["rank"][min(2, YEARS)])
    return {"years": labels, "teams": teams, "playoff_line": [round(v, 1) for v in line], "playoff_teams": n_playoff, "me": summary,
            "model": {"season": M["season"], "weeks": M["weeks"]}}


# ---------------------------------------------------------------- a roster before and after trades
def _hit(lg, pos: str, rnd: int) -> dict | None:
    """How often rookies at this position taken in this round became fantasy starters."""
    R = getattr(lg, "rookies", None) or {}
    row = next((p for p in R.get("by_pos") or [] if p["pos"] == pos), None)
    r = next((x for x in (row or {}).get("rounds") or [] if x["round"] == rnd), None)
    return {"hit": r["hit"], "n": r["n"]} if r and r.get("n") and r.get("hit") is not None else None


def _prospects(lg) -> dict:
    """Class year -> [(name, position)] in KeepTradeCut's devy order (empty when the rankings
    can't be loaded). Fetched at most once a league build."""
    memo = _memo(lg, "_prospect_memo")
    if "by" not in memo:
        try:
            from .rookieclass import devy  # imports this module
            rows = devy(lg.superflex)
        except Exception:  # KTC down or changed: targets just go without names
            rows = []
        by: dict = {}
        for r in sorted(rows, key=lambda r: -(r.get("value") or 0)):
            try:
                by.setdefault(int(r["year"]), []).append((r["name"], r["pos"]))
            except (TypeError, ValueError):
                continue
        memo["by"] = by
    return memo["by"]


def _near_pick(lg, a: dict, pos: str, k: int = 3) -> list[dict]:
    """The first k prospects at a position in the pick's class ranked from about where the pick
    lands on (its projected slot, else its tier, else the round's start; two spots of slack
    for someone falling): who's realistically there, not the class's best."""
    rows = _prospects(lg).get(a["season"]) or []
    n = max(len(lg.teams), 1)
    try:
        lo = int(str(a["slot_range"][0]).split(".")[1])
    except (KeyError, TypeError, IndexError, ValueError):
        lo = {"early": 1, "mid": n // 3 + 1, "late": 2 * n // 3 + 1}.get(str(a.get("tier") or "").lower(), 1)
    first = max(1, (a["round"] - 1) * n + lo - 2)
    return [{"name": name, "rank": i} for i, (name, p) in enumerate(rows, 1) if p == pos and i >= first][:k]


def roster_view(lg, before: list[dict], after: list[dict], y: int) -> dict:
    """Your lineup in year y before and after a set of trades, the bench and picks after them,
    what left, and a draft target for each pick (the position it plays in that lineup)."""
    had = {(a["kind"], a["id"]) for a in before}
    has = {(a["kind"], a["id"]) for a in after}
    cb, ca = candidates(lg, before, y), candidates(lg, after, y)
    tb, sb = fill(lg, cb, detail=True, y=y)
    ta, sa = fill(lg, ca, detail=True, y=y)
    db, _ = depth_view(lg, cb, y)
    da, cover = depth_view(lg, ca, y)

    def entry(pts, pos, a):
        e = {"kind": a["kind"], "id": a["id"], "name": a["name"], "pos": pos, "pts": round(pts, 1), "value": a["value"],
             "then": round(asset_path(lg, a)[y]), "new": (a["kind"], a["id"]) not in had}
        if a["kind"] == "player":
            e["age"] = round(a["age"] + y, 1) if a.get("age") is not None else None
        else:
            e.update(season=a["season"], round=a["round"])
        return e

    wire = _slots(lg)["wire"][0 if y == 0 else 1]

    def by_slot(sel, cov=None):
        groups = {}
        for s, c in sel:
            groups.setdefault(s, []).append(c)
        for cs in groups.values():
            cs.sort(key=lambda c: -c[0])
        out = []
        for s in _slots(lg)["order"]:
            c = groups[s].pop(0) if groups.get(s) else None
            # Nobody on the roster beats the waiver wire there: a pickup plays it.
            e = entry(c[0], c[1], c[3]) if c else {"kind": "wire", "id": s, "name": "Waiver pickup", "pts": round(wire[s], 1)} if wire[s] > 0 else None
            if c and cov is not None and c[2] in cov:
                sub, pts, miss = cov[c[2]]
                e["backup"] = {"name": sub[3]["name"], "pos": sub[1], "kind": sub[3]["kind"], "pts": round(pts, 1)} if sub \
                    else {"name": None, "pts": round(pts, 1)}
                e["miss"] = round(100 * miss)
            out.append(e)
        return out

    starting = {c[2] for _, c in sa}
    bench = sorted((entry(points_path(lg, a)[y], a["pos"], a) for a in after
                    if a["kind"] == "player" and a["pos"] in POSITIONS and (a["kind"], a["id"]) not in starting), key=lambda e: -e["pts"])
    gone = [{"kind": a["kind"], "id": a["id"], "name": a["name"], "pos": a["pos"], "value": a["value"],
             "pts": round(points_path(lg, a)[y], 1) if a["kind"] == "player" else None}
            for a in before if (a["kind"], a["id"]) not in has]
    picks = []
    for a in sorted((a for a in after if a["kind"] == "pick"), key=lambda a: (a["season"], a["round"], -a["value"])):
        p = {"kind": "pick", "id": a["id"], "name": a["name"], "season": a["season"], "round": a["round"], "value": a["value"],
             "new": (a["kind"], a["id"]) not in had, "plays": points_path(lg, a)[y] is not None, "target": None}
        use = next(((s, c) for s, c in sa if c[2] == ("pick", a["id"])), None)
        if use:
            s, c = use
            _, without = fill(lg, candidates(lg, [x for x in after if x is not a], y), detail=True, y=y)
            p.update(target=c[1], slot=s, pts=round(c[0], 1), hit=_hit(lg, c[1], a["round"]),
                     instead=[{"name": c2[3]["name"], "pos": c2[1], "pts": round(c2[0], 1)} for _, c2 in without if c2[2] not in starting],
                     prospects=_near_pick(lg, a, c[1]))
        picks.append(p)
    need = 2 if lg.superflex else 1
    return {"year": "Now" if y == 0 else str(lg.season + y), "y": y, "points": [round(tb, 1), round(ta, 1)],
            "depth": [round(db, 1), round(da, 1)],
            "slots": [{"slot": s, "before": b, "after": x} for s, b, x in zip(_slots(lg)["order"], by_slot(sb), by_slot(sa, cover))],
            "bench": bench, "gone": gone, "picks": picks,
            "qb": {"need": need, "line": round(qb_line(lg, y), 1), "before": starting_qbs(lg, sb, y), "after": starting_qbs(lg, sa, y),
                   "from_picks": sum(1 for _, c in sa if c[1] == "QB" and c[3]["kind"] == "pick" and c[0] >= qb_line(lg, y))}}
