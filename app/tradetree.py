"""Trade trees: where the return from a trade went next, and next, until today.

Start from what one side received in a trade. Group those assets by the later trade each
one went out in (three 1sts traded together for one player are one branch), note anything
else that team added to that deal, then do the same with what came back. Picks continue as
the player drafted with them. Every branch ends with what the team still holds (with
today's value), or a player who was dropped or left the league.

Built from the trade history (retro.py), so values and points match it: value at the
time of each trade, value today (or when they let it go), and start points while held.
Trades marked undone are skipped.
"""
from __future__ import annotations

from collections import defaultdict

MAX_DEPTH = 8


def _keys(a: dict) -> list[tuple]:
    """How an asset can show up in a later trade: as itself, or (a used pick) as the player drafted."""
    keys = [(a["kind"], str(a["id"]))]
    became = (a.get("pick") or {}).get("became_id")
    if a["kind"] == "pick" and became:
        keys.append(("player", str(became)))
    return keys


def _index(R: dict) -> dict:
    """(roster, asset key) -> [(ts, trade)] for every trade where that roster sent that asset."""
    sent = defaultdict(list)
    for t in R["trades"]:
        if t.get("undone"):
            continue
        for s in t["sides"]:
            for a in s["received"]:
                if a.get("from") is not None:
                    sent[(a["from"], a["kind"], str(a["id"]))].append((t["ts"], t))
    for v in sent.values():
        v.sort(key=lambda x: x[0])
    return sent


def _asset(a: dict) -> dict:
    keep = ("kind", "id", "name", "pos", "then", "now", "points", "ret", "pick")
    return {k: a.get(k) for k in keep}


def _side_tree(rid: int, root_assets: list[dict], ts0: int, sent: dict, root_tid: str) -> dict:
    """One side's tree, built in date order so each later trade appears exactly once: it's
    attached under the branch of the first asset it used, and assets from other branches that
    went into the same trade point to it ("joined") instead of repeating it."""
    root = {"assets": [], "deals": []}
    pending = {}  # trade id -> {"t", "ts", "depth", "items": [(row, haul, keys)]}
    done = {root_tid}

    def place(assets, ts, haul, depth):
        for a in assets:
            row = _asset(a)
            haul["assets"].append(row)
            if depth >= MAX_DEPTH:
                continue
            nxt = None
            for k in _keys(a):
                for ts2, t2 in sent.get((rid, *k), []):
                    if ts2 > ts and t2["id"] not in done:
                        if nxt is None or ts2 < nxt[0]:
                            nxt = (ts2, t2, k)
                        break
            if nxt:
                ts2, t2, k = nxt
                P = pending.setdefault(t2["id"], {"t": t2, "ts": ts2, "depth": depth, "items": []})
                P["items"].append((row, haul, _keys(a)))
                row["went"] = t2["id"]
                row["went_date"] = t2["date"]
                row["as_player"] = k[0] == "player" and a["kind"] == "pick"

    place(root_assets, ts0, root, 0)
    while pending:
        tid = min(pending, key=lambda k: pending[k]["ts"])
        P = pending.pop(tid)
        done.add(tid)
        t2 = P["t"]
        mine = next((s for s in t2["sides"] if s["roster_id"] == rid), None)
        if not mine:
            continue
        used = {k for _, _, ks in P["items"] for k in ks}
        home = P["items"][0][1]
        lead = P["items"][0][0]
        lead["home"] = True  # the deal is drawn off this asset's row
        for row, haul, _ in P["items"][1:]:
            row["with"] = lead["name"]  # went out in the same deal as the lead asset
            if haul is not home:
                row["joined"] = True  # ...which is drawn under another branch
        added = [_asset(a) for s in t2["sides"] if s is not mine for a in s["received"]
                 if a.get("from") == rid and not set(_keys(a)) & used]
        deal = {"id": tid, "date": t2["date"], "season": t2["season"],
                "partners": [s["manager"] for s in t2["sides"] if s is not mine], "manager": mine["manager"],
                "used": [r["name"] for r, _, _ in P["items"]], "added": added, "got": {"assets": [], "deals": []},
                "from_branches": len({id(h) for _, h, _ in P["items"]})}
        home["deals"].append(deal)
        place(mine["received"], t2["ts"], deal["got"], P["depth"] + 1)
    return root


def _summary(h: dict) -> dict:
    """What it all turned into: assets still held at the end of each branch, and every point
    scored along the way."""
    held, gone, pts = [], 0, 0.0
    stack = [h]
    while stack:
        x = stack.pop()
        for a in x["assets"]:
            pts += a.get("points") or 0
            if a.get("went"):
                continue
            r = a.get("ret") or {}
            if r.get("status") == "held":
                held.append({"name": a["name"], "pos": a["pos"], "kind": a["kind"], "id": a["id"], "now": a.get("now") or 0,
                             "pick": a.get("pick")})
            else:
                gone += 1
        stack.extend(d["got"] for d in x["deals"])
    held.sort(key=lambda a: -a["now"])
    return {"held": held, "held_value": round(sum(a["now"] for a in held)), "points": round(pts, 1), "gone": gone}


def build(R: dict, tid: str) -> dict | None:
    t = next((x for x in R["trades"] if x["id"] == tid), None)
    if not t:
        return None
    sent = _index(R)
    sides = []
    for s in t["sides"]:
        tree = _side_tree(s["roster_id"], s["received"], t["ts"], sent, tid)
        sides.append({"manager": s["manager"], "roster_id": s["roster_id"], "user_id": s["user_id"],
                      "tree": tree, "summary": _summary(tree)})
    return {"id": tid, "date": t["date"], "season": t["season"], "undone": t.get("undone"), "sides": sides}
