"""Season stats for the player page: a game log and season totals with positional ranks.

Points are each week's Sleeper box scores scored with this league's settings, so ranks match
what the league actually rewards (superflex QB scoring, TE premium and so on). Projections are
Sleeper's for that week, also in league scoring. A week without a stat line is a bye when his
team didn't play, otherwise a missed game (Sleeper marks inactive players as active, so injuries
and healthy scratches look the same).

The hover card adds earlier seasons from Sleeper's season totals: one download per season
instead of eighteen, and the same points, because league scoring is a straight sum of stats
times their weights (per-game bonuses arrive as counted stats too).
"""
from __future__ import annotations

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from . import lineup, opportunity, sleeper
from .cache import cached
from .live import stat_line

POS = ("QB", "RB", "WR", "TE")
PAST_TTL = 30 * 86400  # past weeks' projections don't change
URL = "https://api.sleeper.com/stats/nfl/{season}/{week}?season_type=regular" + "".join(f"&position[]={p}" for p in POS)


def week_stats(season: int, week: int, ttl: int | None) -> dict:
    """player_id -> {team, opp, date, stats} for one week's box scores."""
    def fetch():
        rows = lineup._http.get(URL.format(season=season, week=week)).json() or []
        return {r["player_id"]: {"team": r.get("team"), "opp": r.get("opponent"), "date": r.get("date"),
                                 "stats": r.get("stats") or {}} for r in rows if r.get("player_id")}
    return cached(f"wkstats:{season}:{week}", ttl, fetch)


def stats_season(lg) -> int:
    """The league's season, or the one before until its first week is done."""
    return lg.season if opportunity.weeks_done(lg.season) else lg.season - 1


def build(lg, season: int) -> dict:
    """Every completed week of a season: box scores, projections, league points and weekly
    positional ranks, plus each player's season points and games."""
    weeks = opportunity.weeks_done(season)
    past = season < int(sleeper.nfl_state().get("season") or 0)
    ttl = lambda w: None if past else 6 * 3600 if w == weeks[-1] else 7 * 86400  # recent weeks get stat corrections
    with ThreadPoolExecutor(max_workers=6) as pool:
        rows = dict(zip(weeks, pool.map(lambda w: week_stats(season, w, ttl(w)), weeks)))
        proj = dict(zip(weeks, pool.map(lambda w: lineup.projections(season, w, None if past else PAST_TTL), weeks)))
    sc = lg.info.get("scoring_settings") or {}
    pos_of = lambda pid: (lg.players_db.get(pid) or {}).get("position")
    pts, rank, played, tot = {}, {}, {}, defaultdict(lambda: [0.0, 0])
    for w, R in rows.items():
        pts[w] = {pid: lineup.score(r["stats"], sc) for pid, r in R.items() if r["stats"].get("gp")}
        played[w] = {t for pid in pts[w] for t in (R[pid]["team"], R[pid]["opp"])}
        by = defaultdict(list)
        for pid, p in pts[w].items():
            by[pos_of(pid)].append((p, pid))
            tot[pid][0] += p
            tot[pid][1] += 1
        rank[w] = {pid: i + 1 for xs in by.values() for i, (_, pid) in enumerate(sorted(xs, reverse=True))}
    return {"season": season, "weeks": weeks, "rows": rows, "proj": proj, "pts": pts, "rank": rank, "played": played, "tot": dict(tot)}


def player(lg, pid: str, S: dict) -> dict | None:
    """One player's game log and season summary from build()."""
    pos_of = lambda q: (lg.players_db.get(q) or {}).get("position")
    pos = pos_of(pid)
    if pos not in POS or not S["weeks"]:
        return None
    sc = lg.info.get("scoring_settings") or {}
    games, totals, team = [], defaultdict(float), None
    for w in S["weeks"]:
        r, pr = S["rows"][w].get(pid), S["proj"][w].get(pid)
        proj = round(lineup.score(pr["stats"], sc), 1) if pr and pr["stats"] else None
        if pid in S["pts"][w]:
            st, team = r["stats"], r["team"]
            for k, v in st.items():
                if isinstance(v, (int, float)):
                    totals[k] += v
            games.append({"week": w, "status": "played", "opp": r["opp"], "team": r["team"],
                          "pts": round(S["pts"][w][pid], 1), "proj": proj, "rank": S["rank"][w][pid], "line": stat_line(pos, st),
                          "snap_pct": round(100 * st.get("off_snp", 0) / st["tm_off_snp"]) if st.get("tm_off_snp") else None})
        else:
            t = (r or {}).get("team") or team or (lg.players_db.get(pid) or {}).get("team")
            status = "no_team" if not t else "bye" if t not in S["played"][w] else "out"
            games.append({"week": w, "status": status, "opp": (r or {}).get("opp")})

    played = [g for g in games if g["status"] == "played"]
    total, gp = S["tot"].get(pid, (0.0, 0))
    peers = [v for q, v in S["tot"].items() if pos_of(q) == pos]
    min_g = max(1, len(S["weeks"]) // 2)  # per-game ranks need half the weeks played
    ppg = total / gp if gp else None
    with_proj = [g for g in played if g["proj"] is not None]
    return {
        "season": S["season"], "weeks": len(S["weeks"]), "pos": pos, "games": games,
        "gp": gp, "pts": round(total, 1), "ppg": round(ppg, 1) if ppg is not None else None,
        "pts_rank": 1 + sum(1 for p, _ in peers if p > total) if gp else None,
        "ppg_rank": 1 + sum(1 for p, n in peers if n >= min_g and p / n > ppg) if gp >= min_g else None, "min_games": min_g,
        "top12": sum(1 for g in played if g["rank"] <= 12), "top24": sum(1 for g in played if g["rank"] <= 24),
        "beat_proj": sum(1 for g in with_proj if g["pts"] > g["proj"]), "n_proj": len(with_proj),
        "snap_pct": round(100 * totals["off_snp"] / totals["tm_off_snp"]) if totals["tm_off_snp"] else None,
        "line": stat_line(pos, totals), "per_game": {k: round(totals[k] / gp, 1) for k in ("pass_att", "pass_yd", "rush_att", "rush_yd", "rec_tgt", "rec", "rec_yd") if gp and totals[k]},
    }


# ---------------------------------------------------------------- hover cards
SEASON_URL = "https://api.sleeper.com/stats/nfl/{season}?season_type=regular" + "".join(f"&position[]={p}" for p in POS)
NOT_STATS = ("pos_rank_", "rank_", "pts_")  # Sleeper's own ranks and standard-format points


def season_totals(season: int) -> dict:
    """player_id -> {team, stats} with whole regular-season totals, in one download. A finished
    season never changes, so it's cached for good."""
    past = season < int(sleeper.nfl_state().get("season") or 0)

    def fetch():
        rows = lineup._http.get(SEASON_URL.format(season=season)).json() or []
        return {r["player_id"]: {"team": r.get("team"), "stats": {k: v for k, v in (r.get("stats") or {}).items()
                                                                   if isinstance(v, (int, float)) and not k.startswith(NOT_STATS)}}
                for r in rows if r.get("player_id") and (r.get("stats") or {}).get("gp")}
    return cached(f"seasontot:{season}", None if past else 6 * 3600, fetch)


def seasons(lg, season: int) -> dict:
    """pid -> his season in this league's scoring: games, points, per game, a box-score line and
    positional finishes (per game only among players with half the season's games)."""
    sc = lg.info.get("scoring_settings") or {}
    pos_of = lambda q: (lg.players_db.get(q) or {}).get("position")
    rows, by = {}, defaultdict(list)
    for pid, r in season_totals(season).items():
        pos = pos_of(pid)
        if pos not in POS:
            continue
        st, gp = r["stats"], int(r["stats"]["gp"])
        pts = lineup.score(st, sc)
        rows[pid] = {"season": season, "team": r["team"], "gp": gp, "pts": round(pts, 1), "ppg": round(pts / gp, 1),
                     "line": stat_line(pos, st), "_ppg": pts / gp}
        by[pos].append(pid)
    min_g = max(1, len(opportunity.weeks_done(season)) // 2)
    for pids in by.values():
        for i, pid in enumerate(sorted(pids, key=lambda q: -rows[q]["pts"])):
            rows[pid]["pts_rank"] = i + 1
        for i, pid in enumerate(sorted((q for q in pids if rows[q]["gp"] >= min_g), key=lambda q: -rows[q]["_ppg"])):
            rows[pid]["ppg_rank"] = i + 1
    return rows


def card(lg, pid: str, S: dict, past: list[tuple[int, dict]]) -> dict:
    """The hover card's stats: his last five weeks of this season (from build()) and up to three
    seasons, newest first. Seasons before his first game are left off; a season he missed after
    that shows as zero games."""
    me = player(lg, pid, S)
    recent, rows = [], []
    if me:
        recent = [{k: g.get(k) for k in ("week", "status", "opp", "pts", "rank", "line")} for g in me["games"][-5:]][::-1]
        team = next((g["team"] for g in reversed(me["games"]) if g["status"] == "played"), None)
        rows.append({"season": me["season"], "team": team, "gp": me["gp"], "pts": me["pts"], "ppg": me["ppg"],
                     "pts_rank": me["pts_rank"], "ppg_rank": me["ppg_rank"], "line": me["line"],
                     "in_progress": me["weeks"] < 18})
    else:
        rows.append({"season": S["season"], "gp": 0, "in_progress": len(S["weeks"]) < 18})
    for season, R in past:
        rows.append({k: v for k, v in R[pid].items() if not k.startswith("_")} if pid in R else {"season": season, "gp": 0})
    while rows and not rows[-1]["gp"]:
        rows.pop()
    return {"season": S["season"], "recent": recent, "seasons": rows}
