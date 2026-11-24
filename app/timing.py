"""When to make each trade in a plan: now, right after the championship, before the NFL draft,
in the summer, or next season just before the deadline.

A trade's price is both sides' market values on the day, and those move in ways the app has
measured:
- Players age: the age curve's expected value a year out (future.asset_path), spread evenly
  over the months.
- The calendar: players' values by month for their position and age group (seasonal.py), and
  next year's picks by month until their draft (pickhistory.seasonality: early 1sts gain the
  most). Picks further out are taken as flat.
For each trade, both sides are projected to every window the plan allows. The window where
what you give is worth the most next to what you get wins if it beats the earliest one by
MIN_EDGE% (smaller swings are within the noise, and a deal you wait on can disappear);
otherwise the earliest wins. The edge is how much more your side buys then, as a share.

Windows (the next year of them, in date order): now, if trades are open; before this season's
deadline, when that's weeks off; right after the championship, when trades reopen; before the
NFL draft (April); the summer, after the rookie draft (July); and next season, just before
its deadline.

What limits a trade's windows:
- Trades are locked from the deadline until the championship ends.
- A pick has to move before its rookie draft (then it's a player).
- Win now: before this season's deadline. Compete in a later year: before that season starts,
  so whoever you get plays all of it. Franchise score goals: any window.
- A trade that sends on something an earlier trade brings in comes after it.
- If you're in this season's playoff race (RACE_ODDS% or better) and a trade weakens this
  season's lineup, it waits until after the season (except when the goal is to win now).
"""
from __future__ import annotations

import datetime as dt
import math

from . import future, pickhistory, seasonal, sleeper
from .tendencies import package_value

MIN_EDGE = 5.0        # % a later window has to beat the earliest by
RACE_ODDS = 20.0      # your playoff odds this season from which trades that weaken it wait
BUYER_ODDS = 25.0     # a partner in the playoff race (deadline.BUYER_ODDS)
AHEAD = dt.timedelta(days=370)
SOON = dt.timedelta(days=14)   # a deadline this close is "now"
MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
               "November", "December"]
P = 1.35              # consolidation exponent fallback (lg.cfg has the league's)


def _key(a) -> tuple:
    return (a["kind"], a["id"])


def _nfl_draft(year: int) -> dt.date:
    d = dt.date(year, 4, 30)
    while d.weekday() != 3:  # last Thursday of April
        d -= dt.timedelta(days=1)
    return d


def _labor_day_wed(year: int) -> dt.date:
    d = dt.date(year, 9, 1)
    while d.weekday() != 0:  # first Monday of September
        d += dt.timedelta(days=1)
    return d + dt.timedelta(days=2)


# ---------------------------------------------------------------- the calendar
def calendar(lg, today: dt.date | None = None) -> dict:
    """This league's trading calendar: each season's start, trade deadline week and the end of
    its championship, from the league's settings and Sleeper's season start (other seasons:
    the same weeks a year on). Plus when each rookie class is drafted."""
    today = today or dt.date.today()
    st = ((getattr(lg, "info", None) or {}).get("settings")) or {}
    start = None
    try:
        s = sleeper.nfl_state()
        if str(s.get("season")) == str(lg.season) and s.get("season_start_date"):
            start = dt.date.fromisoformat(s["season_start_date"])
    except Exception:  # offline: the usual start
        pass
    start = start or _labor_day_wed(lg.season)
    dl = int(st.get("trade_deadline") or 0)
    pw = int(st.get("playoff_week_start") or 15)
    champ_week = pw + {4: 2, 6: 3, 8: 3}.get(st.get("playoff_teams") or 6, 3) - 1
    seasons = {}
    for y in range(lg.season - 1, lg.season + 3):
        s0 = start + dt.timedelta(days=364 * (y - lg.season))
        ds = s0 + dt.timedelta(days=7 * (dl - 1)) if 0 < dl < 99 else None
        seasons[y] = {"start": s0, "deadline": [ds, ds + dt.timedelta(days=6)] if ds else None,
                      "deadline_week": dl if ds else None, "champ": s0 + dt.timedelta(days=7 * (champ_week - 1) + 6)}
    draft_day = None
    try:
        cfg = getattr(lg, "cfg", None) or {}
        last = next((d for d in reversed(sleeper.cached_drafts(cfg["league_id"]))
                     if d.get("start_time") and not sleeper.is_startup(lg.info, d)), None)
        if last:
            draft_day = dt.datetime.fromtimestamp(last["start_time"] / 1000).date()
    except Exception:
        pass
    return {"today": today, "season": lg.season, "seasons": seasons, "draft_day": draft_day}


def rookie_draft(cal: dict, year: int) -> dt.date:
    """When the league drafts a rookie class: last year's date, or two weeks after the NFL draft."""
    d = cal.get("draft_day")
    if d:
        return dt.date(year, d.month, min(d.day, 28))
    return _nfl_draft(year) + dt.timedelta(days=14)


def locked(cal: dict, day: dt.date) -> bool:
    """Trades are locked from the end of the deadline week until the championship ends."""
    return any(S["deadline"] and S["deadline"][1] < day <= S["champ"] for S in cal["seasons"].values())


def windows(lg, today: dt.date | None = None, cal: dict | None = None) -> list[dict]:
    """The windows to trade in over the next year, in date order: type, label, when (in words)
    and a representative day."""
    cal = cal or calendar(lg, today)
    today = cal["today"]
    out, seen = [], set()

    def add(kind, day, label, when, by):
        if kind in seen or day < today or day > today + AHEAD or locked(cal, day):
            return
        seen.add(kind)
        out.append({"type": kind, "date": day, "label": label, "when": when, "by": by})

    if not locked(cal, today):
        S = cal["seasons"].get(lg.season) or {}
        dl = S.get("deadline")
        if dl and today <= dl[1] and dl[0] - today <= SOON:
            when = "the deadline is this week" if dl[0] - today <= dt.timedelta(days=7) else f"before the deadline ({_day(dl[0])})"
        else:
            when = "while trades are open"
        add("now", today, "Now", when, "now")
    for y in sorted(cal["seasons"]):
        S = cal["seasons"][y]
        if S["deadline"]:
            d = S["deadline"][0] - dt.timedelta(days=4)
            if d > today + SOON:
                add("deadline", d, "Before the deadline" if y == lg.season else "Next season",
                    f"just before the {y} deadline (week {S['deadline_week']}, {MONTH_NAMES[d.month - 1]})", f"the {y} deadline")
        c = S["champ"] + dt.timedelta(days=4)
        add("offseason", c, "After the championship", f"early {MONTH_NAMES[c.month - 1]} {c.year}, when trades reopen",
            f"early {MONTH_NAMES[c.month - 1]}")
    for year in (today.year, today.year + 1):
        add("predraft", dt.date(year, 4, 1), "Before the NFL draft", f"March to April {year}", "April")
        summer = dt.date(year, 7, 15)
        add("summer", summer, "In the summer",
            f"June to August {year}, {'after' if rookie_draft(cal, year) < summer else 'before'} the rookie draft", "the summer")
    out.sort(key=lambda w: w["date"])
    return out


def _day(d: dt.date) -> str:
    return f"{MONTH_NAMES[d.month - 1][:3]} {d.day}"


# ---------------------------------------------------------------- values through the year
class _Ctx:
    """What projecting values needs, worked out once per league build."""

    def __init__(self, lg, cal: dict):
        self.lg, self.cal, self.today = lg, cal, cal["today"]
        self.p = ((getattr(lg, "cfg", None) or {}).get("consolidation_exponent")) or P
        S = getattr(lg, "seasonal", None) or {}
        self.groups = {(g["pos"], g["band"]): g for g in S.get("groups") or []}
        memo = future._memo(lg, "_timing_memo")
        if "tracks" not in memo:
            try:
                T = pickhistory.seasonality(lg, self.today)
                memo["tracks"] = ({(t["round"], t["tier"]): {m["month"]: m["index"] for m in t["months"]} for t in T["tracks"]},
                                  T["upcoming"])
            except Exception:  # no pick history (offline): picks are taken as flat
                memo["tracks"] = ({}, None)
        self.tracks, self.upcoming = memo["tracks"]
        self._m = {}

    def seasonal(self, pos, age, month: int) -> float | None:
        g = self.groups.get((pos, seasonal.band(pos, age)))
        return g["index"][month - 1] if g else None

    def pick_index(self, a, month: int) -> float | None:
        t = self.tracks.get((1, "early") if a["round"] == 1 and str(a.get("tier") or "").lower() == "early" else (min(a["round"], 3), None)) \
            or self.tracks.get((min(a["round"], 3), None))
        if not t or month not in pickhistory.WINDOW:
            return None
        v = t.get(month)
        if v is None:  # a month with no clean snapshots: between its neighbors
            i = pickhistory.WINDOW.index(month)
            nb = [t.get(pickhistory.WINDOW[j]) for j in (i - 1, i + 1) if 0 <= j < len(pickhistory.WINDOW)]
            nb = [x for x in nb if x]
            v = sum(nb) / len(nb) if nb else None
        return v

    def mult(self, a, day: dt.date) -> float | None:
        """Its value on that day as a multiple of today's (None: a pick that's been drafted by then)."""
        k = (a["kind"], a["id"], day)
        if k not in self._m:
            self._m[k] = self._pick(a, day) if a["kind"] == "pick" else self._player(a, day)
        return self._m[k]

    def parts(self, a, day: dt.date) -> tuple[float, float]:
        """A player's multiple split into (age curve, calendar)."""
        months = (day - self.today).days / 30.44
        v0 = float(a.get("value") or 0)
        trend = 1.0
        if v0 > 0 and months > 0:
            v1 = future.asset_path(self.lg, a)[1]
            if v1 > 0:
                trend = (v1 / v0) ** (months / 12)
        age = a.get("age")
        s0 = self.seasonal(a.get("pos"), age, self.today.month)
        s1 = self.seasonal(a.get("pos"), age + months / 12 if age is not None else None, day.month)
        return trend, (s1 / s0 if s0 and s1 else 1.0)

    def _player(self, a, day):
        trend, cal = self.parts(a, day)
        return trend * cal

    def _pick(self, a, day):
        if day >= rookie_draft(self.cal, int(a["season"])):
            return None
        if a["season"] != self.upcoming or day.month not in pickhistory.WINDOW:
            return 1.0
        # Both days inside the class's last year before its draft (June to April).
        start = dt.date(int(a["season"]) - 1, 6, 1)
        if self.today < start:
            return 1.0
        i0, i1 = self.pick_index(a, self.today.month), self.pick_index(a, day.month)
        return i1 / i0 if i0 and i1 else 1.0


def _side(X: _Ctx, assets: list, day: dt.date) -> float | None:
    """A package's value on that day as a multiple of today's (consolidation-aware)."""
    ms = [X.mult(a, day) for a in assets]
    if any(m is None for m in ms):
        return None
    now = package_value([float(a.get("value") or 0) for a in assets], X.p)
    then = package_value([float(a.get("value") or 0) * m for a, m in zip(assets, ms)], X.p)
    return then / now if now > 0 else 1.0


def edge(X: _Ctx, give: list, get: list, day: dt.date) -> float | None:
    """How much more what you give buys on that day than today, as a share (None: can't happen then)."""
    g, r = _side(X, give, day), _side(X, get, day)
    if g is None or r is None:
        return None
    return g / r - 1 if r > 0 else 0.0


# ---------------------------------------------------------------- explaining a move
def _move(X: _Ctx, a, d0: dt.date, d1: dt.date) -> str | None:
    """Why an asset's value moves between two days, in words (None for a small move)."""
    m0, m1 = X.mult(a, d0), X.mult(a, d1)
    if not m0 or not m1:
        return None
    r = m1 / m0
    pct = round(abs(r - 1) * 100)
    if pct < 2:
        return None
    month = MONTH_NAMES[d1.month - 1]
    up = r > 1
    if a["kind"] == "pick":
        return f"{a['name']}: next year's picks usually {'gain' if up else 'lose'} about {pct}% by {month}, as the draft gets closer"
    t0, c0 = X.parts(a, d0)
    t1, c1 = X.parts(a, d1)
    trend, cal = t1 / t0, c1 / c0
    if abs(math.log(cal)) >= abs(math.log(trend)):
        b = seasonal.band(a.get("pos"), a.get("age"))
        g = seasonal.group_name(a["pos"], b) if b else f"{a.get('pos')}s"
        return f"{a['name']}: {g} are usually worth about {pct}% {'more' if up else 'less'} in {month} than in {MONTH_NAMES[d0.month - 1]}"
    age = f" (age {a['age']:.0f})" if a.get("age") is not None else ""
    return f"{a['name']}{age} usually {'gains' if up else 'loses'} about {pct}% of his value by then on the age curve"


def _driver(X: _Ctx, give: list, get: list, d0: dt.date, d1: dt.date, yours: bool) -> str | None:
    """The biggest single reason the deal moves for you (yours) or against you between two days."""
    best, why = 0.0, None
    for side, sign in ((give, 1), (get, -1)):
        for a in side:
            m0, m1 = X.mult(a, d0), X.mult(a, d1)
            if not m0 or not m1:
                continue
            s = sign * math.log(m1 / m0) * (1 if yours else -1) * (float(a.get("value") or 0) ** 0.5)
            if s > best:
                txt = _move(X, a, d0, d1)
                if txt:
                    best, why = s, txt
    return why


# ---------------------------------------------------------------- a plan's timing
def context(lg, today: dt.date | None = None) -> dict:
    """The calendar, windows and value projections, for several schedule() calls."""
    cal = calendar(lg, today)
    return {"cal": cal, "W": windows(lg, cal=cal), "X": _Ctx(lg, cal)}


def schedule(lg, trades: list[dict], goal: tuple = ("lineup", 1), today: dt.date | None = None, ctx: dict | None = None) -> dict:
    """When to make each trade. trades, in plan order: {"give": [...], "get": [...], "rid": partner,
    "mine": your players and picks before it (optional, for the playoff-race rule), "num": its
    number in the plan (optional)}. goal: ("lineup", years ahead), ("franchise", years ahead) or
    ("any", None). Returns each trade's timing and the plan grouped by window."""
    ctx = ctx or context(lg, today)
    cal, W, X = ctx["cal"], ctx["W"], ctx["X"]
    today = cal["today"]
    kind, h = goal
    latest, latest_why = None, None  # the last day the goal allows, and why (a clause)
    if kind == "lineup":
        S = cal["seasons"].get(lg.season + h) or {}
        if h == 0:
            latest = S["deadline"][1] if S.get("deadline") else S.get("champ")
            latest_why = "to help this season it has to happen before the deadline"
        elif S.get("start"):
            latest = S["start"] - dt.timedelta(days=1)
            latest_why = f"it has to happen before the {lg.season + h} season starts, so whoever you get plays all of it"
    race = None
    if kind != "lineup" or h > 0:
        odds = future.now_playoff_odds(lg).get(((getattr(lg, "me", None) or {}).get("roster_id")))
        race = odds if odds is not None and odds >= RACE_ODDS else None
    their_odds = future.now_playoff_odds(lg)
    season_end = (cal["seasons"].get(lg.season) or {}).get("champ", today)
    rows, placed, got_by = [], [], {}
    num = lambda j: trades[j].get("num", j + 1)
    for i, t in enumerate(trades):
        give, get = t["give"], t["get"]
        deps = sorted({got_by[_key(a)] for a in give if _key(a) in got_by})
        lo = max((placed[j] for j in deps if placed[j] is not None), default=0)
        weakens = False
        if race is not None and t.get("mine"):
            gk = {_key(a) for a in give}
            before = future.lineup_points(lg, t["mine"], 0)
            after = future.lineup_points(lg, [a for a in t["mine"] if _key(a) not in gk] + list(get), 0)
            weakens = after < before - 0.5
        opts, reason = [], {}
        for k, w in enumerate(W):
            e = edge(X, give, get, w["date"])
            bad = None
            if e is None:
                pk = next((a for a in give + get if a["kind"] == "pick" and X.mult(a, w["date"]) is None), None)
                bad = f"pick:{pk['season']}" if pk else "gone"
            elif latest and w["date"] > latest:
                bad = "goal"
            elif k < lo:
                bad = "order"
            elif weakens and w["date"] <= season_end:
                bad = "race"
            opts.append({"type": w["type"], "label": w["label"], "when": w["when"], "date": w["date"].isoformat(),
                         "edge": None if e is None else round(100 * e, 1), "ok": bad is None})
            if bad:
                reason[k] = bad
        ok = [k for k, o in enumerate(opts) if o["ok"]]
        after_txt = [num(j) for j in deps]
        if not ok:
            placed.append(None)
            notes = [latest_why[0].upper() + latest_why[1:] + "."] if latest_why and "goal" in reason.values() else []
            if locked(cal, today):
                notes.append("Trades are locked from the deadline until the championship ends.")
            rows.append({"type": None, "label": "Not in time", "when": None, "date": None, "gain": None, "options": opts,
                         "after": after_txt, "notes": notes or ["No window ahead fits this trade."]})
            for a in get:
                got_by[_key(a)] = i
            continue
        e = {k: opts[k]["edge"] / 100 for k in ok}
        base = ok[0]
        best = max(ok, key=lambda k: (e[k], -k))
        gain = (1 + e[best]) / (1 + e[base]) - 1
        pick = best if gain * 100 >= MIN_EDGE else base
        w, w0 = W[pick], W[base]
        notes = []
        if deps:
            names = ", ".join(a["name"] for a in give if got_by.get(_key(a)) in deps)
            notes.append(f"After trade {', '.join(str(n) for n in after_txt)}, which brings in {names}.")
        if "race" in reason.values():
            notes.append("You're in this season's playoff race and this trade weakens your lineup, so it waits until after the season.")
        later = [k for k in ok if k > base]
        if pick != base:
            d = _driver(X, give, get, w0["date"], w["date"], True)
            notes.append(f"Waiting should get you about {round(gain * 100)}% more for what you give" + (f": {d}." if d else "."))
        else:
            worse = [k for k in later if (1 + e[k]) / (1 + e[base]) - 1 <= -MIN_EDGE / 100]
            if worse:
                loss = lambda k: round(100 * (1 - (1 + e[k]) / (1 + e[base])))
                k0, kw = worse[0], min(worse, key=lambda k: e[k])  # the first window that costs, and the one that costs most
                d = _driver(X, give, get, w0["date"], W[k0]["date"], False)
                txt = (f"Don't wait: by {W[k0]['by']} the same deal usually costs you about {loss(k0)}% more" if kw == k0 or loss(kw) < loss(k0) + 5
                       else f"Don't wait: the same deal usually costs you about {loss(k0)}% more by {W[k0]['by']} and {loss(kw)}% more by {W[kw]['by']}")
                notes.append(txt + (f". {d[0].upper()}{d[1:]}." if d else "."))
            elif later:
                notes.append(f"No later window moves this deal by {MIN_EDGE:.0f}% or more, so there's no reason to wait.")
        if w["type"] == "now" and "deadline" in w["when"] and t.get("rid") is not None and (their_odds.get(t["rid"]) or 0) >= BUYER_ODDS \
                and any(a["kind"] == "player" for a in give):
            notes.append("They're in the playoff race, and contenders pay the most for help before the deadline.")
        # Limits that cut off a later window that would have been better, or that a wait runs up against.
        goal_k = [k for k, bad in reason.items() if bad == "goal" and k > pick and opts[k]["edge"] is not None
                  and (1 + opts[k]["edge"] / 100) / (1 + e[pick]) - 1 >= MIN_EDGE / 100]
        if goal_k and latest_why:
            k = max(goal_k, key=lambda k: opts[k]["edge"])
            more = round(100 * ((1 + opts[k]["edge"] / 100) / (1 + e[pick]) - 1))
            notes.append(f"Waiting until {W[k]['by']} would usually get you about {more}% more, but {latest_why}.")
        if pick != base:
            for y in sorted({int(bad.split(":")[1]) for k, bad in reason.items() if bad.startswith("pick:") and k > pick}):
                notes.append(f"Don't let it slip past the {y} rookie draft (around {_day(rookie_draft(cal, y))}): the pick becomes a player then.")
        placed.append(pick)
        rows.append({"type": w["type"], "label": w["label"], "when": w["when"], "date": w["date"].isoformat(),
                     "gain": round(100 * gain, 1) if pick != base else 0.0, "options": opts, "after": after_txt, "notes": notes})
        for a in get:
            got_by[_key(a)] = i
    groups = []
    for i, r in enumerate(rows):
        if r["type"] is None:
            continue
        g = next((g for g in groups if g["type"] == r["type"]), None)
        if not g:
            g = {"type": r["type"], "label": r["label"], "when": r["when"], "date": r["date"], "trades": []}
            groups.append(g)
        g["trades"].append(num(i))
    groups.sort(key=lambda g: g["date"])
    return {"trades": rows, "schedule": groups, "today": today.isoformat(), "locked": locked(cal, today)}


def for_refs(lg, refs: list[dict], goal: tuple = ("lineup", 1), today: dt.date | None = None) -> dict | None:
    """schedule() for saved trades ({"b_rid", "a_gives", "b_gives"}), replayed in order. Trades
    whose players and picks aren't where they need to be get no timing."""
    me = getattr(lg, "me", None)
    if not me:
        return None
    own, assets = {}, {}
    for t in lg.teams.values():
        for a in t["players"] + t["picks"]:
            own[_key(a)] = t["roster_id"]
            assets[_key(a)] = a
    rid_me = me["roster_id"]
    trades, index = [], []
    for i, r in enumerate(refs):
        gk = [(x["kind"], str(x["id"])) for x in r.get("a_gives") or []]
        rk = [(x["kind"], str(x["id"])) for x in r.get("b_gives") or []]
        b = r.get("b_rid")
        if not gk or not rk or any(own.get(k) != rid_me for k in gk) or any(own.get(k) != b for k in rk):
            continue
        mine = [assets[k] for k, rid in own.items() if rid == rid_me]
        trades.append({"give": [assets[k] for k in gk], "get": [assets[k] for k in rk], "rid": b, "mine": mine, "num": i + 1})
        index.append(i)
        for k in gk:
            own[k] = b
        for k in rk:
            own[k] = rid_me
    S = schedule(lg, trades, goal, today)
    by = dict(zip(index, S["trades"]))
    return {"trades": [by.get(i) for i in range(len(refs))], "schedule": S["schedule"], "today": S["today"], "locked": S["locked"]}
