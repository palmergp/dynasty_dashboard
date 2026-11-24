"""Proposed trade plans: a few trades chosen to make you good in a target year.

Goals: win now, or compete in 1, 2 or 3 years. The target is your projected starting lineup
in that year, in expected points per week (the rebuild timeline's model: players age along
the age curves and their values become points; each pick becomes a rookie at whichever
position helps that lineup most), plus some weight on what your whole roster is worth today
(the franchise score's measure), so a plan doesn't empty the cupboard for a point a week. "Win
now" uses this season's production (redraft values) instead.

Franchise score: a plan gives up at most MAX_FRANCHISE_DROP points of it (everything you own
at today's values vs. the league average). Projections are guesses; value given away isn't.

Quarterbacks: a plan can't leave you fewer starting-caliber QBs in the target year than you
need (two in superflex), unless you already have fewer. A backup projects near 0 points and
doesn't count. A pick counts when the plan drafts a QB with it who projects as a starter by
then: selling a QB and replacing him in the draft is allowed, and flagged.

The plan is built one trade at a time. Each round, for every other team: your assets that add
least to the goal per unit of market value, their assets that add most, and every 1-3 for
1-2 package between them that they'd plausibly accept (their own team context and the
calculators they seem to use, as in Find trades). The trade with the best expected gain
(your gain toward the goal x the chance they accept) goes in, the league is re-projected as
if it happened, and the next round runs on that. It stops after MAX_TRADES or when nothing
helps enough. At most two trades per partner; assets a trade brings in aren't re-traded.

Each trade also shows its effect on your franchise score, and the result shows your
target-year lineup before and after, the rest of the roster, and a draft target for each pick.
"""
from __future__ import annotations

from itertools import combinations

from . import future, plan, suggest
from .plan import Planned, _ownership, _slim, franchise
from .tendencies import package_value
from .trade import acceptance, context_value, market_view, perceived_gain, roster_cost_fn

GOALS = {"now": (0, "Win now"), "1": (1, "Compete in one year"), "2": (2, "Compete in two years"), "3": (3, "Compete in three years")}
FRANCHISE_W = 0.3    # weight on today's roster value, at the lineup's own points-per-value rate
MAX_TRADES = 4
MAX_FRANCHISE_DROP = 5  # franchise-score points a whole plan may give up (5 = 5% of the league-average team's value)
PER_PARTNER = 2
GIVE_POOL, GET_POOL = 8, 8
MIN_ACCEPT = 50
MIN_GAIN = 0.002     # stop when the best trade adds less than 0.2% to the objective
MARKET_BAND = (0.7, 1.6)  # what you get vs. give at market value: overpay by 30% at most


class _Goal:
    """The objective for one team: expected lineup points per week in year h, plus `lam` x
    today's roster value (FRANCHISE_W, turned into points at the lineup's points per value)."""

    def __init__(self, lg, h: int):
        self.lg, self.h = lg, h
        self._c, self._w = {}, {}
        self.line = future.qb_line(lg, h)
        self.lam = 0.0

    def cands(self, a) -> list:
        """The asset's lineup choices in the goal year (none if it can't play by then)."""
        k = (a["kind"], a["id"])
        if k not in self._c:
            self._c[k] = future.candidates(self.lg, [a], self.h)
        return self._c[k]

    def pts(self, a) -> float:
        """Its best projection in the goal year, in points per week."""
        return max((c[0] for c in self.cands(a)), default=0.0)

    def worth(self, a) -> float:
        """Roster value: today's dynasty value, the franchise score's measure."""
        return float(a["value"])

    def then(self, a) -> float:
        """Dynasty value in the goal year."""
        k = (a["kind"], a["id"])
        if k not in self._w:
            self._w[k] = float(a["value"]) if self.h == 0 else future.asset_path(self.lg, a)[self.h]
        return self._w[k]

    def lineup(self, assets, detail: bool = False):
        return future.fill(self.lg, [c for a in assets for c in self.cands(a)], detail)

    def qbs(self, picked) -> int:
        return sum(1 for _, c in picked if c[1] == "QB" and c[0] >= self.line)

    def set_scale(self, assets) -> None:
        """Points per unit of roster value, from this lineup: what FRANCHISE_W of value is worth."""
        total, picked = self.lineup(assets, detail=True)
        v = sum(self.worth(c[3]) for _, c in picked)
        self.lam = FRANCHISE_W * (total / v if v > 0 else 1 / 300)

    def score(self, assets) -> float:
        return self.lineup(assets) + self.lam * sum(self.worth(a) for a in assets)

    def strength(self, assets) -> float:
        return self.lineup(assets)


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


def propose(lg, goal: str) -> dict:
    h, label = GOALS[goal]
    G = _Goal(lg, h)
    years = ["Now"] + [str(lg.season + y) for y in range(1, future.YEARS + 1)]
    rid_me = lg.me["roster_id"]
    own, assets = _ownership(lg)
    p = lg.cfg["consolidation_exponent"]
    mv = lg.cfg["suggestion_min_value"]
    need_qb = 2 if lg.superflex else 1
    moved, picked, per_partner = set(), [], {}

    P = Planned(lg, own, assets)
    start_assets = P.me["players"] + P.me["picks"]
    G.set_scale(start_assets)
    _, sel0 = G.lineup(start_assets, detail=True)
    qb_floor = min(need_qb, G.qbs(sel0))  # never fewer starting QBs in the goal year than this
    f0 = franchise(P.teams, rid_me)
    fv_floor = f0["value"] - MAX_FRANCHISE_DROP / 100 * f0["avg"]  # the least the plan may leave you with
    start = {"rank": _rank(G, P, rid_me), "strength": round(G.strength(start_assets), 1), "qbs": G.qbs(sel0)}
    for _ in range(MAX_TRADES):
        me = P.me
        mine = me["players"] + me["picks"]
        w_mine = sum(G.worth(a) for a in mine)
        base = G.lineup(mine) + G.lam * w_mine
        # My side: what costs the goal least per unit of market value.
        sellable = [a for a in mine if (a["kind"], a["id"]) not in moved and a["value"] >= mv]
        cost = {a["id"]: base - G.score([x for x in mine if x is not a]) for a in sellable}
        # Cheapest to the goal per unit of value, plus the most valuable (to package for a star).
        give_pool = _mix(sorted(sellable, key=lambda a: cost[a["id"]] / (a["value"] or 1)), sorted(sellable, key=lambda a: -a["value"]), GIVE_POOL)
        my_cut = roster_cost_fn(P, me)
        best = None
        for rid, them in P.teams.items():
            if rid == rid_me or per_partner.get(rid, 0) >= PER_PARTNER:
                continue
            tend = lg.tendencies.get(them["owner_id"]) or {}
            theirs = [a for a in them["players"] + them["picks"] if (a["kind"], a["id"]) not in moved and a["value"] >= mv]
            add = {a["id"]: G.score(mine + [a]) - base for a in theirs}
            helps = [a for a in theirs if add[a["id"]] > 0]
            get_pool = _mix(sorted(helps, key=lambda a: -add[a["id"]] / (a["value"] or 1)), sorted(helps, key=lambda a: -add[a["id"]]), GET_POOL)
            their_cut = roster_cost_fn(P, them)
            for ng in (1, 2, 3):
                for give in combinations(give_pool, ng):
                    give_ids = {a["id"] for a in give}
                    mkt_give = package_value([a["value"] for a in give], p)
                    w_give = sum(G.worth(a) for a in give)
                    for nr in ((1,) if ng == 3 else (1, 2)):
                        for get in combinations(get_pool, nr):
                            mkt_get = package_value([a["value"] for a in get], p)
                            if not MARKET_BAND[0] <= mkt_get / (mkt_give or 1) <= MARKET_BAND[1]:
                                continue
                            w_after = w_mine - w_give + sum(G.worth(a) for a in get)
                            if w_after < fv_floor:
                                continue
                            after = [a for a in mine if a["id"] not in give_ids] + list(get)
                            pts, sel = G.lineup(after, detail=True)
                            if G.qbs(sel) < qb_floor:
                                continue
                            n_in = sum(a["kind"] == "player" for a in get)
                            gain = pts + G.lam * w_after - base - G.lam * my_cut(n_in, give_ids)
                            if gain <= MIN_GAIN * base:
                                continue
                            # Their side, as they'd see it.
                            g_them = package_value([context_value(a, them, tend) for a in give], p)
                            r_them = package_value([context_value(a, them, tend) for a in get], p)
                            v_give = package_value([market_view(a, tend) for a in give], p)
                            v_get = package_value([market_view(a, tend) for a in get], p)
                            cut_t = their_cut(sum(a["kind"] == "player" for a in give), {a["id"] for a in get})
                            acc, _ = acceptance(perceived_gain(g_them, r_them, v_give, v_get, cut_t), tend, len(give), len(get))
                            if acc < MIN_ACCEPT:
                                continue
                            score = gain * acc / 100
                            if best is None or score > best[0]:
                                best = (score, gain, acc, rid, list(give), list(get), mkt_give, mkt_get)
        if best is None:
            break
        score, gain, acc, rid, give, get, mkt_give, mkt_get = best
        them = P.teams[rid]
        tend = lg.tendencies.get(them["owner_id"]) or {}
        rank_before, str_before, f_before = _rank(G, P, rid_me), G.strength(mine), franchise(P.teams, rid_me)
        starters = {c[2] for _, c in G.lineup(mine, detail=True)[1]}
        for a in give:
            own[(a["kind"], a["id"])] = rid
        for a in get:
            own[(a["kind"], a["id"])] = rid_me
        moved |= {(a["kind"], a["id"]) for a in give + get}
        per_partner[rid] = per_partner.get(rid, 0) + 1
        P = Planned(lg, own, assets)
        f_after = franchise(P.teams, rid_me)
        picked.append({
            "b_rid": rid, "manager": them["manager"], "window": them["window"],
            "give": [_slim(a) for a in give], "get": [_slim(a) for a in get],
            "acceptance": round(acc), "market_pct": round(100 * (mkt_get - mkt_give) / (max(mkt_get, mkt_give) or 1), 1),
            "strength": [round(str_before, 1), round(G.strength(P.me["players"] + P.me["picks"]), 1)],
            "rank": [rank_before, _rank(G, P, rid_me)],
            "franchise": [f_before["score"], f_after["score"]], "franchise_rank": [f_before["rank"], f_after["rank"]],
            "why": _why(lg, G, years, give, get, starters) + suggest._why(lg.me, them, tend, give, get)[:2],
        })
    end_assets = P.me["players"] + P.me["picks"]
    f1 = franchise(P.teams, rid_me)
    end = {"rank": _rank(G, P, rid_me), "strength": round(G.strength(end_assets), 1), "qbs": G.qbs(G.lineup(end_assets, detail=True)[1])}
    roster = future.roster_view(lg, start_assets, end_assets, h)
    # The whole plan through the trade-plan analysis: every year's rank, this season's odds, warnings.
    refs = [{"b_rid": t["b_rid"], "a_gives": [{"kind": a["kind"], "id": a["id"]} for a in t["give"]],
             "b_gives": [{"kind": a["kind"], "id": a["id"]} for a in t["get"]]} for t in picked]
    R = plan._run(lg, refs) if refs else None
    return {"goal": goal, "label": label, "year": years[h], "year_index": h, "trades": picked, "start": start, "end": end,
            "basis": "this season's production" if h == 0 else f"projected {years[h]} points", "refs": refs,
            "franchise": {"score": [f0["score"], f1["score"]], "rank": [f0["rank"], f1["rank"]], "value": [f0["value"], f1["value"]], "teams": len(P.teams)},
            "roster": roster, "notes": _notes(lg, roster, years[h], need_qb),
            "timeline": R and R["timeline"], "now": R and R["now"], "total": R and R["total"],
            "problems": [x for x in (R["problems"] if R else []) if "accept only" not in x and "fewer than" not in x]}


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
        if G.h == 0:
            if a["kind"] == "pick":
                out.append(f"{a['name']} won't score for you this season.")
            elif (a.get("redraft") or 0) < 0.8 * a["value"]:
                out.append(f"{a['name']} is worth more in dynasty value ({a['value']:,}) than he produces now (about {G.pts(a):.0f} points a week).")
        elif a["kind"] == "player" and (a["kind"], a["id"]) not in starters:
            out.append(f"{a['name']} wouldn't start for you in {y} (about {G.pts(a):.0f} points a week).")
        elif a["kind"] == "player" and G.then(a) < 0.75 * a["value"]:
            out.append(f"{a['name']} (age {a.get('age') or '?'}) projects to fall to {G.then(a):,.0f} in value by {y}: sell before that.")
        elif a["kind"] == "pick" and a["season"] > lg.season + G.h:
            out.append(f"{a['name']} won't be on the field by {y}.")
    return out
