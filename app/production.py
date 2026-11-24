"""Projected fantasy points per week from dynasty values: what a player at that position,
value and age scores in this league.

The rebuild timeline and the trade plans rank lineups in future seasons. Adding up dynasty
values for that goes wrong in two ways. A value is the price of a player's whole future, not
his points that year, so a backup QB worth 500 "fills" a superflex slot at a small loss
next to a starter. And values aren't on one points scale across positions and ages: a
33-year-old QB worth 2,000 can outscore a 22-year-old WR worth 4,000 by double.

So a player's value in a season (the age curves' expected value) becomes expected points per
week, with curves fit on this season's results in this league's scoring:

    points per week = f_pos(value) x exp(b_pos x (age - 26)) x rookie_pos (first season only)

- f_pos: average points per week of players at that position and value. Weeks a player
  didn't play count as 0, so backups land near 0. Smoothed across nearby values, and never
  lower for a higher value.
- exp(b x (age - 26)): older players score more than their value suggests (it's discounted
  for a short career), younger ones less. b is fit per position; the term stops growing at
  34, so a very old player's projection falls with his value.
- rookie_pos: a first-year player scores less again (QBs and TEs most), pulled toward a
  typical rate when this season's rookies are few.

This season itself uses FantasyCalc's redraft values (this season's production, injuries
included) through their own curve. With fewer than MIN_WEEKS weeks played, last season's
results stand in; with no results at all, rough built-in curves do.

Two more numbers per position, for bench depth (future.fill):
- avail: the share of weeks the position's top players (by redraft value: QB 24, RB 36,
  WR 48, TE 16 per 12 teams) actually played, byes and injuries included. A starter's
  projection already counts his missed weeks as 0; in those weeks a bench player starts.
- repl: the waiver wire, what the second-best unrostered player there projects to score.
"""
from __future__ import annotations

import math

from . import opportunity, playerstats
from .league import _age

POS = ("QB", "RB", "WR", "TE")
MIN_WEEKS = 4
BW = 0.35                      # kernel width in log(value + 100)
GRID = [math.log(100) + i * (math.log(12100) - math.log(100)) / 59 for i in range(60)]
PRIME = 26.0
AGE_SPAN = (-6.0, 8.0)         # the age term stops changing below 20 and above 34
AGE_MULT = (0.5, 2.5)
BETAS = [i / 200 for i in range(-10, 41)]   # -0.05 .. 0.20 per year
ROOKIE_PRIOR = {"QB": 0.5, "RB": 0.85, "WR": 0.8, "TE": 0.6}
ROOKIE_PRIOR_W = 20.0          # in predicted points per week: a few rookie starters' worth
QB_LINE_RANK = 30              # "starting-caliber QB": projects at least like the 30th-best QB today
AVAIL_TOP = {"QB": 24, "RB": 36, "WR": 48, "TE": 16}  # per 12 teams: the players whose weeks played set availability
DEFAULT_AVAIL = {"QB": 0.88, "RB": 0.78, "WR": 0.82, "TE": 0.82}
REPL_RANK = 2                  # the waiver wire: the 2nd-best unrostered player at the position
# Rough curves (value -> points per week, prime age) for when no results can be loaded.
DEFAULT = {
    "QB": [(0, 0), (500, 1.5), (1000, 4), (2000, 9), (4000, 15), (7000, 19), (10000, 23)],
    "RB": [(0, 0), (500, 2), (1000, 4), (2000, 8), (3000, 12), (5000, 15), (9000, 20)],
    "WR": [(0, 0), (500, 2.5), (1000, 5), (2000, 7.5), (3000, 10), (5000, 13.5), (9000, 17)],
    "TE": [(0, 0), (500, 2.5), (1000, 5.5), (2000, 8), (3000, 9), (5000, 12), (8000, 14.5)],
}
DEFAULT_BETA = {"QB": 0.07, "RB": 0.08, "WR": 0.06, "TE": 0.07}


def _x(v: float) -> float:
    return math.log(max(v, 0.0) + 100)


def _pav(ys: list[float], ws: list[float]) -> list[float]:
    """Weighted isotonic (never-decreasing) fit: pool adjacent violators."""
    blocks: list[list[float]] = []
    for y, w in zip(ys, ws):
        blocks.append([y * w, w, 1])
        while len(blocks) > 1 and blocks[-2][0] / blocks[-2][1] > blocks[-1][0] / blocks[-1][1]:
            s, w2, n = blocks.pop()
            blocks[-1][0] += s
            blocks[-1][1] += w2
            blocks[-1][2] += n
    out: list[float] = []
    for s, w, n in blocks:
        out += [s / w] * int(n)
    return out


def _smooth(K: list[list[float]], ys: list[float], ws: list[float]) -> list[float]:
    """Kernel regression on GRID (K[g][i] = kernel weight of point i at grid point g), made
    never-decreasing. Grid points with no data borrow from their neighbors."""
    est, dens = [], []
    for row in K:
        s = sum(k * w for k, w in zip(row, ws))
        sy = sum(k * w * y for k, w, y in zip(row, ws, ys))
        est.append(sy / s if s > 1e-9 else None)
        dens.append(max(s, 1e-9))
    known = [i for i, e in enumerate(est) if e is not None]
    if not known:
        return [0.0] * len(GRID)
    for i, e in enumerate(est):
        if e is None:
            est[i] = est[min(known, key=lambda j: abs(j - i))]
    return [max(0.0, v) for v in _pav(est, dens)]


def at(curve: list[float], v: float) -> float:
    """A fitted curve's value at dynasty value v (linear between grid points)."""
    x = _x(v)
    if x <= GRID[0]:
        return curve[0]
    if x >= GRID[-1]:
        return curve[-1]
    step = GRID[1] - GRID[0]
    i = min(int((x - GRID[0]) / step), len(GRID) - 2)
    t = (x - GRID[i]) / step
    return curve[i] * (1 - t) + curve[i + 1] * t


def _default_curve(pos: str) -> list[float]:
    pts = DEFAULT[pos]
    out = []
    for g in GRID:
        v = math.exp(g) - 100
        for (v0, p0), (v1, p1) in zip(pts, pts[1:]):
            if v <= v1:
                out.append(p0 + (p1 - p0) * (v - v0) / (v1 - v0))
                break
        else:
            out.append(pts[-1][1])
    return out


def _results(lg) -> tuple[int | None, dict, int, dict]:
    """(season, pid -> points per week, weeks, pid -> games played) from the latest season with
    MIN_WEEKS played."""
    for season in (lg.season, lg.season - 1):
        try:
            weeks = len(opportunity.weeks_done(season))
            if weeks < MIN_WEEKS:
                continue
            rows = playerstats.seasons(lg, season)
        except Exception:  # stats feed down: try the season before, then the built-in curves
            continue
        return season, {pid: r["pts"] / weeks for pid, r in rows.items()}, weeks, {pid: r.get("gp") or 0 for pid, r in rows.items()}
    return None, {}, 0, {}


def fit(lg) -> dict:
    """The fitted model: curves, age slopes, rookie rates and the starting-QB line."""
    season, ppw, weeks, gp = _results(lg)
    back = 0 if season is None or season == lg.season else lg.season - season  # last season's results: ages then
    db, vals = lg.players_db, lg.values
    M = {"season": season, "weeks": weeks, "curve": {}, "rcurve": {}, "beta": {}, "rookie": {}, "n": {}}
    for pos in POS:
        rows = []
        for pid, v in vals.player_value.items():
            p = db.get(pid) or {}
            if p.get("position") != pos or v <= 0:
                continue
            age, ye = _age(p), p.get("years_exp")
            if back:
                if not ye:  # not in the league last season
                    continue
                age, ye = (age - back if age else None), ye - back
            rows.append((v, vals.redraft.get(pid, 0.0), ppw.get(pid, 0.0), age or PRIME, (ye or 0) == 0))
        M["n"][pos] = len(rows)
        if season is None or len(rows) < 20:
            M["curve"][pos] = M["rcurve"][pos] = _default_curve(pos)
            M["beta"][pos], M["rookie"][pos] = DEFAULT_BETA[pos], ROOKIE_PRIOR[pos]
            continue
        ys = [r[2] for r in rows]
        K = [[math.exp(-0.5 * ((_x(r[0]) - g) / BW) ** 2) for r in rows] for g in GRID]
        beta, rk = 0.0, ROOKIE_PRIOR[pos]
        for _ in range(3):  # backfit: curve given the age/rookie terms, then those given the curve
            adj = [_age_mult(beta, r[3]) * (rk if r[4] else 1.0) for r in rows]
            curve = _smooth(K, [y / a for y, a in zip(ys, adj)], adj)
            base = [at(curve, r[0]) for r in rows]
            vets = [(y, b, r[3]) for y, b, r in zip(ys, base, rows) if not r[4] and b >= 1]
            beta = min(BETAS, key=lambda bt: sum((y - b * _age_mult(bt, a)) ** 2 for y, b, a in vets))
            rook = [(y, b * _age_mult(beta, r[3])) for y, b, r in zip(ys, base, rows) if r[4] and b >= 1]
            rk = (sum(y for y, _ in rook) + ROOKIE_PRIOR_W * ROOKIE_PRIOR[pos]) / (sum(p for _, p in rook) + ROOKIE_PRIOR_W)
            rk = min(max(rk, 0.3), 1.1)
        M["curve"][pos], M["beta"][pos], M["rookie"][pos] = curve, beta, rk
        Kr = [[math.exp(-0.5 * ((_x(r[1]) - g) / BW) ** 2) for r in rows] for g in GRID]
        M["rcurve"][pos] = _smooth(Kr, ys, [1.0] * len(rows))
    # Starting-caliber QB: projects at least like the QB_LINE_RANK-th best QB today.
    qbs, qbs_now = [], []
    for pid, v in vals.player_value.items():
        p = db.get(pid) or {}
        if p.get("position") == "QB" and v > 0:
            qbs.append(points(M, "QB", v, _age(p), p.get("years_exp")))
            qbs_now.append(now(M, "QB", vals.redraft.get(pid, 0.0)))
    line = lambda xs: sorted(xs, reverse=True)[min(QB_LINE_RANK, len(xs)) - 1] if xs else 6.0
    M["qb_line"], M["qb_line_now"] = line(qbs), line(qbs_now)
    M["avail"], M["repl"] = _availability(lg, gp, weeks if season is not None else 0), _waiver_level(lg, M)
    return M


def _availability(lg, gp: dict, weeks: int) -> dict:
    """Share of weeks the top players at each position played (byes and injuries included)."""
    db, vals = lg.players_db, lg.values
    scale = max(len(getattr(lg, "teams", {}) or {}), 1) / 12
    out = {}
    for pos in POS:
        top = sorted((r, pid) for pid, r in vals.redraft.items() if (db.get(pid) or {}).get("position") == pos and r > 0)[::-1]
        k = max(4, round(AVAIL_TOP[pos] * scale))
        share = [min(1.0, gp.get(pid, 0) / weeks) for _, pid in top[:k]] if weeks else []
        out[pos] = round(sum(share) / len(share), 3) if len(share) >= 4 else DEFAULT_AVAIL[pos]
    return out


def _waiver_level(lg, M: dict) -> dict:
    """pos -> [this season, later seasons]: what the REPL_RANK-th best unrostered player
    projects to score per week."""
    db, vals = lg.players_db, lg.values
    rostered = {a["id"] for t in (getattr(lg, "teams", {}) or {}).values() for a in t["players"]}
    out = {}
    for pos in POS:
        now_, later = [], []
        for pid, v in vals.player_value.items():
            p = db.get(pid) or {}
            if p.get("position") != pos or pid in rostered:
                continue
            now_.append(now(M, pos, vals.redraft.get(pid, 0.0)))
            later.append(points(M, pos, v, _age(p), p.get("years_exp")))
        pick = lambda xs: round(sorted(xs, reverse=True)[REPL_RANK - 1], 2) if len(xs) >= REPL_RANK else 0.0
        out[pos] = [pick(now_), pick(later)]
    return out


def _age_mult(beta: float, age: float | None) -> float:
    d = min(max((age or PRIME) - PRIME, AGE_SPAN[0]), AGE_SPAN[1])  # past 34, age only costs (via value)
    return min(max(math.exp(beta * d), AGE_MULT[0]), AGE_MULT[1])


def points(M: dict, pos: str, value: float, age: float | None, years_exp: int | None) -> float:
    """Expected points per week for a player at this position, value, age and experience."""
    if pos not in M["curve"]:
        return 0.0
    out = at(M["curve"][pos], value) * _age_mult(M["beta"][pos], age)
    return out * M["rookie"][pos] if (years_exp or 0) <= 0 else out


def now(M: dict, pos: str, redraft: float) -> float:
    """This season's expected points per week, from the redraft value."""
    return at(M["rcurve"][pos], redraft) if pos in M["rcurve"] else 0.0


def model(lg) -> dict:
    """The league's model, fit once per league build (a Planned view shares its league's)."""
    real = getattr(lg, "_lg", lg)
    M = real.__dict__.get("_points_model")
    if M is None:
        M = fit(real)
        real._points_model = M
    return M
