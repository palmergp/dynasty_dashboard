"""Proposed trade plans: a few trades chosen to make you good in a target year, or to raise your
franchise score.

Goals: win now, or compete in 1, 2 or 3 years. The target is your projected starting lineup
in that year, in expected points per week (the rebuild timeline's model: players age along
the age curves and their values become points; each pick becomes a rookie at whichever
position helps that lineup most; the bench covers the weeks starters miss), plus some weight
on what your whole roster is worth today (the franchise score's measure), so a plan doesn't
empty the cupboard for a point a week. "Win now" uses this season's production (redraft
values) instead.

Franchise score goals: what everything you own is projected to be worth in a year (now, or
1-3 years out: players along the age curves, picks becoming rookies), no lineup in it. Trades
are close to fair at today's prices, so the score can't rise much right away; the room is in
selling what's about to lose value for what's about to gain it, which shows a year or more
out. "Best year" builds the plan for each year and takes the earliest that gets BEST_SHARE of
the biggest gain any year offers: most of the benefit, without aiming further out than it
pays to. QBs: as for a lineup goal, but only players count (no drafting one in).

Every plan also says when to make each trade (timing.py): now, after the championship,
before the NFL draft, in the summer or next season, from how both sides' values usually move
until then.

Your settings steer it:
- keep: players and picks it never trades away.
- sell: players and picks you want moved. The goal treats them as already gone (their points
  don't count), so a trade that sends one out costs nothing toward the goal, and they're
  always offered. Trades that move them go first, while any is left; if no deal a partner
  would likely accept moves one, the plan says so.
- skip: managers it doesn't trade with.
- max_trades (1-6), and spend: how many franchise-score points the whole plan may give up.
- deep (look ahead): see below.
- prefix: trades you've already picked (a backup offer you chose, or the start of a saved
  plan); they go first, as given. ban: deals not to propose again (ones they turned down).

Quarterbacks: a plan can't leave you fewer starting-caliber QBs in the target year than you
need (two in superflex), unless you already have fewer. A backup projects near 0 points and
doesn't count. A pick counts when the plan drafts a QB with it who projects as a starter by
then: selling a QB and replacing him in the draft is allowed, and flagged.

The search, each round: for every team you don't skip, your assets that add least to the goal
per unit of market value (and anything you marked to sell), their assets that add most, and
every 1-3 for 1-2 package between them that they'd plausibly accept (their own team context
and the calculators they seem to use, as in Find trades). Each is scored by its expected gain
(your gain toward the goal x the chance they accept).
- One at a time (the default): the best-scoring trade goes in, the league is re-projected as
  if it happened, and the next round runs on that. Among trades nearly as good as the best
  (NEAR), the one that raises your playoff odds in the target year most wins: a safer roster
  over a boom-or-bust one when the projections are close. Assets a trade brings in aren't
  re-traded.
- Look ahead (deep): BEAM partial plans are carried each round (ranked by expected gain so
  far), each extended by its BRANCH best trades. That finds chains one-at-a-time misses (sell
  two pieces for a pick, then package the pick for a star), and assets a trade brings in can
  be traded again (not back to the team they came from). The finished plans, and the
  one-at-a-time plan, are then compared on what you'll see: your playoff odds in the target
  year, then the goal (this season: the goal). So it's never worse than one at a time, and
  it costs several times the time.
It stops after max_trades or when nothing helps enough. At most two trades per partner.

Each step also lists backup offers: the next-best trades from that point, with other managers
where possible, so a no doesn't end the plan. Each trade shows its effect on your rank, your
playoff odds in the target year (future.playoff_odds) and your franchise score.
"""
from __future__ import annotations

import heapq
import json
import time
from itertools import combinations

from . import future, plan, suggest, timing
from .plan import Planned, _ownership, _slim, franchise
from .tendencies import package_value
from .trade import acceptance, context_value, market_view, perceived_gain, roster_cost_fn

GOALS = {"now": (0, "Win now"), "1": (1, "Compete in one year"), "2": (2, "Compete in two years"), "3": (3, "Compete in three years"),
         "franchise": (None, "Franchise score"),  # the best year, worked out
         **{f"franchise-{h}": (h, "Franchise score" + (" now" if h == 0 else f" in {h} year{'s' if h > 1 else ''}")) for h in range(future.YEARS + 1)}}
COMPARE = ["now", "1", "2", "3", "franchise"]
BEST_SHARE = 0.75    # the best year for the franchise score: the earliest that gets this share of the biggest gain
FRANCHISE_W = 0.3    # weight on today's roster value, at the lineup's own points-per-value rate
MAX_TRADES = 4       # default; settings allow 1-6
TRADE_LIMIT = 6
MAX_FRANCHISE_DROP = 5  # default franchise-score points a whole plan may give up (5 = 5% of the league-average team's value)
SPEND_LIMIT = 30
PER_PARTNER = 2
GIVE_POOL, GET_POOL = 8, 8
MIN_ACCEPT = 50
MIN_GAIN = 0.002     # stop when the best trade adds less than 0.2% to the objective
MARKET_BAND = (0.7, 1.6)  # what you get vs. give at market value: overpay by 30% at most
KEEP_TOP = 40        # trades kept from a search, best first
BOUND_SLACK = 1.05   # a package's best case is its pieces' gains summed; a little slack for lineups where pieces help each other
ALTS = 3             # backup offers per step
ALT_SHARE = 0.4      # a backup offer has at least 40% of the chosen trade's expected gain
NEAR = 0.85          # trades within 15% of the best expected gain are compared on playoff odds
SHORTLIST = 4
BEAM, BRANCH = 3, 4  # look ahead: partial plans kept each round, and trades tried from each


# ---------------------------------------------------------------- settings
def _key(a) -> tuple:
    return (a["kind"], a["id"])


def _ref(t: dict) -> dict:
    side = lambda xs: sorted(({"kind": str(r["kind"]), "id": str(r["id"])} for r in xs or []), key=lambda r: (r["kind"], r["id"]))
    return {"b_rid": int(t["b_rid"]), "a_gives": side(t.get("a_gives")), "b_gives": side(t.get("b_gives"))}


def _sig(rid, give_keys, get_keys) -> tuple:
    return (int(rid), frozenset(give_keys), frozenset(get_keys))


def _ref_sig(r: dict) -> tuple:
    return _sig(r["b_rid"], ((x["kind"], x["id"]) for x in r["a_gives"]), ((x["kind"], x["id"]) for x in r["b_gives"]))


def options(raw: dict | None = None) -> dict:
    """The settings, cleaned up (and in a canonical order, so equal settings cache together)."""
    raw = raw or {}
    keys = lambda xs: sorted({str(x) for x in xs or [] if ":" in str(x)})
    keep = keys(raw.get("keep"))
    try:
        n = int(raw.get("max_trades") or MAX_TRADES)
    except (TypeError, ValueError):
        n = MAX_TRADES
    try:
        spend = float(MAX_FRANCHISE_DROP if raw.get("spend") is None else raw["spend"])
    except (TypeError, ValueError):
        spend = MAX_FRANCHISE_DROP
    return {"keep": keep, "sell": [k for k in keys(raw.get("sell")) if k not in keep],
            "skip": sorted({int(x) for x in raw.get("skip") or [] if str(x).lstrip("-").isdigit()}),
            "max_trades": min(max(n, 1), TRADE_LIMIT), "spend": min(max(spend, 0.0), SPEND_LIMIT), "deep": bool(raw.get("deep")),
            "prefix": [_ref(t) for t in raw.get("prefix") or []], "ban": [_ref(t) for t in raw.get("ban") or []]}


def _split(keys: list[str]) -> set:
    return {tuple(k.split(":", 1)) for k in keys}


def goal_spec(goal: str | None) -> tuple:
    """("lineup" or "franchise", years ahead). The franchise score's best year is ("franchise", None);
    no goal (trades you put together yourself) is ("any", None)."""
    if not goal or goal not in GOALS:
        return ("any", None)
    if goal.startswith("franchise"):
        return ("franchise", GOALS[goal][0])
    return ("lineup", GOALS[goal][0])


# ---------------------------------------------------------------- the goal
class _Goal:
    """The objective for one team: expected lineup points per week in year h (bench depth
    included), plus `lam` x today's roster value (FRANCHISE_W, turned into points at the
    lineup's points per value). Assets in `sell` don't count toward the lineup."""
    kind = "lineup"

    def __init__(self, lg, h: int, sell=()):
        self.lg, self.h = lg, h
        self._c, self._w = {}, {}
        self.line = future.qb_line(lg, h)
        self.lam = 0.0
        self.sell = set(sell)

    def cands(self, a) -> list:
        """The asset's lineup choices in the goal year (none if it can't play by then)."""
        k = _key(a)
        if k not in self._c:
            self._c[k] = future.playable(self.lg, future.candidates(self.lg, [a], self.h), self.h)
        return self._c[k]

    def pts(self, a) -> float:
        """Its best projection in the goal year, in points per week."""
        return max((c[0] for c in self.cands(a)), default=0.0)

    def worth(self, a) -> float:
        """Roster value: today's dynasty value, the franchise score's measure."""
        return float(a["value"])

    def then(self, a) -> float:
        """Dynasty value in the goal year."""
        k = _key(a)
        if k not in self._w:
            self._w[k] = float(a["value"]) if self.h == 0 else future.asset_path(self.lg, a)[self.h]
        return self._w[k]

    def lineup(self, assets, detail: bool = False, goal: bool = False):
        """The lineup in the goal year; with goal, without the assets you want to sell."""
        return future.fill(self.lg, [c for a in assets if not (goal and _key(a) in self.sell) for c in self.cands(a)], detail, y=self.h)

    def fill(self, cands: list, detail: bool = False, goal: bool = False):
        """lineup() from candidates already collected."""
        if goal and self.sell:
            cands = [c for c in cands if c[2] not in self.sell]
        return future.fill(self.lg, cands, detail, y=self.h)

    def qbs(self, picked) -> int:
        return sum(1 for _, c in picked if c[1] == "QB" and c[0] >= self.line)

    def set_scale(self, assets) -> None:
        """Points per unit of roster value, from this lineup: what FRANCHISE_W of value is worth."""
        total, picked = self.lineup(assets, detail=True)
        v = sum(self.worth(c[3]) for _, c in picked)
        self.lam = FRANCHISE_W * (total / v if v > 0 else 1 / 300)

    def score(self, assets) -> float:
        return self.lineup(assets, goal=True) + self.lam * sum(self.worth(a) for a in assets)

    def strength(self, assets) -> float:
        return self.lineup(assets)


class _FranchiseGoal(_Goal):
    """The franchise score goal: what your players and picks are projected to be worth in year h
    (today's values for h = 0), summed, without the ones you want to sell. No lineup in it.
    QBs: starting-caliber QB players that year (a pick isn't counted as one)."""
    kind = "franchise"

    def val(self, a) -> float:
        return 0.0 if _key(a) in self.sell else self.then(a)

    def score(self, assets) -> float:
        return sum(self.val(a) for a in assets)

    def strength(self, assets) -> float:
        return sum(self.then(a) for a in assets)

    def set_scale(self, assets) -> None:
        self.lam = 0.0

    def is_qb(self, a) -> bool:
        return a["kind"] == "player" and a.get("pos") == "QB" and self.pts(a) >= self.line

    def qb_count(self, assets) -> int:
        return sum(1 for a in assets if self.is_qb(a))


# ---------------------------------------------------------------- search state
class _State:
    """Where a plan has got to: who owns what, what you've given and got (from whom), trades
    per partner, and the expected gain so far."""
    __slots__ = ("own", "given", "got", "per", "sigs", "value")

    def __init__(self, own: dict, given=frozenset(), got=None, per=None, sigs=frozenset(), value=0.0):
        self.own, self.given, self.got, self.per = own, frozenset(given), got or {}, per or {}
        self.sigs, self.value = sigs, value

    def child(self, c: dict, rid_me) -> "_State":
        own = dict(self.own)
        for a in c["give"]:
            own[_key(a)] = c["rid"]
        for a in c["get"]:
            own[_key(a)] = rid_me
        got = {k: v for k, v in self.got.items() if k not in {_key(a) for a in c["give"]}}
        got.update({_key(a): c["rid"] for a in c["get"]})
        per = dict(self.per)
        per[c["rid"]] = per.get(c["rid"], 0) + 1
        return _State(own, self.given | {_key(a) for a in c["give"]}, got, per, self.sigs | {c["sig"]}, self.value + c["score"])


class _Ctx:
    """Everything a search needs that doesn't change between rounds."""

    def __init__(self, lg, G, O: dict):
        self.lg, self.G, self.O = lg, G, O
        self.rid_me = lg.me["roster_id"]
        self.own0, self.assets = _ownership(lg)
        self.keep, self.sell = _split(O["keep"]), _split(O["sell"])
        self.skip = set(O["skip"])
        self.banned = {_ref_sig(r) for r in O["ban"]}
        self.p, self.mv = lg.cfg["consolidation_exponent"], lg.cfg["suggestion_min_value"]
        self._planned, self._searched = {}, {}
        self.avg_h = None

    def planned(self, st: _State) -> Planned:
        P = self._planned.get(st.sigs)
        if P is None:
            P = self._planned[st.sigs] = Planned(self.lg, st.own, self.assets)
        return P

    def rosters(self, P) -> dict:
        return {rid: t["players"] + t["picks"] for rid, t in P.teams.items()}

    def odds(self, P) -> float | None:
        """Your playoff odds in the goal year with these rosters (None for this season, and for a
        franchise score goal)."""
        if not self.G.h or self.G.kind == "franchise":
            return None
        return future.playoff_odds(self.lg, self.rosters(P), self.G.h)[self.rid_me]

    def fscore(self, P) -> dict:
        """Franchise score in the goal year: your players' and picks' projected value then vs. the
        league average (100). Trades only move value around, so the average stays put."""
        vals = {rid: sum(self.G.then(a) for a in t["players"] + t["picks"]) for rid, t in P.teams.items()}
        if self.avg_h is None:
            self.avg_h = sum(vals.values()) / (len(vals) or 1)
        me = vals[self.rid_me]
        exact = 100 * me / (self.avg_h or 1)
        return {"score": round(exact), "exact": exact, "value": round(me),
                "rank": 1 + sum(1 for r, v in vals.items() if r != self.rid_me and v > me)}


def _mix(a: list, b: list, n: int) -> list:
    """The first n distinct items, alternating between two orderings."""
    out, seen = [], set()
    for x, y in zip(a, b):
        for z in (x, y):
            if id(z) not in seen and len(out) < n:
                seen.add(id(z))
                out.append(z)
    return out


def _rank(G, P, rid_me) -> int:
    s = {rid: G.strength(t["players"] + t["picks"]) for rid, t in P.teams.items()}
    return 1 + sum(1 for rid, v in s.items() if rid != rid_me and v > s[rid_me])


def _judge(X: _Ctx, P, them, tend, give, get) -> float:
    """How likely they are to accept, as they'd see it (their team context and calculators)."""
    p = X.p
    g_them = package_value([context_value(a, them, tend) for a in give], p)
    r_them = package_value([context_value(a, them, tend) for a in get], p)
    v_give = package_value([market_view(a, tend) for a in give], p)
    v_get = package_value([market_view(a, tend) for a in get], p)
    cut_t = roster_cost_fn(P, them)(sum(a["kind"] == "player" for a in give), {a["id"] for a in get})
    return acceptance(perceived_gain(g_them, r_them, v_give, v_get, cut_t), tend, len(give), len(get))[0]


def _search(X: _Ctx, st: _State, floors: dict, retrade: bool = False) -> list[dict]:
    """Every acceptable trade from this point, best expected gain first (at most KEEP_TOP).
    retrade: assets the plan brought in can be traded on (look ahead)."""
    key = (st.sigs, retrade and bool(st.got))
    if key not in X._searched:
        X._searched[key] = _find(X, st, floors, retrade)
    return X._searched[key]


def _find(X: _Ctx, st: _State, floors: dict, retrade: bool) -> list[dict]:
    G, lg, rid_me = X.G, X.lg, X.rid_me
    value_goal = G.kind == "franchise"
    P = X.planned(st)
    me = P.me
    mine = me["players"] + me["picks"]
    w_mine = sum(G.worth(a) for a in mine)
    base = G.score(mine)
    # My side: what costs the goal least per unit of market value, plus anything to sell.
    blocked = X.keep | (set() if retrade else set(st.got))
    sellable = [a for a in mine if _key(a) not in blocked and (a["value"] >= X.mv or _key(a) in X.sell)]
    if value_goal:  # a sum: each piece costs exactly its own projected value
        cost = {_key(a): G.val(a) for a in sellable}
    else:
        cost = {_key(a): base - G.score([x for x in mine if x is not a]) for a in sellable}
    give_pool = _mix(sorted(sellable, key=lambda a: cost[_key(a)] / (a["value"] or 1)), sorted(sellable, key=lambda a: -a["value"]), GIVE_POOL)
    give_pool += [a for a in sellable if _key(a) in X.sell and a not in give_pool]
    my_cut = roster_cost_fn(P, me)
    base_c = [] if value_goal else sorted((c for a in mine for c in G.cands(a)), key=lambda c: -c[0])
    qb_have = G.qb_count(mine) if value_goal else None
    out, best = [], []  # best: the top KEEP_TOP scores so far (a min-heap)
    for rid, them in P.teams.items():
        if rid == rid_me or rid in X.skip or st.per.get(rid, 0) >= PER_PARTNER:
            continue
        tend = lg.tendencies.get(them["owner_id"]) or {}
        theirs = [a for a in them["players"] + them["picks"] if _key(a) not in st.given and a["value"] >= X.mv]
        add = {_key(a): (G.then(a) if value_goal else G.score(mine + [a]) - base) for a in theirs}
        alone = {k: v - G.lam * G.worth(X.assets.get(k) or {"value": 0}) for k, v in add.items()}  # his points alone
        helps = [a for a in theirs if add[_key(a)] > 0]
        get_pool = _mix(sorted(helps, key=lambda a: -add[_key(a)] / (a["value"] or 1)), sorted(helps, key=lambda a: -add[_key(a)]), GET_POOL)
        pool = [a for a in give_pool if st.got.get(_key(a)) != rid]  # nothing goes back where it came from
        for ng in (1, 2, 3):
            for give in combinations(pool, ng):
                give_keys = {_key(a) for a in give}
                mkt_give = package_value([a["value"] for a in give], X.p)
                w_give = sum(G.worth(a) for a in give)
                kept_c = None if value_goal else [c for c in base_c if c[2] not in give_keys]
                lost = sum(cost[_key(a)] for a in give) if value_goal else 0.0
                sells = bool(X.sell) and any(k in X.sell for k in give_keys)
                for nr in ((1,) if ng == 3 else (1, 2)):
                    for get in combinations(get_pool, nr):
                        # Best case: each piece's gain alone, summed (a lineup rarely gains more from two
                        # than from each alone), plus the value swing. If even that can't make the list, skip.
                        # (A value goal's is exact but for roster cuts.)
                        ub = sum(alone[_key(a)] for a in get) - lost + G.lam * (sum(G.worth(a) for a in get) - w_give)
                        if ub <= MIN_GAIN * base or (not sells and len(best) >= KEEP_TOP and ub * BOUND_SLACK <= best[0]):
                            continue
                        bar = best[0] if len(best) >= KEEP_TOP and not sells else None
                        c = _consider(X, P, them, tend, rid, give, get, give_keys, mkt_give, w_give, w_mine, kept_c, base, my_cut, floors,
                                      bar=bar, qb_have=qb_have)
                        if c:
                            out.append(c)
                            (heapq.heappush if len(best) < KEEP_TOP else heapq.heappushpop)(best, c["score"])
    out.sort(key=lambda c: -c["score"])
    top = out[:KEEP_TOP]
    if X.sell:  # keep the best few that move something you want sold, even if they rank lower
        top += [c for c in out[KEEP_TOP:] if any(_key(a) in X.sell for a in c["give"])][:10]
    return top


def _prefer_sell(X: _Ctx, st: _State, cands: list[dict]) -> list[dict]:
    """While something you marked to sell is still yours, the trades that move it come first:
    only those, when there are any."""
    left = {k for k in X.sell if st.own.get(k) == X.rid_me}
    moving = [c for c in cands if any(_key(a) in left for a in c["give"])] if left else []
    return moving or cands


def _consider(X, P, them, tend, rid, give, get, give_keys, mkt_give, w_give, w_mine, kept_c, base, my_cut, floors, forced=False, bar=None,
              qb_have=None):
    """One trade, scored, or None if it breaks a rule (forced trades are only scored). kept_c:
    the lineup candidates of what you keep (a lineup goal). bar: a score it must beat to matter
    (the gain is the most it can score), so the acceptance odds aren't worked out for nothing.
    qb_have: your starting-caliber QBs before it (a value goal)."""
    G = X.G
    sig = _sig(rid, give_keys, (_key(a) for a in get))
    if not forced and sig in X.banned:
        return None
    mkt_get = package_value([a["value"] for a in get], X.p)
    if not forced and not MARKET_BAND[0] <= mkt_get / (mkt_give or 1) <= MARKET_BAND[1]:
        return None
    w_after = w_mine - w_give + sum(G.worth(a) for a in get)
    if not forced and w_after < floors["value"]:
        return None
    n_in = sum(a["kind"] == "player" for a in get)
    if G.kind == "franchise":
        if not forced and qb_have is not None and qb_have - sum(map(G.is_qb, give)) + sum(map(G.is_qb, get)) < floors["qb"]:
            return None
        gain = sum(G.then(a) for a in get) - sum(G.val(a) for a in give) - my_cut(n_in, give_keys)
        if not forced and (gain <= MIN_GAIN * base or (bar is not None and gain <= bar)):
            return None
        acc = _judge(X, P, them, tend, give, get)
        if not forced and acc < MIN_ACCEPT:
            return None
        return {"score": gain * acc / 100, "gain": gain, "acc": acc, "rid": rid, "give": list(give), "get": list(get),
                "mkt_give": mkt_give, "mkt_get": mkt_get, "sig": sig}
    after_c = kept_c + [c for a in get for c in G.cands(a)]
    if G.sell:
        pts = G.fill(after_c, goal=True)
        _, sel = G.fill(after_c, detail=True)
    else:
        pts, sel = G.fill(after_c, detail=True)
    if not forced and G.qbs(sel) < floors["qb"]:
        return None
    gain = pts + G.lam * w_after - base - G.lam * my_cut(n_in, give_keys)
    if not forced and (gain <= MIN_GAIN * base or (bar is not None and gain <= bar)):
        return None
    acc = _judge(X, P, them, tend, give, get)
    if not forced and acc < MIN_ACCEPT:
        return None
    return {"score": gain * acc / 100, "gain": gain, "acc": acc, "rid": rid, "give": list(give), "get": list(get),
            "mkt_give": mkt_give, "mkt_get": mkt_get, "sig": sig}


def _forced(X: _Ctx, st: _State, ref: dict) -> dict | None:
    """A trade you picked, scored from this point (None if its assets aren't where it needs them)."""
    rid = ref["b_rid"]
    gk = [(r["kind"], r["id"]) for r in ref["a_gives"]]
    rk = [(r["kind"], r["id"]) for r in ref["b_gives"]]
    if rid not in X.lg.teams or rid == X.rid_me or not gk or not rk:
        return None
    if any(st.own.get(k) != X.rid_me for k in gk) or any(st.own.get(k) != rid for k in rk):
        return None
    P = X.planned(st)
    them, G = P.teams[rid], X.G
    give = sorted((next(a for a in P.me["players"] + P.me["picks"] if _key(a) == k) for k in gk), key=lambda a: -a["value"])
    get = sorted((next(a for a in them["players"] + them["picks"] if _key(a) == k) for k in rk), key=lambda a: -a["value"])
    mine = P.me["players"] + P.me["picks"]
    tend = X.lg.tendencies.get(them["owner_id"]) or {}
    kept_c = None if G.kind == "franchise" else [c for a in mine if _key(a) not in set(gk) for c in G.cands(a)]
    return _consider(X, P, them, tend, rid, give, get, set(gk), package_value([a["value"] for a in give], X.p),
                     sum(G.worth(a) for a in give), sum(G.worth(a) for a in mine), kept_c, G.score(mine), roster_cost_fn(P, P.me), {}, forced=True)


# ---------------------------------------------------------------- choosing trades
def _choose(X: _Ctx, st: _State, cands: list[dict]) -> dict:
    """The best trade, unless one nearly as good raises your playoff odds more."""
    best = cands[0]
    short = [c for c in cands[:SHORTLIST] if c["score"] >= NEAR * best["score"]]
    if not X.G.h or X.G.kind == "franchise" or len(short) < 2:
        return best
    o0 = X.odds(X.planned(st))
    for c in short:
        c["odds_gain"] = X.odds(X.planned(st.child(c, X.rid_me))) - o0
    return max(short, key=lambda c: (round(c["acc"] * c["odds_gain"] / 100), c["score"]))


def _alts(cands: list[dict], chosen: dict) -> list[dict]:
    """Backup offers for a step: the next-best trades, other managers first."""
    ok = [c for c in cands if c is not chosen and c["score"] >= ALT_SHARE * chosen["score"]]
    out, seen = [], {chosen["rid"]}
    for c in ok:
        if c["rid"] not in seen:
            seen.add(c["rid"])
            out.append(c)
    gets = {frozenset(_key(a) for a in chosen["get"])} | {frozenset(_key(a) for a in c["get"]) for c in out}
    for c in ok:  # few other managers: the same one, for something else
        g = frozenset(_key(a) for a in c["get"])
        if len(out) < ALTS and c not in out and g not in gets:
            gets.add(g)
            out.append(c)
    return sorted(out[:ALTS], key=lambda c: -c["score"])


def _greedy(X: _Ctx, st: _State, n: int, floors: dict) -> list[tuple]:
    path = []
    for _ in range(n):
        cands = _prefer_sell(X, st, _search(X, st, floors))
        if not cands:
            break
        c = _choose(X, st, cands)
        path.append((c, _alts(cands, c), st))
        st = st.child(c, X.rid_me)
    return path


def _deep(X: _Ctx, st0: _State, n: int, floors: dict) -> list[tuple]:
    """Look ahead: the one-at-a-time plan and the beam's plans, and the best of them at the end
    (playoff odds in the goal year, then the goal itself; this season or a franchise score goal:
    the goal)."""
    quick = _greedy(X, st0, n, floors)
    end = st0
    for c, _, _ in quick:
        end = end.child(c, X.rid_me)
    finals = [(end, quick)] + _beam(X, st0, n, floors)
    finals = [f for f in finals if f[1]] or finals
    goal = lambda st: X.G.score(X.planned(st).me["players"] + X.planned(st).me["picks"])
    if X.G.h and X.G.kind != "franchise":
        return max(finals, key=lambda f: (round(X.odds(X.planned(f[0]))), goal(f[0])))[1]
    return max(finals, key=lambda f: goal(f[0]))[1]


def _beam(X: _Ctx, st0: _State, n: int, floors: dict) -> list[tuple]:
    """Carry BEAM partial plans, extend each by its BRANCH best trades every round. Returns the
    finished plans as (state, path)."""
    beam, done = [(st0, [])], []
    for _ in range(n):
        nxt = []
        for st, path in beam:
            cands = _prefer_sell(X, st, _search(X, st, floors, retrade=True))
            kids, seen = [], set()
            for c in cands:
                k = (c["rid"], frozenset(_key(a) for a in c["get"]))
                if k not in seen:
                    seen.add(k)
                    kids.append(c)
                if len(kids) == BRANCH:
                    break
            if not kids:
                done.append((st, path))
            for c in kids:
                nxt.append((st.child(c, X.rid_me), path + [(c, _alts(cands, c), st)]))
        if not nxt:
            beam = []
            break
        uniq = {}
        for st, path in sorted(nxt, key=lambda x: -x[0].value):
            uniq.setdefault(st.sigs, (st, path))  # the same trades in another order
        beam = list(uniq.values())[:BEAM]
    return done + beam


# ---------------------------------------------------------------- the plan
def propose(lg, goal: str, opts: dict | None = None) -> dict:
    t0 = time.time()
    O = options(opts)
    kind, h = goal_spec(goal)
    out = _best_year(lg, O) if h is None else _finish(lg, _core(lg, kind, h, O), goal)
    out["seconds"] = round(time.time() - t0, 1)
    return out


def _years(lg) -> list[str]:
    return ["Now"] + [str(lg.season + y) for y in range(1, future.YEARS + 1)]


def _core(lg, kind: str, h: int, O: dict) -> dict:
    """The plan's trades for one goal and settings. Kept for the league build, so the franchise
    score's best year and a year picked by hand share the work."""
    memo = future._memo(lg, "_plan_core_memo")
    key = (kind, h, json.dumps(O, sort_keys=True))
    if key in memo:
        return memo[key]
    G = (_FranchiseGoal if kind == "franchise" else _Goal)(lg, h, sell=_split(O["sell"]))
    X = _Ctx(lg, G, O)
    rid_me = X.rid_me
    need_qb = 2 if lg.superflex else 1
    st0 = _State(X.own0)
    P0 = X.planned(st0)
    start_assets = P0.me["players"] + P0.me["picks"]
    G.set_scale(start_assets)
    qbs0 = G.qb_count(start_assets) if kind == "franchise" else G.qbs(G.lineup(start_assets, detail=True)[1])
    f0 = franchise(P0.teams, rid_me)
    floors = {"qb": min(need_qb, qbs0),  # never fewer starting QBs in the goal year than this
              "value": f0["value"] - O["spend"] / 100 * f0["avg"]}  # the least the plan may leave you with

    # Trades you've already picked go first, as given.
    notes, steps, st = [], [], st0
    for i, ref in enumerate(O["prefix"]):
        c = _forced(X, st, ref)
        if c is None:
            notes.append(f"Your trade {i + 1} can't go ahead as it was (something in it has moved), so it's left out.")
            continue
        steps.append((c, [], st, True))
        st = st.child(c, rid_me)
    left = max(O["max_trades"] - len(steps), 0)
    path = (_deep if O["deep"] else _greedy)(X, st, left, floors) if left else []
    steps += [(c, alts, s, False) for c, alts, s in path]
    end = st0
    for c, _, _, _ in steps:
        end = end.child(c, rid_me)
    core = {"G": G, "X": X, "O": O, "kind": kind, "h": h, "steps": steps, "st0": st0, "end": end, "f0": f0,
            "qbs0": qbs0, "notes": notes, "need_qb": need_qb}
    if kind == "franchise":
        core["score"] = [X.fscore(P0), X.fscore(X.planned(end))]
        core["gain"] = core["score"][1]["exact"] - core["score"][0]["exact"]
    X._searched.clear()  # searches aren't needed again, and the leagues as planned take a few ms to redo
    X._planned.clear()
    while len(memo) >= 12:
        memo.pop(next(iter(memo)))
    memo[key] = core
    return core


def best_year(gains: list[float]) -> int:
    """The year to aim the franchise score at: the earliest whose gain is at least BEST_SHARE of
    the biggest (the biggest when none gains)."""
    top = max(gains)
    if top <= 0:
        return gains.index(top)
    return min(h for h, g in enumerate(gains) if g >= BEST_SHARE * top)


def _best_year(lg, O: dict) -> dict:
    """The franchise score goal, best year: a plan for each year, and the earliest that gets
    BEST_SHARE of the biggest gain any of them offers."""
    years = _years(lg)
    cores = [_core(lg, "franchise", h, O) for h in range(future.YEARS + 1)]
    gains = [c["gain"] for c in cores]
    top = max(gains)
    best = gains.index(top)
    pick = best_year(gains)
    out = _finish(lg, cores[pick], f"franchise-{pick}")
    if top <= 0:
        why = "No year's plan raises your franchise score: the trades partners would likely accept don't add value."
    elif pick == best:
        why = f"{years[pick]} is where trades add the most: +{gains[pick]:.0f}."
    else:
        k = best - pick
        why = (f"{years[pick]}: +{gains[pick]:.0f}, most of the +{top:.0f} that aiming for {years[best]} would add, "
               f"{k} year{'s' if k > 1 else ''} sooner and with less riding on long-range projections.")
    out.update(goal="franchise", resolved=f"franchise-{pick}", label="Franchise score", best_why=why,
               choices=[{"goal": f"franchise-{y}", "year": years[y], "y": y, "trades": len(c["steps"]),
                         "score": [c["score"][0]["score"], c["score"][1]["score"]], "rank": [c["score"][0]["rank"], c["score"][1]["rank"]],
                         "gain": round(gains[y], 1), "chosen": y == pick} for y, c in enumerate(cores)])
    return out


def _franchise_path(lg, P0, P1, rid_me) -> dict:
    """Your franchise score and rank each year (now and projected), before and after the plan."""
    n = future.YEARS + 1

    def vals(P):
        return {rid: [sum(future.asset_path(lg, a)[y] for a in t["players"] + t["picks"]) for y in range(n)] for rid, t in P.teams.items()}
    v0, v1 = vals(P0), vals(P1)
    avg = [sum(v[y] for v in v0.values()) / (len(v0) or 1) for y in range(n)]
    score = lambda v: [round(100 * v[rid_me][y] / (avg[y] or 1)) for y in range(n)]
    rank = lambda v: [1 + sum(1 for r, x in v.items() if r != rid_me and x[y] > v[rid_me][y]) for y in range(n)]
    return {"years": _years(lg), "score": [score(v0), score(v1)], "rank": [rank(v0), rank(v1)], "teams": len(v0)}


def _finish(lg, core: dict, goal: str) -> dict:
    """A plan as the page shows it: each trade's effects, backup offers and timing, the roster
    after it, every year's rank and odds, and the franchise score each year."""
    G, X, O, kind, h, steps = core["G"], core["X"], core["O"], core["kind"], core["h"], core["steps"]
    years, rid_me, value_goal = _years(lg), X.rid_me, kind == "franchise"
    P0 = X.planned(core["st0"])
    start_assets = P0.me["players"] + P0.me["picks"]
    start = {"rank": _rank(G, P0, rid_me), "strength": round(G.strength(start_assets), 1), "qbs": core["qbs0"], "odds": X.odds(P0)}
    picked = []
    for c, alts, parent, forced in steps:
        P = X.planned(parent)
        mine = P.me["players"] + P.me["picks"]
        starters = set() if value_goal else {c2[2] for _, c2 in G.lineup(mine, detail=True)[1]}
        before = {"rank": _rank(G, P, rid_me), "strength": G.strength(mine), "franchise": franchise(P.teams, rid_me), "odds": X.odds(P),
                  "score": X.fscore(P) if value_goal else None}
        view = _view(X, P, parent, c, years, starters, before)
        view["forced"] = forced
        view["alts"] = [_view(X, P, parent, a, years, starters, before) for a in alts]
        picked.append(view)
    P1 = X.planned(core["end"])
    end_assets = P1.me["players"] + P1.me["picks"]
    f0, f1 = core["f0"], franchise(P1.teams, rid_me)
    qbs1 = G.qb_count(end_assets) if value_goal else G.qbs(G.lineup(end_assets, detail=True)[1])
    end = {"rank": _rank(G, P1, rid_me), "strength": round(G.strength(end_assets), 1), "qbs": qbs1, "odds": X.odds(P1)}
    if value_goal:
        start["score"], end["score"] = core["score"][0]["score"], core["score"][1]["score"]
    roster = future.roster_view(lg, start_assets, end_assets, h)
    # The whole plan through the trade-plan analysis: every year's rank and odds, this season, warnings.
    refs = [{"b_rid": t["b_rid"], "a_gives": [{"kind": a["kind"], "id": a["id"]} for a in t["give"]],
             "b_gives": [{"kind": a["kind"], "id": a["id"]} for a in t["get"]]} for t in picked]
    R = plan._run(lg, refs) if refs else None
    timed = _timing(lg, X, steps, (kind, h), picked)
    notes = list(core["notes"])
    have = {_key(a) for a in end_assets}
    unsold = [k for k in sorted(X.sell) if k in have and k in X.assets]
    sell_left = [X.assets[k]["name"] for k in unsold]
    for k in unsold:
        notes.append(f"You asked to move {X.assets[k]['name']}: no deal for {'it' if k[0] == 'pick' else 'him'} that a partner "
                     "would likely accept fits this plan.")
    if value_goal:
        label = "Franchise score now" if h == 0 else f"Franchise score in {years[h]}"
        basis = "today's values" if h == 0 else f"projected {years[h]} values"
    else:
        label, basis = GOALS[goal][1], ("this season's production" if h == 0 else f"projected {years[h]} points")
    fpath = _franchise_path(lg, P0, P1, rid_me)
    X._planned.clear()
    return {"goal": goal, "kind": kind, "label": label, "year": years[h], "year_index": h, "trades": picked, "start": start, "end": end,
            "basis": basis, "refs": refs,
            "franchise": {"score": [f0["score"], f1["score"]], "rank": [f0["rank"], f1["rank"]], "value": [f0["value"], f1["value"]], "teams": len(P1.teams)},
            "franchise_path": fpath,
            "roster": roster, "notes": notes + _notes(lg, roster, years[h], core["need_qb"]),
            "timeline": R and R["timeline"], "now": R and R["now"], "total": R and R["total"],
            "problems": [x for x in (R["problems"] if R else []) if "accept only" not in x and "fewer than" not in x],
            "schedule": timed["schedule"], "trading_locked": timed["locked"],
            "settings": {k: v for k, v in O.items() if k not in ("prefix", "ban")}, "sell_left": sell_left}


def _timing(lg, X: _Ctx, steps: list, goal: tuple, picked: list[dict]) -> dict:
    """When to make each trade (timing.py), and each backup offer as if it took that trade's place."""
    rows = [{"give": c["give"], "get": c["get"], "rid": c["rid"],
             "mine": X.planned(parent).me["players"] + X.planned(parent).me["picks"]} for c, _, parent, _ in steps]
    ctx = timing.context(lg)
    T = timing.schedule(lg, rows, goal, ctx=ctx)
    for i, (view, w) in enumerate(zip(picked, T["trades"])):
        view["when"] = w
        for alt_view, a in zip(view["alts"], steps[i][1]):
            row = {**rows[i], "give": a["give"], "get": a["get"], "rid": a["rid"]}
            alt_view["when"] = timing.schedule(lg, rows[:i] + [row], goal, ctx=ctx)["trades"][-1]
    return T


def _view(X: _Ctx, P, parent: _State, c: dict, years, starters: set, before: dict) -> dict:
    """A trade as the plan shows it: both sides, odds, and what it does to your rank, playoff
    odds and franchise score from where the plan stands."""
    G, lg, rid_me = X.G, X.lg, X.rid_me
    P2 = X.planned(parent.child(c, rid_me))
    them = P.teams[c["rid"]]
    tend = lg.tendencies.get(them["owner_id"]) or {}
    f2 = franchise(P2.teams, rid_me)
    out = {"b_rid": c["rid"], "manager": them["manager"], "window": them["window"],
           "give": [_slim(a) for a in c["give"]], "get": [_slim(a) for a in c["get"]],
           "acceptance": round(c["acc"]), "market_pct": round(100 * (c["mkt_get"] - c["mkt_give"]) / (max(c["mkt_get"], c["mkt_give"]) or 1), 1),
           "strength": [round(before["strength"], 1), round(G.strength(P2.me["players"] + P2.me["picks"]), 1)],
           "rank": [before["rank"], _rank(G, P2, rid_me)], "odds": [before["odds"], X.odds(P2)],
           "franchise": [before["franchise"]["score"], f2["score"]], "franchise_rank": [before["franchise"]["rank"], f2["rank"]]}
    if G.kind == "franchise":
        s2 = X.fscore(P2)
        out["goal_score"] = [before["score"]["score"], s2["score"]]
        out["why"] = _why_value(lg, G, years, c) + suggest._why(lg.me, them, tend, c["give"], c["get"])[:2]
    else:
        out["why"] = _why(lg, G, years, c["give"], c["get"], starters) + suggest._why(lg.me, them, tend, c["give"], c["get"])[:2]
    return out


def _notes(lg, roster: dict, year: str, need_qb: int) -> list[str]:
    """What the plan leans on, or leaves short, at QB in the goal year."""
    q, out = roster["qb"], []
    when = "this season" if year == "Now" else f"in {year}"
    for p in roster["picks"]:
        if p.get("target") == "QB" and (p.get("pts") or 0) >= q["line"]:
            odds = f" Rookie QBs taken in round {p['round']} became fantasy starters within three years {p['hit']['hit']:.0f}% of the time." if p.get("hit") else ""
            out.append(f"This plan counts on drafting a QB with the {p['name']} who starts for you {when}.{odds}")
    if q["after"] < need_qb:
        sf = next((s["after"] for s in roster["slots"] if s["slot"] == "SUPER_FLEX"), None)
        fill = f" {sf['name']} would fill your superflex." if sf and sf["pos"] != "QB" else ""
        out.append(f"You'd have {q['after']} starting-caliber QB{'s' if q['after'] != 1 else ''} {when} (you need {need_qb}).{fill} "
                   "A QB is the first thing to add.")
    return out


def _why_value(lg, G, years, c: dict) -> list[str]:
    """Why each piece moves, for a franchise score goal: what it's worth now and in the goal year."""
    y, out = years[G.h], []
    if G.h == 0:
        give, get = sum(a["value"] for a in c["give"]), sum(a["value"] for a in c["get"])
        if get > give:
            out.append(f"You get {get:,.0f} in value for {give:,.0f}: they'd likely take it for what it does for their team.")
        return out
    for a in c["get"]:
        t = G.then(a)
        if a["kind"] == "pick":
            out.append(f"{a['name']} becomes a rookie in {a['season']}, worth about {t:,.0f} in {y}." if a["season"] <= lg.season + G.h
                       else f"{a['name']} keeps its value ({t:,.0f}) until its draft in {a['season']}.")
        else:
            out.append(f"{a['name']} (age {a.get('age') or '?'}) projects to be worth about {t:,.0f} in {y} (now {a['value']:,}).")
    for a in c["give"]:
        t = G.then(a)
        if _key(a) in G.sell:
            out.append(f"You asked to move {a['name']}.")
        elif a["kind"] == "player" and t < 0.85 * a["value"]:
            out.append(f"{a['name']} (age {a.get('age') or '?'}) projects to fall to {t:,.0f} by {y} (now {a['value']:,}): sell before that.")
        elif a["kind"] == "player":
            out.append(f"{a['name']} projects to about {t:,.0f} in {y} (now {a['value']:,}).")
    return out


def _why(lg, G, years, give, get, starters: set) -> list[str]:
    """Why each piece moves, in terms of the goal year."""
    y = years[G.h]
    out = []
    for a in get:
        if G.h == 0:
            out.append(f"{a['name']} produces now: about {G.pts(a):.0f} points a week this season.")
        elif a["kind"] == "pick":
            out.append(f"{a['name']} turns into a rookie in {a['season']} who can start for you by {y}.")
        else:
            out.append(f"{a['name']} (age {a.get('age') or '?'}) projects to about {G.pts(a):.0f} points a week in {y}.")
    for a in give:
        if _key(a) in G.sell:
            out.append(f"You asked to move {a['name']}.")
        elif G.h == 0:
            if a["kind"] == "pick":
                out.append(f"{a['name']} won't score for you this season.")
            elif (a.get("redraft") or 0) < 0.8 * a["value"]:
                out.append(f"{a['name']} is worth more in dynasty value ({a['value']:,}) than he produces now (about {G.pts(a):.0f} points a week).")
        elif a["kind"] == "player" and _key(a) not in starters:
            out.append(f"{a['name']} wouldn't start for you in {y} (about {G.pts(a):.0f} points a week).")
        elif a["kind"] == "player" and G.then(a) < 0.75 * a["value"]:
            out.append(f"{a['name']} (age {a.get('age') or '?'}) projects to fall to {G.then(a):,.0f} in value by {y}: sell before that.")
        elif a["kind"] == "pick" and a["season"] > lg.season + G.h:
            out.append(f"{a['name']} won't be on the field by {y}.")
    return out
