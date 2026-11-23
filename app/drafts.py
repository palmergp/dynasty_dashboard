"""Draft performance, retention and roster construction.

- Every completed draft in the league's history (startup and rookie) is credited to the
  roster that made each pick.
- Sleeper doesn't timestamp individual picks, so each pick's date is interpolated
  between the draft's start and its last pick by pick number. This matters for slow
  startup drafts that run for weeks.
- Values over time come from history.value_history (DynastyProcess weekly snapshots).
- Roster construction uses each current player's most recent acquisition by his
  current team: startup draft, rookie draft, trade, or waivers/free agency.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict

from . import history, sleeper

SOURCES = ("startup", "rookie", "trade", "waiver")
SOURCE_LABELS = {"startup": "Startup draft", "rookie": "Rookie draft", "trade": "Trade", "waiver": "Waivers / FA"}


def _ms_to_date(ms) -> dt.date:
    return dt.datetime.fromtimestamp(ms / 1000).date()


def _drafts(lg) -> list[dict]:
    out = []
    for l in sleeper.league_chain(lg.cfg["league_id"]):
        for d in sleeper.cached_drafts(l["league_id"]):
            if d.get("status") != "complete" or not sleeper.draft_in_scope(l, d):
                continue
            full = sleeper.draft(d["draft_id"])
            picks = [{**p, "roster_id": sleeper.rid(l, p["roster_id"])}
                     for p in sleeper.draft_picks(d["draft_id"], True) if p.get("player_id")]
            if not picks:
                continue
            startup = sleeper.is_startup(l, d)
            start = full.get("start_time") or full.get("created")
            end = full.get("last_picked") or start
            n = max(p["pick_no"] for p in picks)
            for p in picks:
                frac = (p["pick_no"] - 1) / (n - 1) if n > 1 else 0
                p["_ms"] = start + frac * (end - start)
            out.append({
                "id": d["draft_id"], "season": int(d["season"]), "kind": "startup" if startup else "rookie",
                "label": f"{d['season']} {'Startup' if startup else 'Rookie'} draft",
                "start": _ms_to_date(start).isoformat(), "end": _ms_to_date(end).isoformat(),
                "rounds": (d.get("settings") or {}).get("rounds"), "picks": picks,
            })
    out.sort(key=lambda d: d["start"])
    return out


def _events(lg, drafts) -> list[tuple]:
    """(ms, player_id, roster_id, source, kind, tx) for every add/drop, oldest first.
    tx is the Sleeper transaction (None for draft picks)."""
    ev = []
    for d in drafts:
        for p in d["picks"]:
            ev.append((p["_ms"], p["player_id"], p["roster_id"], d["kind"], "add", None))
    for tx in sleeper.all_transactions(lg.cfg["league_id"]):
        ms = tx.get("status_updated") or tx.get("created") or 0
        src = "trade" if tx["type"] == "trade" else "waiver"  # waiver, free_agent, commissioner
        for pid, rid in (tx.get("drops") or {}).items():
            ev.append((ms - 1, pid, rid, src, "drop", tx))  # a drop precedes an add in the same move
        for pid, rid in (tx.get("adds") or {}).items():
            ev.append((ms, pid, rid, src, "add", tx))
    ev.sort(key=lambda e: e[0])
    return ev


def _value_at(series: list, dates: list[str], day: str):
    """Value at the last snapshot on/before day; else the first one after (rookies)."""
    best = None
    for d, v in zip(dates, series):
        if d <= day:
            if v is not None:
                best = v
        elif best is not None:
            break
        elif v is not None:
            return v
    return best if best is not None else 0.0


def context(lg) -> tuple[list, dict, list]:
    """(drafts, value history, add/drop events), computed once per League build and
    shared by the draft and waiver reports."""
    ctx = getattr(lg, "_draft_ctx", None)
    if ctx is None:
        drafts = _drafts(lg)
        start = dt.date.fromisoformat(drafts[0]["start"]) if drafts else dt.date(lg.season, 1, 1)
        hist = history.value_history(lg, start - dt.timedelta(days=14))
        ctx = lg._draft_ctx = (drafts, hist, _events(lg, drafts))
    return ctx


def analyze(lg) -> dict:
    drafts, hist, events = context(lg)
    if not drafts:
        return {"drafts": [], "teams": [], "picks": [], "dates": [], "construction": []}
    dates, hv = hist["dates"], hist["values"]

    owner_now = {a["id"]: t["roster_id"] for t in lg.teams.values() for a in t["players"]}
    mgr = {rid: t["manager"] for rid, t in lg.teams.items()}
    from . import tendencies
    names = tendencies._manager_names(lg)
    season_owner = {}  # (season, roster) -> user who managed it then
    for l in sleeper.league_chain(lg.cfg["league_id"]):
        for r in sleeper.rosters(l["league_id"]):
            season_owner[(int(l["season"]), sleeper.rid(l, r["roster_id"]))] = r.get("owner_id")
    # Production: points in starting lineups (this league's scoring), and total return at the
    # same value-per-point rate the trade report uses, so draft and trade grades compare.
    from . import retro, waivers
    starts = waivers._start_points(lg)
    by_player = defaultdict(list)  # player -> [(season, week, roster, points)]
    for (season, rid, pid), wk in starts.items():
        by_player[pid].extend((season, w, rid, x) for w, x in wk)
    try:
        rates = retro.point_rates(lg)
    except Exception:
        rates = dict(retro.POINT_RATES)

    # ---- every drafted player
    picks = []
    for d in drafts:
        for p in d["picks"]:
            pid, rid = p["player_id"], p["roster_id"]
            info = lg.players_db.get(pid) or {}
            series = hv.get(pid) or [None] * len(dates)
            day = _ms_to_date(p["_ms"]).isoformat()
            dv = _value_at(series, dates, day)
            now = next((v for v in reversed(series) if v is not None), 0.0)
            # Only plot from the pick date onward.
            plotted = [round(v) if v is not None and dd >= day else None for dd, v in zip(dates, series)]
            left = next(((e[0], e[3], e[5]) for e in events if e[1] == pid and e[2] == rid and e[4] == "drop" and e[0] > p["_ms"]), None)
            cur = owner_now.get(pid)
            if cur == rid:
                status = "On roster"
            elif left:
                how = "Traded" if left[1] == "trade" else "Dropped"
                status = f"{how} {_ms_to_date(left[0]).isoformat()}" + (f" · now {mgr.get(cur)}" if cur else "")
            else:
                status = f"Now {mgr.get(cur)}" if cur else "Not rostered"
            # Points for the drafting team until they let him go; points in anyone's lineup since.
            stop = (int(left[2]["season"]), left[2].get("leg") or 0) if left and left[2] else (9999, 99)
            first = (d["season"], 0)
            pts_them = sum(x for se, w, r, x in by_player.get(pid, []) if r == rid and first <= (se, w) <= stop)
            pts_all = sum(x for se, w, r, x in by_player.get(pid, []) if (se, w) >= first)
            exit_value = _value_at(series, dates, _ms_to_date(left[0]).isoformat()) if left and cur != rid else now
            ret = pts_them * rates.get(info.get("position") or "", 0.0) + exit_value
            picks.append({
                "points": round(pts_them, 1), "points_all": round(pts_all, 1), "total_return": round(ret),
                "kept_value": round(exit_value), "tr_change": round(ret - dv),
                "draft_id": d["id"], "draft": d["label"], "kind": d["kind"], "round": p["round"], "pick_no": p["pick_no"],
                "slot": p["draft_slot"], "roster_id": rid, "manager": mgr.get(rid, f"Team {rid}"),
                "player_id": pid, "name": info.get("full_name") or pid, "pos": info.get("position") or "?",
                "date": day, "draft_value": round(dv), "now_value": round(now), "change": round(now - dv),
                "history": plotted, "on_roster": cur == rid, "in_league": cur is not None, "status": status,
                "user_id": p.get("picked_by") or season_owner.get((d["season"], rid)),
                "drafter": names.get(p.get("picked_by") or season_owner.get((d["season"], rid))) or mgr.get(rid, f"Team {rid}"),
                "current_rid": cur,
            })

    _grade(picks)

    # ---- per-team aggregates & series
    teams = []
    keys = [d["id"] for d in drafts] + ["all"]
    for rid, t in lg.teams.items():
        mine = [p for p in picks if p["roster_id"] == rid]
        per = {}
        for key in keys:
            ps = mine if key == "all" else [p for p in mine if p["draft_id"] == key]
            if not ps:
                continue
            tot, idx = [], []
            for i, day in enumerate(dates):
                live = [p for p in ps if p["date"] <= day]
                if not live:
                    tot.append(None)
                    idx.append(None)
                    continue
                s = sum(p["history"][i] or 0 for p in live)
                base = sum(p["draft_value"] for p in live) or 1
                tot.append(round(s))
                idx.append(round(s / base * 100, 1))
            dvs = sum(p["draft_value"] for p in ps)
            nows = sum(p["now_value"] for p in ps)
            best = max(ps, key=lambda p: p["change"])
            worst = min(ps, key=lambda p: p["change"])
            trs = sum(p["total_return"] for p in ps)
            per[key] = {
                "vs_league_pct": round(sum(p["vs_league"] for p in ps) / (dvs or 1) * 100, 1),
                "points": round(sum(p["points"] for p in ps), 1), "total_return": round(trs),
                "tr_change_pct": round((trs - dvs) / (dvs or 1) * 100, 1),
                "n": len(ps), "draft_value": round(dvs), "now_value": round(nows),
                "change_pct": round((nows - dvs) / (dvs or 1) * 100, 1),
                "retained": sum(p["on_roster"] for p in ps), "in_league": sum(p["in_league"] for p in ps),
                "retained_pct": round(sum(p["on_roster"] for p in ps) / len(ps) * 100),
                "retained_value": round(sum(p["now_value"] for p in ps if p["on_roster"])),
                "best": {"player_id": best.get("player_id"), "name": best["name"], "pos": best["pos"], "change": best["change"]},
                "worst": {"player_id": worst.get("player_id"), "name": worst["name"], "pos": worst["pos"], "change": worst["change"]},
                "series": tot, "index": idx,
            }
        teams.append({"roster_id": rid, "manager": t["manager"], "team_name": t["team_name"], "drafts": per})

    return {
        "dates": dates, "drafts": [{k: v for k, v in d.items() if k != "picks"} for d in drafts],
        "teams": teams, "picks": picks, "construction": _construction(lg, events),
        "drafters": drafters(picks, {t["owner_id"] for t in lg.teams.values()}),
        "owners": {str(t["roster_id"]): t["owner_id"] for t in lg.teams.values()},
        "source": "DynastyProcess weekly snapshots, mapped to the app's value scale",
        # Drafts before the first snapshot are valued as of that snapshot, not draft day.
        "history_start": dates[0] if dates else None,
        "early_drafts": [d["label"] for d in drafts if dates and d["start"] < dates[0]],
    }


def _construction(lg, events) -> list[dict]:
    last_add = {}
    for ms, pid, rid, src, kind, _ in events:
        if kind == "add":
            last_add[(pid, rid)] = (ms, src)
    out = []
    for rid, t in lg.teams.items():
        counts, vals, players = defaultdict(int), defaultdict(float), []
        for a in t["players"]:
            ms, src = last_add.get((a["id"], rid), (None, "waiver"))
            counts[src] += 1
            vals[src] += a["value"]
            players.append({"id": a["id"], "name": a["name"], "pos": a["pos"], "value": a["value"], "source": src,
                            "date": _ms_to_date(ms).isoformat() if ms else None})
        total_v = sum(vals.values()) or 1
        out.append({
            "roster_id": rid, "manager": t["manager"], "n": len(t["players"]),
            "counts": {s: counts[s] for s in SOURCES},
            "values": {s: round(vals[s]) for s in SOURCES},
            "value_pct": {s: round(vals[s] / total_v * 100, 1) for s in SOURCES},
            "players": sorted(players, key=lambda p: -p["value"]),
        })
    return out

# ---------------------------------------------------------------- draft grades and drafter profiles
MIN_PICKS = 3       # fewer picks than this in a view: listed but not ranked
SHRINK = 20         # ranking score = vs. league x picks / (picks + SHRINK): a few lucky picks don't top the list
# Letter grade from the ranking score (return vs. the league, shrunk for short records), so
# a short record drifts toward a C. Rookie drafts are the grade; startup drafts are separate.
GRADES = [(7, "A"), (3, "B"), (-3, "C"), (-7, "D")]


def letter(score: float | None) -> str | None:
    if score is None:
        return None
    return next((g for cut, g in GRADES if score >= cut), "F")
BUST = 0.5          # got back less than half the draft-day value
POSITIONS = ("QB", "RB", "WR", "TE")


def _grade(picks: list[dict]) -> None:
    """Each pick's return vs. the league: its total return minus what the average pick in the
    same draft and round returned for the same draft-day value. Market swings that hit every
    team (a whole class aging, the market moving) cancel out, so drafts compare fairly."""
    groups = defaultdict(lambda: [0.0, 0.0])
    for p in picks:
        g = groups[(p["draft_id"], p["round"])]
        g[0] += p["total_return"]
        g[1] += p["draft_value"]
    for p in picks:
        tr, dv = groups[(p["draft_id"], p["round"])]
        avg = tr / dv if dv else 1.0
        p["expected"] = round(p["draft_value"] * avg)
        p["vs_league"] = round(p["total_return"] - p["draft_value"] * avg)


def _summary(ps: list[dict]) -> dict:
    dv = sum(p["draft_value"] for p in ps) or 1
    return {"n": len(ps), "capital": round(sum(p["draft_value"] for p in ps)), "total_return": round(sum(p["total_return"] for p in ps)),
            "return_pct": round((sum(p["total_return"] for p in ps) - dv) / dv * 100, 1),
            "vs_league_pct": round(sum(p["vs_league"] for p in ps) / dv * 100, 1),
            "beat_rate": round(sum(p["vs_league"] > 0 for p in ps) / len(ps) * 100) if ps else 0,
            "hit_rate": round(sum(p["total_return"] >= p["draft_value"] for p in ps) / len(ps) * 100) if ps else 0,
            "bust_rate": round(sum(p["total_return"] < BUST * p["draft_value"] for p in ps) / len(ps) * 100) if ps else 0,
            "points": round(sum(p["points"] for p in ps), 1)}


def _brief(p: dict) -> dict:
    return {k: p.get(k) for k in ("player_id", "name", "pos", "draft", "round", "pick_no", "draft_value", "total_return", "vs_league", "points")}


def drafters(picks: list[dict], current: set) -> dict:
    """kind ('rookie' | 'startup') -> drafter profiles, best first. The two are kept apart: a
    startup draft is a different exercise, and rookie drafts are what grade a drafter. Ranked by
    return vs. the league (weighted by draft capital), scaled by picks / (picks + SHRINK) so a short
    record counts less. Credited to whoever made each pick."""
    out = {}
    for kind in ("rookie", "startup"):
        by = defaultdict(list)
        for p in picks:
            if p.get("user_id") and (kind == "all" or p["kind"] == kind):
                by[p["user_id"]].append(p)
        rows = []
        for uid, ps in by.items():
            S = _summary(ps)
            cap = S["capital"] or 1
            pos = {}
            for pos_ in POSITIONS:
                xs = [p for p in ps if p["pos"] == pos_]
                if xs:
                    c = sum(p["draft_value"] for p in xs)
                    pos[pos_] = {"n": len(xs), "share": round(c / cap * 100), "vs_league_pct": round(sum(p["vs_league"] for p in xs) / (c or 1) * 100, 1)}
            rounds = {}
            for p in ps:
                key = str(p["round"]) if p["kind"] == "rookie" else ("1-3" if p["round"] <= 3 else "4-8" if p["round"] <= 8 else "9+")
                rounds.setdefault(f"{p['kind']}:{key}", []).append(p)
            by_round = [{"kind": k.split(":")[0], "round": k.split(":")[1], **_summary(v)} for k, v in sorted(rounds.items(), key=lambda kv: (kv[0].split(":")[0], kv[0]))]
            ranked = sorted(ps, key=lambda p: -p["vs_league"])
            rows.append({"user_id": uid, "manager": ps[0]["drafter"], "current": uid in current,
                         "drafts": len({p["draft_id"] for p in ps}), **S, "by_pos": pos, "by_round": by_round,
                         "best": [_brief(p) for p in ranked[:3]], "worst": [_brief(p) for p in ranked[::-1][:3]],
                         "notes": _notes(S, pos, by_round)})
        for r in rows:
            r["score"] = round(r["vs_league_pct"] * r["n"] / (r["n"] + SHRINK), 1)
            r["grade"] = letter(r["score"]) if r["n"] >= MIN_PICKS else None
        rows.sort(key=lambda r: -r["score"])
        rank = 0
        for r in rows:
            if r["n"] >= MIN_PICKS:
                rank += 1
                r["rank"] = rank
            else:
                r["rank"] = None
        out[kind] = rows
    return out


def _notes(S: dict, pos: dict, by_round: list[dict]) -> list[str]:
    out = []
    v = S["vs_league_pct"]
    if v >= 10:
        out.append(f"Gets {v:.0f}% more out of their picks than the league does from the same rounds.")
    elif v <= -10:
        out.append(f"Gets {abs(v):.0f}% less out of their picks than the league does from the same rounds.")
    else:
        out.append("Gets about what the league does from the same rounds.")
    graded = {k: x for k, x in pos.items() if x["n"] >= 2}
    if graded:
        best = max(graded.items(), key=lambda kv: kv[1]["vs_league_pct"])
        worst = min(graded.items(), key=lambda kv: kv[1]["vs_league_pct"])
        if best[1]["vs_league_pct"] >= 10:
            out.append(f"Best at {best[0]}s: {best[1]['vs_league_pct']:+.0f}% vs. the league on {best[1]['n']} picks.")
        if worst[0] != best[0] and worst[1]["vs_league_pct"] <= -10:
            out.append(f"Weakest at {worst[0]}s: {worst[1]['vs_league_pct']:+.0f}% on {worst[1]['n']} picks.")
    if pos:
        heavy = max(pos.items(), key=lambda kv: kv[1]["share"])
        if heavy[1]["share"] >= 40:
            out.append(f"Spends {heavy[1]['share']}% of their draft capital on {heavy[0]}s.")
    if S["bust_rate"] >= 50 and S["n"] >= MIN_PICKS:
        out.append(f"{S['bust_rate']}% of picks returned less than half their draft-day value.")
    early = [r for r in by_round if r["kind"] == "rookie" and r["round"] == "1" and r["n"] >= 2]
    if early and abs(early[0]["vs_league_pct"]) >= 15:
        out.append(f"Rookie 1st-rounders: {early[0]['vs_league_pct']:+.0f}% vs. the league on {early[0]['n']} picks.")
    return out
