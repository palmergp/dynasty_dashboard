"""Trade retrospectives: who won each trade at the time, at its most lopsided, and today.

Values come from the same DynastyProcess weekly history as the draft report, so "then"
and "now" are on one consistent scale (today's blended values mix in other sources, which
would create gaps that are really just source differences). Each side's haul is valued as
a package with the same stud premium as everywhere else.

- Players: their weekly value.
- Startup-draft picks: the player taken (they were really players).
- Rookie picks: DynastyProcess's weekly pick values for that class and round (from 2021;
  earlier, today's generic value for the round) until the pick is used, then the player
  drafted with it.
- Points: fantasy points the received players scored in the receiving team's starting
  lineup while it held them (picks count once their player is drafted by that team).

The gap for a side is the value it received minus the value it sent. A trade is "even"
when the gap is under 250 or under 8% of the bigger side.

Who won is judged by total return, like an investment: what each side got out of what it
received, not just what's left of it today. For every asset received:
- Production: fantasy points it scored in that team's starting lineup while they held it,
  converted to value at the going rate (POINT_RATES below).
- Terminal value: its value on the day they let it go (traded or dropped), since anything
  they got back is graded in that later deal, or today's value if they still hold it.
  A player who retires simply stops adding: he keeps the points he scored.
So a recent trade is decided almost entirely by value, and an old one mostly by what
happened on the field. The gaps at the time, at the peak and today are still reported.

The going rate for a point: what a typical player loses in value to produce it, from this
league's rostered players this season (expected value drop over the next year from the
age curves vs. a full season at his points per game), by position. That makes a fairly
priced player break even: his production makes up for his depreciation.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict

from . import drafts as draftmod
from . import future, pickhistory, tendencies, waivers
from .tendencies import package_value

EVEN_ABS, EVEN_PCT = 250, 0.08
UNDO_DAYS = 14  # a trade sent straight back within this long was undone, not a real deal
# Value per fantasy point, used when there's no season in progress to calibrate from.
POINT_RATES = {"QB": 1.3, "RB": 2.4, "WR": 1.7, "TE": 1.5}
MIN_CALIBRATION = 15  # players per position needed to calibrate its rate


def _undone(trades) -> dict:
    """transaction_id -> the other trade's date, for trades reversed soon after: everything
    that moved went straight back between the same teams (usually a mistake undone by the
    commissioner). Both trades are left out of verdicts and leaderboards."""
    def moves(tx):
        m = {("p", pid, (tx.get("drops") or {}).get(pid), to) for pid, to in (tx.get("adds") or {}).items()}
        m |= {("k", dp["season"], dp["round"], dp.get("roster_id"), dp["previous_owner_id"], dp["owner_id"]) for dp in tx.get("draft_picks") or []}
        return m
    rev = lambda m: {x[:-2] + (x[-1], x[-2]) for x in m}
    ms = lambda tx: tx.get("status_updated") or tx.get("created") or 0
    out = {}
    for i, a in enumerate(trades):
        ma = moves(a)
        if not ma or a["transaction_id"] in out:
            continue
        for b in trades[i + 1:]:
            if ms(b) - ms(a) > UNDO_DAYS * 86400000:
                break
            if b["transaction_id"] not in out and rev(ma) <= moves(b):
                out[a["transaction_id"]] = _day(ms(b))
                out[b["transaction_id"]] = _day(ms(a))
                break
    return out


def get(lg) -> dict:
    """The trade retrospective for this League build, computed once and shared by every page
    (and by the trade profiles, which grade trades by total return too)."""
    R = getattr(lg, "_retro", None)
    if R is None:
        R = lg._retro = analyze(lg)
    return R


def point_rates(lg) -> dict:
    """Value per fantasy point by position: a typical player's expected value drop over the
    next year divided by a full season at his points per game (this league, this season)."""
    sums = defaultdict(lambda: [0.0, 0.0, 0])
    for t in lg.teams.values():
        for a in t["players"]:
            r = (a.get("opp") or {}).get("role") or {}
            if a["pos"] not in POINT_RATES or a["value"] < 500 or (r.get("games") or 0) < 3 or not r.get("ppg"):
                continue
            s = sums[a["pos"]]
            s[0] += a["value"] - future._player_path(a)[1]
            s[1] += r["ppg"] * 17
            s[2] += 1
    out = {}
    for pos, default in POINT_RATES.items():
        d, pts, n = sums.get(pos, (0, 0, 0))
        out[pos] = round(min(max(d / pts, 0.5), 6.0), 2) if n >= MIN_CALIBRATION and pts else default
    return out


def _day(ms) -> str:
    return dt.datetime.fromtimestamp(ms / 1000).date().isoformat()


def _gap(net: float, size: float) -> dict:
    return {"gap": round(net), "pct": round(net / (size or 1) * 100, 1)}


def _decided(net: float, size: float) -> bool:
    return abs(net) >= EVEN_ABS and abs(net) >= EVEN_PCT * size


def analyze(lg) -> dict:
    drafts_, hist, events = draftmod.context(lg)
    dates, hv = hist["dates"], hist["values"]
    if not dates:
        return {"dates": [], "trades": [], "managers": []}
    n = len(dates)
    p = lg.cfg["consolidation_exponent"]
    names = tendencies._manager_names(lg)

    drafted = {}  # player -> (ms, drafting roster)
    for d in drafts_:
        for pk in d["picks"]:
            drafted.setdefault(pk["player_id"], (pk["_ms"], pk["roster_id"]))
    pts_by = defaultdict(list)  # (roster, player) -> [(season, week, points)]
    for (season, rid, pid), wk in waivers._start_points(lg).items():
        pts_by[(rid, pid)].extend((season, w, x) for w, x in wk)

    def idx(day: str) -> int:
        j = 0
        for i, d in enumerate(dates):
            if d <= day:
                j = i
        return j

    def player_vals(pid):
        s = hv.get(pid) or [None] * n
        return [v or 0.0 for v in s]

    drops = defaultdict(list)  # player -> [(ms, roster, how)] when a roster let him go
    for e in events:
        if e[4] == "drop":
            drops[e[1]].append((e[0], e[2], "traded" if e[3] == "trade" else "dropped"))
    pick_moves = defaultdict(list)  # (season, round, original roster) -> [(ms, from roster)]
    for t2 in lg.trades:
        m2 = t2.get("status_updated") or t2.get("created") or 0
        for dp in t2.get("draft_picks") or []:
            pick_moves[(int(dp["season"]), dp["round"], dp.get("roster_id"))].append((m2, dp["previous_owner_id"]))

    def exit_of(pid, rid, after):
        """(ms, 'traded' | 'dropped') when roster rid next let this player go, or (None, None)."""
        return next(((m, how) for m, r, how in drops.get(pid, []) if m > after and r == rid), (None, None))

    rates = point_rates(lg)

    # Rookie picks before they're used: DynastyProcess's pick ranking each week (from 2021),
    # else today's generic value for the round.
    try:
        H = pickhistory.pick_history(lg)
    except Exception:
        H = None
    pick_memo = {}

    def pick_series(season, rnd):
        if (season, rnd) not in pick_memo:
            generic = lg.values.pick(max(season, lg.pick_seasons[0]), rnd, None)["market"]
            out, last = [], None
            for d in dates:
                v = pickhistory.value_at(lg, H, d, season, rnd) if H else None
                last = v if v is not None else last
                out.append(v if v is not None else (last if last is not None and d > f"{season}-05-31" else generic))
            pick_memo[(season, rnd)] = out
        return pick_memo[(season, rnd)]

    def held_points(rid, pid, ms, start):
        """Start points for rid from `start` (season, week) until rid next drops him."""
        stop = (9999, 99)
        for e in events:
            if e[0] > ms and e[1] == pid and e[2] == rid and e[4] == "drop":
                stop = (int(e[5]["season"]), e[5].get("leg") or 0) if e[5] else stop
                break
        return sum(x for s, w, x in pts_by.get((rid, pid), []) if start <= (s, w) <= stop)

    undone = _undone(sorted(lg.trades, key=lambda t: t.get("status_updated") or t.get("created") or 0))
    trades = []
    for tx in lg.trades:
        ms = tx.get("status_updated") or tx.get("created") or 0
        day = _day(ms)
        j0 = idx(day)
        start = (int(tx["season"]), tx.get("leg") or 0)
        rids = tx.get("roster_ids") or []
        assets = []  # dicts with from/to, series, points
        for pid, to in (tx.get("adds") or {}).items():
            a = tendencies._hist_asset(lg, "player", pid, ms)
            ex, how = exit_of(pid, to, ms)
            assets.append({**a, "to": to, "from": (tx.get("drops") or {}).get(pid), "vals": player_vals(pid),
                           "points": held_points(to, pid, ms, start), "exit": ex, "how": how, "rate_pos": a["pos"]})
        for dp in tx.get("draft_picks") or []:
            a = tendencies._hist_asset(lg, "pick", dp, ms)
            to, frm = dp["owner_id"], dp["previous_owner_id"]
            orig = lg.teams.get(dp.get("roster_id"))
            startup = a["kind"] == "player"
            a["pick"] = {"label": f"{dp['season']} startup pick, round {dp['round']}" if startup else f"{dp['season']} Round {dp['round']} pick",
                         "orig": None if startup or not orig else orig["manager"], "startup": startup}
            if a.get("drafted") or a["kind"] == "player":
                did = a.get("drafted") or a["id"]
                info = lg.players_db.get(did) or {}
                a["pick"].update(became=info.get("full_name") or did, became_id=did, became_pos=info.get("position") or "?")
            ex = how = None
            rate_pos = (lg.players_db.get(a.get("drafted") or a["id"]) or {}).get("position") or a.get("pos")
            if a["kind"] == "player":  # startup pick: the player taken
                vals, pid = player_vals(a["id"]), a["id"]
                pts = held_points(to, pid, ms, start)
                ex, how = exit_of(pid, to, ms)
            else:
                pid = a.get("drafted")
                vals, pts = list(pick_series(int(dp["season"]), dp["round"])), 0.0
                if pid and pid in drafted:
                    dms, drid = drafted[pid]
                    jd = idx(_day(dms))
                    pv = player_vals(pid)
                    vals = [vals[j] if j < jd else pv[j] for j in range(n)]
                    if drid == to:  # this team made the pick, so his points are theirs
                        pts = held_points(to, pid, dms, (int(dp["season"]), 0))
                        ex, how = exit_of(pid, to, dms)
                if ex is None and not (pid and drafted.get(pid, (0, None))[1] == to):
                    # Traded the pick on before using it: it left at that trade, at the pick's value then.
                    ex = next((m for m, frm2 in pick_moves.get((int(dp["season"]), dp["round"], dp.get("roster_id")), []) if m > ms and frm2 == to), None)
                    how = "traded" if ex else None
            assets.append({**a, "to": to, "from": frm, "vals": vals, "points": pts, "exit": ex, "how": how, "rate_pos": rate_pos})

        for a in assets:  # total return of each asset for the team that received it
            rate = rates.get(a["rate_pos"], 0.0)
            term = a["vals"][idx(_day(a["exit"]))] if a["exit"] else a["vals"][-1]
            a["ret"] = {"points": round(a["points"], 1), "production": round(a["points"] * rate), "terminal": round(term),
                        "status": a["how"] or "held", "exit": _day(a["exit"]) if a["exit"] else None}


        def ret_of(xs):
            """Production adds up; what's left is valued as a package, like every other gap."""
            return sum(x["ret"]["production"] for x in xs) + package_value([x["ret"]["terminal"] for x in xs], p)

        sides = []
        for rid in rids:
            recv = [a for a in assets if a["to"] == rid]
            sent = [a for a in assets if a["from"] == rid]
            rs = [package_value([a["vals"][j] for a in recv], p) if j >= j0 else None for j in range(n)]
            ss = [package_value([a["vals"][j] for a in sent], p) if j >= j0 else None for j in range(n)]
            faab = sum(w["amount"] for w in tx.get("waiver_budget") or [] if w.get("receiver") == rid)
            uid = tx["roster_owner"].get(str(rid))
            sides.append({
                "roster_id": rid, "user_id": uid,
                "manager": names.get(uid, f"Team {rid}") if uid else f"Orphaned team {rid}",
                "received": [{k: a[k] for k in ("kind", "id", "name", "pos")} | {"pick": a.get("pick"), "from": a["from"]} | {
                    "then": round(a["vals"][j0]), "now": round(a["vals"][-1]),
                    "peak": round(max(a["vals"][j0:])), "points": round(a["points"], 1), "ret": a["ret"]} for a in recv],
                "ret": {"points": round(sum(a["points"] for a in recv), 1), "production": round(sum(a["ret"]["production"] for a in recv)),
                        "held": round(sum(a["ret"]["terminal"] for a in recv if a["ret"]["status"] == "held")),
                        "exited": round(sum(a["ret"]["terminal"] for a in recv if a["ret"]["status"] != "held")),
                        "total": round(ret_of(recv)), "net": round(ret_of(recv) - ret_of(sent))},
                "faab": faab, "recv_series": [round(v) if v is not None else None for v in rs],
                "_recv": rs, "_sent": ss, "_assets": recv,
                "points": round(sum(a["points"] for a in recv), 1),
                "points_sent": round(sum(a["points"] for a in sent), 1),
            })
        if len(sides) < 2:
            continue

        def leader(j):
            """(side index, net, size) of the side furthest ahead at snapshot j."""
            best = max(range(len(sides)), key=lambda i: sides[i]["_recv"][j] - sides[i]["_sent"][j])
            s = sides[best]
            return best, s["_recv"][j] - s["_sent"][j], max(s["_recv"][j], s["_sent"][j])

        def moment(j):
            i, net, size = leader(j)
            return {"date": max(dates[j], day), "leader": sides[i]["manager"] if _decided(net, size) else None,
                    "leader_rid": sides[i]["roster_id"] if _decided(net, size) else None, **_gap(net, size)}
        jp = max(range(j0, n), key=lambda j: leader(j)[1])
        then, peak, now = moment(j0), moment(jp), moment(n - 1)
        # Total return: who got more out of the deal, production plus what's left (or what they cashed out at).
        bi = max(range(len(sides)), key=lambda i: sides[i]["ret"]["net"])
        b_net = sides[bi]["ret"]["net"]
        b_size = max(sides[bi]["ret"]["total"], sides[bi]["ret"]["total"] - b_net)
        won = _decided(b_net, b_size)
        total = {"date": dates[-1], "leader": sides[bi]["manager"] if won else None,
                 "leader_rid": sides[bi]["roster_id"] if won else None, **_gap(b_net, b_size)}
        for s in sides:  # each asset's value on the day the trade was most lopsided
            for r, a in zip(s["received"], s["_assets"]):
                r["at_peak"] = round(a["vals"][jp])
        for s in sides:
            s["net_then"] = round(s["_recv"][j0] - s["_sent"][j0])
            s["net_now"] = round(s["_recv"][-1] - s["_sent"][-1])
            s["result"] = ("won" if total["leader_rid"] == s["roster_id"] else "even" if total["leader_rid"] is None else "lost")
        trades.append({
            "id": tx["transaction_id"], "date": day, "ts": ms, "season": tx["season"], "week": tx.get("leg"),
            "before_history": day < dates[0], "start": j0,
            "then": then, "peak": peak, "now": now, "total": total, "sides": sides,
            "undone": undone.get(tx["transaction_id"]),
        })

    # Per-manager record across all trades.
    agg = {}
    for t in trades:
        if t["undone"]:
            continue
        for s in t["sides"]:
            m = agg.setdefault(s["user_id"], {"user_id": s["user_id"], "manager": s["manager"], "trades": 0,
                                              "won": 0, "lost": 0, "even": 0, "net_then": 0, "net_now": 0, "net_total": 0,
                                              "points": 0.0, "points_sent": 0.0, "best": None, "worst": None})
            m["trades"] += 1
            m[s["result"]] += 1
            m["net_then"] += s["net_then"]
            m["net_now"] += s["net_now"]
            m["net_total"] += s["ret"]["net"]
            m["points"] += s["points"]
            m["points_sent"] += s["points_sent"]
            brief = {"id": t["id"], "date": t["date"], "net": s["ret"]["net"]}
            if not m["best"] or s["net_now"] > m["best"]["net"]:
                m["best"] = brief
            if not m["worst"] or s["net_now"] < m["worst"]["net"]:
                m["worst"] = brief
    current = {t["owner_id"]: t["roster_id"] for t in lg.teams.values()}
    managers = []
    for m in agg.values():
        m["points"], m["points_sent"] = round(m["points"], 1), round(m["points_sent"], 1)
        m["roster_id"] = current.get(m["user_id"])
        managers.append(m)
    managers.sort(key=lambda m: -m["net_total"])
    for t in trades:
        for s in t["sides"]:
            del s["_recv"], s["_sent"], s["_assets"]
    trades.sort(key=lambda t: t["date"], reverse=True)
    return {"dates": dates, "trades": trades, "managers": managers,
            "even": {"abs": EVEN_ABS, "pct": EVEN_PCT * 100}, "point_rates": rates,
            "source": "DynastyProcess weekly snapshots, mapped to the app's value scale"}
