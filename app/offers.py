"""Trade offers you log by hand.

Sleeper's API only shows completed trades, so offers that were turned down, countered or
are still pending are invisible to the trade profiles. Logged here (per league, in
data/leagues/<league_id>/offers.json), they're valued on the date you give: today's
consensus value (the same blend the evaluator uses), moved by how much the asset's value
changed between that date and now in DynastyProcess's weekly history (players, and its
rookie-pick ranks for picks). Anchoring to today's blend keeps one stale source from
skewing a deal: an offer logged today matches the evaluator exactly, and an older one
reflects how the market has moved since. Assets with no history on that date (e.g. a
rookie DP didn't list yet) use today's value and are flagged.

How they feed the trade profiles (tendencies.py, calcfit.py):
- An offer they sent you is a trade they were willing to make: it counts toward their
  position, pick, age and consolidation habits and their value edge, at OFFER_WEIGHT of a
  completed trade, and toward which calculator they trust (they proposed it, so it looked
  fair to them).
- An offer of yours they turned down (or countered) sets a floor: they wanted more than
  that deal gave them on that date, which raises their value edge (and so the bar in the
  acceptance odds) when it's above what their trades suggest. For the calculator, a no
  counts the opposite way to a yes.
- Accepted offers are left out: the completed trade is already in Sleeper's history.
- Offers of yours that are pending or withdrawn say nothing about them, and offers you
  turned down say nothing new about you.
"""
from __future__ import annotations

import datetime as dt
import json
import threading
import uuid

from . import drafts as draftmod
from . import pickhistory, tendencies
from .config import DATA_DIR
from .tendencies import package_value

OUTCOMES = {"declined": "Declined", "countered": "Countered", "accepted": "Accepted", "pending": "Pending", "withdrawn": "Withdrawn"}
SENDERS = {"them", "me"}
OFFER_WEIGHT = 0.5
FLOOR_MARGIN = 0.05  # a rejected deal means they wanted at least a bit more than it gave them
_lock = threading.Lock()


# ---------------------------------------------------------------- storage
def path(league_id) :
    return DATA_DIR / "leagues" / str(league_id) / "offers.json"


def load(league_id) -> list[dict]:
    p = path(league_id)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []


def _save(league_id, rows: list[dict]):
    p = path(league_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(rows, indent=2), encoding="utf-8")


def _check(o: dict):
    if o["sent_by"] not in SENDERS:
        raise ValueError("sent_by must be 'them' or 'me'")
    if o["outcome"] not in OUTCOMES:
        raise ValueError(f"outcome must be one of {', '.join(OUTCOMES)}")
    try:
        day = dt.date.fromisoformat(o["date"])
    except (TypeError, ValueError):
        raise ValueError("date must be YYYY-MM-DD")
    if day > dt.date.today():
        raise ValueError("date can't be in the future")
    if not o["my_gives"] or not o["my_gets"]:
        raise ValueError("an offer needs assets on both sides")


def add(league_id, o: dict) -> dict:
    _check(o)
    row = {"id": uuid.uuid4().hex[:10], "created": dt.datetime.now().isoformat(timespec="seconds"), **o}
    with _lock:
        rows = load(league_id)
        rows.append(row)
        _save(league_id, rows)
    return row


def update(league_id, oid: str, fields: dict) -> dict:
    with _lock:
        rows = load(league_id)
        row = next((r for r in rows if r["id"] == oid), None)
        if row is None:
            raise KeyError(oid)
        new = {**row, **{k: v for k, v in fields.items() if k in ("date", "sent_by", "outcome", "note") and v is not None}}
        _check(new)
        rows[rows.index(row)] = new
        _save(league_id, rows)
    return new


def delete(league_id, oid: str) -> bool:
    with _lock:
        rows = load(league_id)
        keep = [r for r in rows if r["id"] != oid]
        _save(league_id, keep)
    return len(keep) < len(rows)


def catalog(lg) -> dict:
    """Everything an offer can include, wherever it is now, for logging past offers: every
    valued player (rostered or not) and every rookie pick by original owner, including
    picks since traded or used. Labels say where each one is now."""
    owner = {}
    for t in lg.teams.values():
        for a in t["players"] + t["picks"]:
            owner[(a["kind"], str(a["id"]))] = t["manager"]
    players = []
    ids = set(lg.values.player_value) | {k[1] for k in owner if k[0] == "player"}
    for pid in ids:
        p = lg.players_db.get(pid) or {}
        if p.get("position") not in ("QB", "RB", "WR", "TE"):
            continue
        players.append({"kind": "player", "id": pid, "name": p.get("full_name") or pid, "pos": p["position"],
                        "team": p.get("team"), "value": round(lg.values.player(pid)["market"]), "on": owner.get(("player", pid))})
    players.sort(key=lambda r: -r["value"])
    rounds = int((lg.info.get("settings") or {}).get("draft_rounds") or 4)
    startup = {s for (s, r, o), (_, st) in lg.used_picks.items() if st}
    seasons = sorted(({s for (s, r, o) in lg.used_picks} - startup) | set(lg.pick_seasons))
    mgr = {rid: t["manager"] for rid, t in lg.teams.items()}
    current = {str(a["id"]): a for t in lg.teams.values() for a in t["picks"]}
    picks = []
    for season in seasons:
        for rnd in range(1, rounds + 1):
            for orig in sorted(lg.teams):
                pid = f"{season}-{rnd}-{orig}"
                drafted, _ = lg.used_picks.get((season, rnd, orig), (None, False))
                ordn = {1: "1st", 2: "2nd", 3: "3rd"}.get(rnd, f"{rnd}th")
                if pid in current:
                    name, value, where = current[pid]["name"], round(current[pid]["value"]), owner.get(("pick", pid))
                else:
                    name = f"{season} {ordn} ({mgr.get(orig, f'Team {orig}')})"
                    dn = (lg.players_db.get(drafted) or {}).get("full_name") if drafted else None
                    value, where = 0, (f"used on {dn}" if dn else "used")
                picks.append({"kind": "pick", "id": pid, "name": name, "pos": "PICK", "season": season, "round": rnd, "value": value, "on": where})
    return {"players": players, "picks": picks}


# ---------------------------------------------------------------- valuing on a date
def _asset(lg, ref: dict) -> dict:
    """A logged player or pick, as the app knows it today (it may have moved or been drafted since)."""
    kind, aid = ref["kind"], str(ref["id"])
    for t in lg.teams.values():
        for a in t["players"] + t["picks"]:
            if a["kind"] == kind and str(a["id"]) == aid:
                return {k: a.get(k) for k in ("kind", "id", "name", "pos", "age", "value", "redraft", "season", "round", "tier", "orig_roster_id")}
    if kind == "player":
        p = lg.players_db.get(aid) or {}
        v = lg.values.player(aid)
        return {"kind": "player", "id": aid, "name": p.get("full_name") or aid, "pos": p.get("position") or "?",
                "age": p.get("age"), "value": v["market"], "redraft": v["redraft"]}
    season, rnd, orig = (int(x) for x in aid.split("-"))
    owner = lg.teams.get(orig, {}).get("manager", f"Team {orig}")
    drafted, _ = lg.used_picks.get((season, rnd, orig), (None, False))
    label = {1: "1st", 2: "2nd", 3: "3rd"}.get(rnd, f"{rnd}th")
    v = lg.values.player(drafted)["market"] if drafted else lg.values.pick(max(season, lg.pick_seasons[0]), rnd)["market"]
    return {"kind": "pick", "id": aid, "name": f"{season} {label} ({owner})", "pos": "PICK", "age": None, "value": v,
            "redraft": 0, "season": season, "round": rnd, "tier": None, "orig_roster_id": orig}


def _valuer(lg):
    """value(asset, iso_day) -> (value on that day, 'history' | 'today'), cached per League build."""
    f = getattr(lg, "_offer_valuer", None)
    if f:
        return f
    _, hist, _ = draftmod.context(lg)
    dates, hv = hist["dates"], hist["values"]
    try:
        H = pickhistory.pick_history(lg)
    except Exception:  # no pick history: picks fall back to today's value
        H = None

    today = dt.date.today().isoformat()

    def at(series, day):
        """Last snapshot on/before day (None if the asset wasn't listed yet)."""
        best = None
        for d, v in zip(dates, series):
            if d > day:
                break
            if v is not None:
                best = v
        return best

    def f(a, day):
        now = float(a["value"])
        if a["kind"] == "player":
            s = hv.get(a["id"])
            then, latest = (at(s, day), at(s, today)) if s and dates else (None, None)
        else:
            then = pickhistory.value_at(lg, H, day, a["season"], a["round"], a.get("tier")) if H else None
            latest = pickhistory.value_at(lg, H, today, a["season"], a["round"], a.get("tier")) if H else None
            if then is not None and latest is None:  # drafted since: the pick's value then, on DP's scale
                return float(then), "history"
        if not then or not latest:
            return now, "today"
        return now * max(0.1, min(10.0, then / latest)), "history"
    lg._offer_valuer = f
    return f


def valued(lg) -> list[dict]:
    """Every logged offer with both sides valued on its date and now, newest first."""
    lid = lg.cfg["league_id"]
    names = tendencies._manager_names(lg)
    p = lg.cfg["consolidation_exponent"]
    val = _valuer(lg)
    out = []
    for o in load(lid):
        sides = {}
        flagged = False
        for key in ("my_gives", "my_gets"):
            xs = []
            for ref in o[key]:
                a = _asset(lg, ref)
                a["then"], src = val(a, o["date"])
                a["now"] = float(a["value"])
                flagged |= src == "today"
                a["estimated"] = src == "today"
                xs.append(a)
            sides[key] = xs
        pk = lambda xs, k: package_value([a[k] for a in xs], p)
        pct = lambda get, give: round(100 * (get - give) / (max(get, give) or 1), 1)
        then = {"give": round(pk(sides["my_gives"], "then")), "get": round(pk(sides["my_gets"], "then"))}
        now = {"give": round(pk(sides["my_gives"], "now")), "get": round(pk(sides["my_gets"], "now"))}
        then["pct"], now["pct"] = pct(then["get"], then["give"]), pct(now["get"], now["give"])
        team = next((t for t in lg.teams.values() if t["owner_id"] == o["user_id"]), None)
        out.append({**o, "manager": names.get(o["user_id"]) or (team or {}).get("manager") or "Unknown",
                    "roster_id_now": team["roster_id"] if team else None, "outcome_label": OUTCOMES[o["outcome"]],
                    "give": sides["my_gives"], "get": sides["my_gets"], "then": then, "now": now, "estimated": flagged,
                    "counts": counts(o)})
    out.sort(key=lambda r: (r["date"], r["created"]), reverse=True)
    return out


def counts(o: dict) -> str | None:
    """How an offer feeds the partner's profile: 'offer' (theirs), 'floor' (they said no), or None."""
    if o["outcome"] == "accepted":
        return None
    if o["sent_by"] == "them":
        return "offer"
    return "floor" if o["outcome"] in ("declined", "countered") else None


# ---------------------------------------------------------------- feeding the profiles
def profile_inputs(lg) -> dict:
    """user_id -> {"rows": [(t, s, partners, weight)], "floors": [{"date", "gain"}]} for tendencies."""
    out = {}
    if not lg.me:
        return out
    my_uid = lg.me["owner_id"]
    for o in valued(lg):
        c = o["counts"]
        if not c:
            continue
        slot = out.setdefault(o["user_id"], {"rows": [], "floors": []})
        if c == "floor":
            # Their side: they'd have received what I give and sent what I get.
            g = (o["then"]["give"] - o["then"]["get"]) / (max(o["then"]["give"], o["then"]["get"]) or 1)
            slot["floors"].append({"date": o["date"], "gain": round(g, 3)})
            continue
        ms = int(dt.datetime.fromisoformat(o["date"]).timestamp() * 1000)

        def as_hist(a):
            age = a.get("age")
            if a["kind"] == "player":
                age = tendencies._age_at(lg.players_db.get(a["id"]) or {}, ms) or age
            return {"kind": a["kind"], "pos": a["pos"], "value": a["then"], "redraft": a.get("redraft") or 0,
                    "age": age if a["kind"] == "player" else tendencies.PICK_PROXY_AGE}
        recv, sent = [as_hist(a) for a in o["give"]], [as_hist(a) for a in o["get"]]
        s = {"received": recv, "sent": sent, "recv_value": o["then"]["give"], "sent_value": o["then"]["get"]}
        slot["rows"].append(({"id": f"offer:{o['id']}", "date": o["date"]}, s, [my_uid], OFFER_WEIGHT))
    return out


def as_transactions(lg) -> list[dict]:
    """Offers that say something about the partner's calculator, as Sleeper-style trades for
    calcfit. `_offer.sign` is +1 when they proposed it, -1 when they turned it down."""
    if not lg.me:
        return []
    me_rid, my_uid = lg.me["roster_id"], lg.me["owner_id"]
    out = []
    for o in load(lg.cfg["league_id"]):
        c = counts(o)
        if not c:
            continue
        rid = o.get("roster_id")
        if rid is None:
            continue
        ms = int(dt.datetime.fromisoformat(o["date"]).timestamp() * 1000) + 12 * 3600 * 1000
        tx = {"transaction_id": f"offer:{o['id']}", "status_updated": ms, "roster_ids": [me_rid, rid],
              "roster_owner": {str(me_rid): my_uid, str(rid): o["user_id"]}, "adds": {}, "drops": {}, "draft_picks": [],
              "_offer": {"user_id": o["user_id"], "sign": 1 if c == "offer" else -1}}
        for refs, frm, to in ((o["my_gives"], me_rid, rid), (o["my_gets"], rid, me_rid)):
            for r in refs:
                if r["kind"] == "player":
                    tx["adds"][str(r["id"])] = to
                    tx["drops"][str(r["id"])] = frm
                else:
                    season, rnd, orig = (int(x) for x in str(r["id"]).split("-"))
                    tx["draft_picks"].append({"season": str(season), "round": rnd, "roster_id": orig, "owner_id": to, "previous_owner_id": frm})
        out.append(tx)
    return out
