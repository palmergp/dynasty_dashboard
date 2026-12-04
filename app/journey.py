"""A player's path through the league: every draft, trade, waiver claim, pickup and drop,
across every season (linked leagues included), oldest first.

Each move names the manager of each team at the time (not today's owner of that roster),
and carries his value that day from the DynastyProcess weekly history when there is one.
Trades list the rest of the deal: what came with him and what went back.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict

from . import drafts as draftmod
from . import sleeper, tendencies

ORD = {1: "1st", 2: "2nd", 3: "3rd"}


def _day(ms) -> str:
    return dt.datetime.fromtimestamp((ms or 0) / 1000).date().isoformat()


def index(lg) -> dict:
    """player_id -> [moves], built once per League build."""
    out = getattr(lg, "_journeys", None)
    if out is not None:
        return out
    names = tendencies._manager_names(lg)
    nm = lambda uid: names.get(uid) or "Unowned team"
    pname = lambda pid: (lg.players_db.get(pid) or {}).get("full_name") or pid
    ppos = lambda pid: (lg.players_db.get(pid) or {}).get("position") or "?"
    drafts, hist, _ = draftmod.context(lg)
    dates, hv = hist["dates"], hist["values"]

    def value(pid, day):
        s = hv.get(pid)
        if not s or not dates or day < dates[0]:
            return None
        v = draftmod._value_at(s, dates, day)
        return round(v) if v else None

    # Who managed each roster in each season (draft picks only carry the roster).
    owners = {}
    for l in sleeper.league_chain(lg.cfg["league_id"]):
        for r in sleeper.rosters(l["league_id"]):
            owners[(int(l["season"]), sleeper.rid(l, r["roster_id"]))] = r.get("owner_id")

    def pick_label(dp):
        season, rnd, orig = int(dp["season"]), dp["round"], dp.get("roster_id")
        label = f"{season} {ORD.get(rnd, f'{rnd}th')}"
        orig_mgr = nm(owners.get((min(season, lg.season), orig))) if orig is not None else None
        if orig_mgr:
            label += f" ({orig_mgr}'s)"
        drafted, startup = lg.used_picks.get((season, rnd, orig), (None, False))
        if drafted:
            label += f" → {pname(drafted)}"
        return {"kind": "pick", "name": label, "pos": "PICK"}

    brief = lambda pid: {"kind": "player", "id": pid, "name": pname(pid), "pos": ppos(pid)}
    moves = defaultdict(list)

    for d in drafts:
        for p in d["picks"]:
            pid, ms = p["player_id"], p["_ms"]
            day = _day(ms)
            uid = p.get("picked_by") or owners.get((d["season"], p["roster_id"]))
            moves[pid].append({"ms": ms, "date": day, "season": d["season"], "week": None, "kind": "drafted",
                               "to": nm(uid), "to_uid": uid, "draft": d["label"], "round": p.get("round"), "pick_no": p.get("pick_no"),
                               "value": value(pid, day)})

    for tx in sleeper.all_transactions(lg.cfg["league_id"]):
        ms = tx.get("status_updated") or tx.get("created") or 0
        day, ro = _day(ms), tx.get("roster_owner") or {}
        who = lambda rid: (nm(ro.get(str(rid))), ro.get(str(rid)))
        adds, drops = tx.get("adds") or {}, tx.get("drops") or {}
        base = {"ms": ms, "date": day, "season": int(tx["season"]), "week": tx.get("leg")}
        if tx["type"] == "trade":
            for pid, to in adds.items():
                frm = drops.get(pid)
                came = [brief(x) for x, r in adds.items() if r == to and x != pid] + \
                       [pick_label(dp) for dp in tx.get("draft_picks") or [] if dp["owner_id"] == to]
                went = [brief(x) for x, r in adds.items() if r == frm] + \
                       [pick_label(dp) for dp in tx.get("draft_picks") or [] if dp["owner_id"] == frm]
                faab = {r["receiver"]: r["amount"] for r in tx.get("waiver_budget") or []}
                (to_m, to_u), (fr_m, fr_u) = who(to), who(frm)
                moves[pid].append({**base, "kind": "traded", "to": to_m, "to_uid": to_u, "from": fr_m, "from_uid": fr_u,
                                   "came_with": came, "sent_back": went, "faab_to": faab.get(to), "faab_back": faab.get(frm),
                                   "value": value(pid, day)})
            continue
        kind = {"waiver": "claimed", "free_agent": "added", "commissioner": "commissioner"}.get(tx["type"], tx["type"])
        bid = (tx.get("settings") or {}).get("waiver_bid")
        for pid, rid in drops.items():
            m, u = who(rid)
            instead = [pname(x) for x, r in adds.items() if r == rid]
            moves[pid].append({**base, "ms": ms - 1, "kind": "dropped", "from": m, "from_uid": u,
                               "for_player": instead[0] if instead else None, "value": value(pid, day)})
        for pid, rid in adds.items():
            m, u = who(rid)
            gone = [pname(x) for x, r in drops.items() if r == rid]
            moves[pid].append({**base, "kind": kind, "to": m, "to_uid": u, "bid": bid if kind == "claimed" else None,
                               "dropping": gone[0] if gone else None, "value": value(pid, day)})

    for xs in moves.values():
        xs.sort(key=lambda m: m["ms"])
    lg._journeys = dict(moves)
    return lg._journeys


def stints(moves: list[dict], value_now: float | None, me: str | None = None) -> list[dict]:
    """Who had him, in order: one stretch per manager, and one for each time he sat on waivers
    (manager None). Each has its start and end dates (start None: he was already there when the
    league's history begins; end None: still going), his value when it began and ended (today's
    for the last), and the moves that began and ended it."""
    out, cur = [], None
    for m in moves:
        if cur is None and m.get("from") and m["kind"] in ("traded", "dropped"):  # on a roster before the history starts
            cur = {"manager": m["from"], "uid": m.get("from_uid"), "start": None, "value_in": None, "how_in": None}
        if m["kind"] != "dropped" and not m.get("to"):
            continue
        if cur is not None:
            cur.update(end=m["date"], value_out=m.get("value"), how_out=m["kind"])
            out.append(cur)
        if m["kind"] == "dropped":
            cur = {"manager": None, "uid": None, "start": m["date"], "value_in": m.get("value"), "how_in": "dropped"}
        else:
            cur = {"manager": m["to"], "uid": m.get("to_uid"), "start": m["date"], "value_in": m.get("value"), "how_in": m["kind"]}
    if cur is not None:
        cur.update(end=None, value_out=value_now, how_out=None)
        out.append(cur)
    for s in out:
        s["mine"] = bool(me and s["uid"] == me)
    return out


def player(lg, pid: str) -> dict:
    """His moves, oldest first, plus where he is now, how many teams he's been on, and who had
    him when (stints), with his latest weekly value."""
    xs = index(lg).get(pid, [])
    owner = next((t for t in lg.teams.values() for a in t["players"] if a["id"] == pid), None)
    teams = []
    for m in xs:
        if m.get("to") and m["to"] not in teams:
            teams.append(m["to"])
    series = (lg.aging["hist"]["values"].get(pid) or []) if getattr(lg, "aging", None) else []
    last = next((v for v in reversed(series) if v is not None), None)
    value_now = round(last) if last is not None else None
    me = lg.me["owner_id"] if lg.me else None
    return {"moves": [{k: v for k, v in m.items() if k != "ms"} for m in xs], "now": owner["manager"] if owner else None,
            "now_roster": owner["roster_id"] if owner else None, "managers": teams, "me": me,
            "value_now": value_now, "stints": stints(xs, value_now, me)}
