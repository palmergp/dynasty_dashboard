"""Offline tests for the valuation and modeling helpers."""
from app import sleeper
from app.tendencies import package_value
from app.trade import acceptance, context_value, perceived_gain
from app.values import _consensus_mappers, _parse_pick, name_key


def test_package_value_stud_premium():
    assert package_value([5000], 1.35) == 5000
    two = package_value([3000, 3000], 1.35)
    assert 3000 < two < 6000  # two good players < their raw sum
    assert package_value([3000, 3000], 1.0) == 6000
    assert package_value([], 1.35) == 0


def test_parse_pick_formats():
    assert _parse_pick("2027 1st (Early)") == (2027, 1, "early")
    assert _parse_pick("2027 Early 1st") == (2027, 1, "early")
    assert _parse_pick("2028 2nd") == (2028, 2, None)
    assert _parse_pick("2029 Late 3rd") == (2029, 3, "late")
    assert _parse_pick("2026 Pick 1.01") is None


def test_name_key_normalizes_suffixes_and_punctuation():
    assert name_key("Marvin Harrison Jr.") == name_key("Marvin Harrison")
    assert name_key("Ja'Marr Chase") == "jamarr chase"
    assert name_key("Amon-Ra St. Brown") == "amon ra st brown"


def test_consensus_mapping_preserves_order_and_aligns_shapes():
    steep = {"players": [{"value": v} for v in (10000, 5000, 2500, 1250, 600)], "picks": []}
    flat = {"players": [{"value": v} for v in (9000, 8000, 7000, 6000, 5000)], "picks": []}
    m = _consensus_mappers({"a": steep, "b": flat})
    # Same rank -> same consensus value, regardless of each source's curve shape.
    assert abs(m["a"](2500) - m["b"](7000)) < 1e-6
    # Monotone within a source, including interpolated values.
    xs = [10000, 7000, 5000, 3000, 2500, 1000, 600]
    ys = [m["a"](x) for x in xs]
    assert ys == sorted(ys, reverse=True)


def _team(w, needs=None):
    return {"w": w, "need_now": needs or {}, "need_future": needs or {}}


def test_context_value_contender_vs_rebuilder():
    vet = {"kind": "player", "pos": "RB", "age": 28.5, "value": 4000, "redraft": 7000}
    prospect = {"kind": "player", "pos": "WR", "age": 21.5, "value": 4000, "redraft": 800}
    pick = {"kind": "pick", "pos": "PICK", "value": 3000}
    contender, rebuilder = _team(0.85), _team(0.15)
    assert context_value(vet, contender) > context_value(vet, rebuilder)
    assert context_value(prospect, rebuilder) > context_value(prospect, contender)
    assert context_value(pick, rebuilder) > context_value(pick, contender)


def test_tendencies_tilt_context_value():
    young = {"kind": "player", "pos": "WR", "age": 22, "value": 4000, "redraft": 2000}
    base = {"pos_affinity": {"WR": 0.0}, "youth_affinity": 0.0, "pick_affinity": 0.0, "confidence": 1.0}
    likes_youth = {**base, "youth_affinity": 1.0}
    t = _team(0.5)
    assert context_value(young, t, likes_youth) > context_value(young, t, base)


def test_acceptance_monotone_and_shark_threshold():
    neutral = {"confidence": 1.0, "value_edge": 0.0, "consolidation": 0.0}
    shark = {**neutral, "value_edge": 0.2}
    lo, _ = acceptance(-0.1, neutral, 1, 1)
    hi, _ = acceptance(0.1, neutral, 1, 1)
    assert lo < 50 < hi
    assert acceptance(0.03, shark, 1, 1)[0] < acceptance(0.03, neutral, 1, 1)[0]


def test_perceived_gain_blends_context_and_market():
    assert perceived_gain(110, 100, 100, 100) == 0.5 * (10 / 110)
    assert perceived_gain(100, 100, 100, 100, cut_val=10) < 0


def test_draft_day_value_lookup():
    from app.drafts import _value_at
    dates = ["2025-06-06", "2025-06-13", "2025-06-20"]
    assert _value_at([100, 200, 300], dates, "2025-06-15") == 200  # last snapshot on/before
    assert _value_at([None, None, 300], dates, "2025-06-08") == 300  # rookie: first one after
    assert _value_at([None, None, None], dates, "2025-06-08") == 0.0


def test_kickoff_is_thursday_after_labor_day():
    from app.waivers import _kickoff
    assert _kickoff(2025) == "2025-09-04"
    assert _kickoff(2026) == "2026-09-10"


def test_infer_draft_slots_handles_traded_picks():
    # 3 teams, 2 rounds, linear. Team 1's round-1 pick was traded to team 3.
    picks = [
        {"round": 1, "draft_slot": 1, "roster_id": 2}, {"round": 1, "draft_slot": 2, "roster_id": 3},
        {"round": 1, "draft_slot": 3, "roster_id": 3},
        {"round": 2, "draft_slot": 1, "roster_id": 2}, {"round": 2, "draft_slot": 2, "roster_id": 1},
        {"round": 2, "draft_slot": 3, "roster_id": 3},
    ]
    tps = [{"season": "2026", "round": 1, "roster_id": 1, "owner_id": 3, "previous_owner_id": 1}]
    assert sleeper._infer_slots(2026, picks, tps) == {1: 2, 2: 1, 3: 3}


# ---------------------------------------------------------------- opportunity model
from app import opportunity as op


def test_contract_end_rules():
    # OverTheCap extension years start after the current deal; other deals start when signed.
    likely = {"history": [{"type": "Drafted", "signed": 2022, "yrs": 4}, {"type": "UFA", "signed": 2026, "yrs": 3}]}
    assert op.contract_end(likely, 2025)[0] == 2025
    assert op.contract_end(likely, 2026)[0] == 2028
    andrews = {"history": [{"type": "Drafted", "signed": 2018, "yrs": 4}, {"type": "Extension", "signed": 2021, "yrs": 4},
                           {"type": "Extension", "signed": 2025, "yrs": 3}]}
    assert op.contract_end(andrews, 2024)[0] == 2025
    assert op.contract_end(andrews, 2026)[0] == 2028


def test_leave_risk():
    expiring = {"history": [{"type": "UFA", "signed": 2024, "yrs": 3}], "seasons": {}}
    assert op.leave_risk(expiring, 2026, "WR", 31, 0.9)[0] == 0.70      # old + expiring
    assert op.leave_risk(expiring, 2026, "WR", 25, 0.9)[0] == 0.25      # good young starter: extended/tagged
    assert op.leave_risk(expiring, 2026, "WR", 25, 0.3)[0] == 0.55
    cuttable = {"history": [{"type": "UFA", "signed": 2025, "yrs": 3}],
                "seasons": {"2027": {"cap": 10.0, "base": 8.0, "pro": 2.0, "gtd": 0.0}}}
    p, why, _ = op.leave_risk(cuttable, 2026, "RB", 27.5, 0.9)
    assert p == 0.45 and "save $8.0M" in why


def test_breakout_score_discounts():
    sig = {"efficient": 1.0, "fa_move": 1.0, "youth": 1.0}
    base = op.score(sig, 0.0, 500, 23, "TE")
    assert op.score(sig, 1.0, 500, 23, "TE") < base          # already a full-time starter
    assert op.score(sig, 0.0, 8000, 23, "TE") < base         # already priced as a star
    assert op.score(sig, 0.0, 500, 30, "TE") < base          # past the age cliff
    assert op.score({}, 0.0, 500, 23, "TE") == 0


def test_usage_shares():
    weekly = {w: {"a": {"team": "X", "pos": "TE", "off_snp": 30, "tm_off_snp": 60, "rec_tgt": 2, "pts_ppr": 5},
                  "b": {"team": "X", "pos": "TE", "off_snp": 50, "tm_off_snp": 60, "rec_tgt": 6, "pts_ppr": 10}} for w in range(1, 6)}
    weekly[5]["a"]["rec_tgt"] = 6  # role grows in the last game
    u = op.usage(weekly)
    assert u["a"]["games"] == 5 and abs(u["a"]["snap"] - 0.5) < 1e-9
    assert u["a"]["share_l3"] > u["a"]["share_prev"]


def test_opening_now_respects_own_injury():
    assert op._opening_now(None, "IR") == 1.0      # healthy, starter out long-term
    assert op._opening_now(None, "Out") == 0.5     # healthy, starter out short-term
    assert op._opening_now("IR", "Out") == 0.0     # he's out longer than the starter (Thornton/Rice)
    assert op._opening_now("IR", "IR") == 0.0
    assert op._opening_now("Out", "IR") == 0.5     # both out, but the starter longer
    assert op._opening_now(None, None) == 0.0


def test_linked_league_chain(monkeypatch):
    """A restarted league: old seasons map to current franchises by owner (orphans keep
    their last owner), old activity after the restart is dropped, and the restart's
    startup-sized migration draft is out of scope."""
    from app import sleeper
    leagues = {
        "new": {"league_id": "new", "season": "2025", "status": "in_season", "previous_league_id": None, "settings": {"draft_rounds": 3}},
        "old25": {"league_id": "old25", "season": "2025", "status": "complete", "previous_league_id": "old24"},
        "old24": {"league_id": "old24", "season": "2024", "status": "complete", "previous_league_id": None},
    }
    rosters = {
        "new": [{"roster_id": 1, "owner_id": "carl"}, {"roster_id": 2, "owner_id": "ann"}, {"roster_id": 3, "owner_id": "bob"}],
        "old24": [{"roster_id": 1, "owner_id": "ann"}, {"roster_id": 2, "owner_id": "bob"}, {"roster_id": 3, "owner_id": "gone"}],
        "old25": [{"roster_id": 1, "owner_id": "ann"}, {"roster_id": 2, "owner_id": None}, {"roster_id": 3, "owner_id": "gone"}],
    }
    monkeypatch.setattr(sleeper, "league", lambda lid, force=False: leagues.get(lid))
    monkeypatch.setattr(sleeper, "rosters", lambda lid, ttl=None, force=False: rosters[lid])
    monkeypatch.setattr(sleeper, "cached_drafts", lambda lid, force=False: [{"start_time": 5000}] if lid == "new" else [])
    monkeypatch.setitem(sleeper.LINKS, "new", ["old25"])
    chain = sleeper.league_chain("new")
    assert [l["league_id"] for l in chain] == ["new", "old25", "old24"]
    old25 = chain[1]
    assert old25["_franchise"] == {1: 2, 2: 3, 3: 1003}   # orphan roster 2 keeps bob; "gone" left
    assert sleeper._remap_tx(old25, {"roster_ids": [1, 2], "adds": {"p": 2}})["adds"] == {"p": 3}
    assert not sleeper.draft_in_scope(chain[0], {"settings": {"rounds": 20}, "start_time": 5000})  # migration
    assert sleeper.draft_in_scope(chain[0], {"settings": {"rounds": 3}, "start_time": 6000})
    assert not sleeper.draft_in_scope(old25, {"settings": {"rounds": 3}, "start_time": 7000})     # after restart
    assert sleeper.draft_in_scope(old25, {"settings": {"rounds": 3}, "start_time": 4000})


def test_trade_review_even_threshold():
    from app import retro
    assert not retro._decided(200, 1000)     # under 250
    assert not retro._decided(400, 6000)     # under 8% of the bigger side
    assert retro._decided(600, 6000)
    assert retro._gap(-500, 5000) == {"gap": -500, "pct": -10.0}


def test_user_data_is_per_league(tmp_path, monkeypatch):
    from app import store
    monkeypatch.setattr(store, "DATA_DIR", tmp_path)
    monkeypatch.setattr(store, "LEGACY_PATH", tmp_path / "user.json")
    (tmp_path / "user.json").write_text('{"player_notes": {"1": "old shared note"}}', encoding="utf-8")
    store.migrate_legacy("A")                      # the old shared file moves to the first league used
    assert store.load("A")["player_notes"] == {"1": "old shared note"}
    assert not (tmp_path / "user.json").exists()
    store.set_entry("B", "player_notes", "2", "only in B")
    assert "2" not in store.load("A")["player_notes"]
    assert store.load("B")["player_notes"] == {"2": "only in B"}


def test_config_remembers_league_profiles(tmp_path, monkeypatch):
    from app import config
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "CONFIG_PATH", tmp_path / "config.json")
    config.save({"league_id": "A", "username": "me", "my_strategy": "rebuild"})
    config.save({"league_id": "B", "username": "friend", "my_strategy": "auto"})
    profiles = config.load()["profiles"]
    assert profiles["A"]["username"] == "me" and profiles["A"]["my_strategy"] == "rebuild"
    assert profiles["B"]["username"] == "friend"


def test_acceptance_calibration():
    """Calibrated on real trades: a fair deal is about a coin flip, and a deal like the
    median losing side of a real accepted trade (-26%) is unlikely but not impossible."""
    fair = acceptance(0.0, {}, 1, 1)[0]
    assert 40 <= fair <= 55
    assert 12 <= acceptance(-0.26, {}, 1, 1)[0] <= 30
    assert acceptance(0.15, {}, 1, 1)[0] >= 60


def test_age_note_matches_sell_verdict():
    from app import aging
    curve = {"RB": {a: {"ratio": r, "n": 50} for a, r in {22: 1.07, 23: 1.09, 24: 1.07, 25: 0.99, 26: 0.92, 27: 0.91, 28: 0.9, 29: 0.9, 30: 0.9}.items()}}
    drift = {"RB": {0: [0.8, 0.55, 0.36]}}
    o = aging.outlook(curve, "RB", 25.4, 1100, drift=drift)
    assert o["verdict"] == "hold" and o["y2_pct"] <= -8
    assert "hold for now" in aging.note(o, "RB", 25.4)  # never "sell window is now" next to a Hold
    assert o["path"][0]["typical"] < o["path"][0]["value"]  # expected value includes the league-wide drop
    young = aging.outlook(curve, "RB", 22.5, 1100, drift=drift)
    assert young["verdict"] == "rising" and aging.note(young, "RB", 22.5) is None
    old = aging.outlook(curve, "RB", 28.5, 1100, drift=drift)
    assert old["verdict"] in ("sell", "soon") and old["verdict"] != "hold"
    assert ("sell now" if old["verdict"] == "sell" else "sell within a year") in aging.note(old, "RB", 28.5)
    assert "typical" not in aging.outlook(curve, "RB", 25.4, 1100)["path"][0]  # no drift given


def test_pick_history_drops_off_scale_snapshots():
    from app.pickhistory import _glitches
    row = [140, 139, 142, 141, 140, 72, 73, 74, 138, 140, 141, 139, None, 142]
    assert _glitches(row) == [5, 6, 7]  # the February-style jump to half the usual rank
    assert _glitches([50, 51, 49, 48, 47, 46, 45]) == []  # a steady climb is real


def test_league_price_kinds():
    from app.market import _kinds
    assert _kinds({"kind": "pick", "round": 1}) == ["R1"]
    assert _kinds({"kind": "pick", "round": 4}) == ["R3"]
    assert _kinds({"kind": "player", "pos": "RB", "age": 23.0}) == ["RB", "young"]
    assert _kinds({"kind": "player", "pos": "WR", "age": 29.0}) == ["WR", "vet"]


def _points_league(**kw):
    """A small fake league with a points model already fit: value -> points per week is
    value / 400 at every position (age 26, no rookie discount unless set), QB line 9."""
    from types import SimpleNamespace
    from app import production
    flat = [max(0.0, __import__("math").exp(g) - 100) / 400 for g in production.GRID]
    M = {"season": 2026, "weeks": 10, "curve": {p: flat for p in production.POS}, "rcurve": {p: flat for p in production.POS},
         "beta": {p: 0.0 for p in production.POS}, "rookie": {p: kw.pop("rookie", 1.0) for p in production.POS}, "n": {},
         "qb_line": 9.0, "qb_line_now": 9.0}
    kw.setdefault("_prospect_memo", {"by": {}})  # no KTC download in tests
    return SimpleNamespace(season=2026, slots=["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX"], superflex=True,
                           aging={"curve": {}, "drift": {}}, rookies=None, _points_model=M, **kw)


def _pl(pid, pos, value, age=26.0, ye=4, redraft=None):
    return {"kind": "player", "id": pid, "name": f"P{pid}", "pos": pos, "value": value, "age": age, "years_exp": ye,
            "redraft": value if redraft is None else redraft, "age_outlook": None}


def test_points_lineup_fills_each_slot_once_and_a_pick_plays_one_position():
    from app import future
    lg = _points_league()
    qb, rb, wr, te = _pl("1", "QB", 8000), _pl("2", "RB", 4000), _pl("3", "WR", 3600), _pl("4", "TE", 2000)
    wr2, wr3 = _pl("5", "WR", 2400), _pl("6", "WR", 1200)
    pick = {"kind": "pick", "id": "2027-1-1", "name": "2027 1st", "pos": "PICK", "season": 2027, "round": 1, "value": 4000}
    # Now: the pick isn't drafted yet. No 2nd QB, so the flex takes WR2 and the superflex WR3.
    total, sel = future.fill(lg, future.candidates(lg, [qb, rb, wr, te, wr2, wr3, pick], 0), detail=True)
    assert abs(total - sum(future.points_path(lg, a)[0] for a in (qb, rb, wr, te, wr2, wr3))) < 1e-9
    assert abs(total - (8000 + 4000 + 3600 + 2000 + 2400 + 1200) / 400) < 0.1
    slot = {s: c[3]["id"] for s, c in sel}
    assert slot["FLEX"] == "5" and slot["SUPER_FLEX"] == "6"
    # 2027: the pick is a rookie who can play any one position; it takes the superflex as a QB, once.
    _, sel = future.fill(lg, future.candidates(lg, [qb, rb, wr, te, wr2, wr3, pick], 1), detail=True)
    assert {s: c[1] for s, c in sel if c[3] is pick} == {"SUPER_FLEX": "QB"}
    used = [(s, c[1]) for s, c in sel if c[3] is pick]
    assert len(used) == 1
    assert future.points_path(lg, pick)[0] is None and set(future.points_path(lg, pick)[1]) == {"QB", "RB", "WR", "TE"}


def test_starting_qbs_count_only_real_starters():
    from app import future
    lg = _points_league()
    starter, backup = _pl("1", "QB", 6000), _pl("2", "QB", 500)  # 15 and 1.25 points a week vs. a line of 9
    _, sel = future.fill(lg, future.candidates(lg, [starter, backup], 1), detail=True)
    assert future.starting_qbs(lg, sel, 1) == 1  # the backup plays (nobody better) but isn't a starter


def test_late_career_values_cant_rise_and_fade():
    from app import future
    # The age curve says an old QB gains value (survivorship): capped, and he may be done.
    path = [{"years": y, "value": 2000 * 1.2 ** y, "typical": 2000 * 1.2 ** y * 0.9 ** y} for y in (1, 2, 3)]
    old = {"kind": "player", "pos": "QB", "age": 38.8, "value": 2000, "age_outlook": {"path": path}}
    p = future._player_path(old)
    assert p[0] == 2000 and p[1] < 2000 and p[3] < p[2] < p[1]
    young = {**old, "age": 25.0}  # mid-career: the age curve as is
    assert abs(future._player_path(young)[1] - 2000 * 1.2 * 0.9) < 1e-6
    assert future._stay("RB", 25) == 1.0 and future._stay("RB", 31) < 1.0 and future._stay("QB", 60) == 0.4


def test_points_model_fit_recovers_age_and_rookie_effects(monkeypatch):
    import math
    import random
    from types import SimpleNamespace
    from app import production
    rng = random.Random(3)
    db, value, redraft, ppw = {}, {}, {}, {}
    for pos in production.POS:
        for i in range(120):
            pid = f"{pos}{i}"
            v = rng.uniform(50, 9000)
            age = rng.uniform(21, 33)
            rookie = i % 6 == 0
            db[pid] = {"position": pos, "age": age, "years_exp": 0 if rookie else 3}
            value[pid], redraft[pid] = v, v
            true = 18 * (1 - math.exp(-v / 2500)) * math.exp(0.07 * (age - 26)) * (0.5 if rookie else 1.0)
            ppw[pid] = max(0.0, true * rng.uniform(0.8, 1.2))
    lg = SimpleNamespace(season=2026, players_db=db, values=SimpleNamespace(player_value=value, redraft=redraft))
    gp = {pid: 8 for pid in ppw}  # everyone played 8 of 10 weeks
    monkeypatch.setattr(production, "_results", lambda lg: (2026, ppw, 10, gp))
    M = production.fit(lg)
    assert M["avail"] == {"QB": 0.8, "RB": 0.8, "WR": 0.8, "TE": 0.8}
    assert all(M["repl"][p][1] >= 0 for p in production.POS)
    for pos in production.POS:
        c = M["curve"][pos]
        assert all(b >= a - 1e-9 for a, b in zip(c, c[1:]))  # never lower for a higher value
        assert abs(M["beta"][pos] - 0.07) <= 0.025
        assert 0.35 <= M["rookie"][pos] <= 0.7
    # A backup QB projects near 0; a starter well above the starting line.
    assert production.points(M, "QB", 300, 26, 3) < 3 < M["qb_line"] < production.points(M, "QB", 9000, 33, 8)
    # Older (to 34) scores more for the same value; a rookie less.
    assert production.points(M, "WR", 3000, 31, 8) > production.points(M, "WR", 3000, 26, 4) > production.points(M, "WR", 3000, 26, 0)


def _depth_league(**kw):
    """A points league whose starters miss weeks (QB 10%, others 20%), with a waiver wire."""
    lg = _points_league(**kw)
    lg._points_model.update(avail={"QB": 0.9, "RB": 0.8, "WR": 0.8, "TE": 0.8},
                            repl={"QB": [1.0, 1.0], "RB": [3.0, 3.0], "WR": [4.0, 4.0], "TE": [2.0, 2.0]})
    return lg


def test_bench_depth_covers_missed_weeks():
    from app import future
    lg = _depth_league()
    qb, qb2 = _pl("1", "QB", 8000), _pl("2", "QB", 6000)                    # 20 and 15 points a week
    rb, wr, te, wr2 = _pl("3", "RB", 4000), _pl("4", "WR", 3600), _pl("5", "TE", 2000), _pl("6", "WR", 2400)
    qb3, qb4 = _pl("7", "QB", 4000), _pl("8", "QB", 3000)                  # bench
    pts = lambda xs: future.lineup_points(lg, xs, 1)
    base = [qb, qb2, rb, wr, te, wr2]
    starters = sum(future.points_path(lg, a)[1] for a in base)
    # No bench: each missed week is a waiver pickup (QB 1.0; superflex/flex take the best fit, a WR at 4.0).
    wire = 0.1 * 1.0 + 0.1 * 4.0 + 0.2 * 3.0 + 0.2 * 4.0 + 0.2 * 2.0 + 0.2 * 4.0
    assert abs(pts(base) - (starters + wire)) < 1e-6
    # A third QB backs up both QB slots (and beats the wire everywhere he fits); a fourth adds nothing.
    with3, p3 = pts(base + [qb3]), future.points_path(lg, qb3)[1]
    assert abs(with3 - pts(base) - (0.1 * (p3 - 1.0) + 0.1 * (p3 - 4.0))) < 1e-6
    assert abs(pts(base + [qb3, qb4]) - with3) < 1e-9
    # A slot nobody on the roster can play gets the waiver wire's best fit.
    no_te = [qb, qb2, rb, wr, wr2]
    total, picked = future.fill(lg, future.candidates(lg, no_te, 1), detail=True, y=1)
    assert "TE" not in {s for s, _ in picked} and total > sum(c[0] for _, c in picked) + 2.0 - 1e-9
    bonus, cover = future.depth_view(lg, future.candidates(lg, base + [qb3], 1), 1)
    assert cover[("player", "1")][0][3] is qb3 and abs(cover[("player", "1")][2] - 0.1) < 1e-9
    assert cover[("player", "5")][0] is None  # nobody on the bench plays TE: the wire covers him
    # A player worse than the wire never plays: his slot is a waiver pickup, in the lineup and in the roster view.
    scrub_te = _pl("9", "TE", 300)
    assert abs(pts(no_te + [scrub_te]) - pts(no_te)) < 1e-9
    V = future.roster_view(_depth_league(teams={1: {}}), no_te + [scrub_te], no_te + [scrub_te], 1)
    te_slot = next(s for s in V["slots"] if s["slot"] == "TE")
    assert te_slot["after"] == {"kind": "wire", "id": "TE", "name": "Waiver pickup", "pts": 2.0}
    assert next(s for s in V["slots"] if s["slot"] == "QB")["after"]["backup"]["name"] is None  # QB's backup: the wire


def test_playoff_odds_follow_strength_and_repeat_exactly():
    from app import future
    team = lambda *vals: [_pl(f"{v}-{i}", pos, v) for i, (pos, v) in enumerate(vals)]
    strong = team(("QB", 9000), ("QB", 8000), ("RB", 7000), ("WR", 7000), ("TE", 5000), ("WR", 6000))
    mid1 = team(("QB", 6000), ("QB", 5000), ("RB", 4000), ("WR", 4000), ("TE", 3000), ("WR", 3500))
    mid2 = team(("QB", 6100), ("QB", 4900), ("RB", 4100), ("WR", 3900), ("TE", 3100), ("WR", 3400))
    weak = team(("QB", 2000), ("QB", 1000), ("RB", 1500), ("WR", 1500), ("TE", 800), ("WR", 900))
    teams = {1: strong, 2: mid1, 3: mid2, 4: weak}
    lg = _depth_league(teams={r: {"players": xs, "picks": []} for r, xs in teams.items()}, info={"settings": {"playoff_teams": 2}})
    odds = future.playoff_odds(lg, teams, 2)
    assert odds[1] >= 90 and odds[4] <= 5 and abs(sum(odds.values()) - 200) < 0.5  # two spots
    assert future.playoff_odds(lg, teams, 2) == odds  # the same draws every time
    # A starter traded between the two close teams moves their odds, through the trade alone.
    star = mid1[0]
    after = {**teams, 2: [a for a in mid1 if a is not star], 3: mid2 + [star]}
    moved = future.playoff_odds(lg, after, 2)
    assert moved[3] > odds[3] and moved[2] < odds[2] and abs(moved[1] - odds[1]) <= 2


def test_goal_plan_settings_backups_and_selling_first():
    from app import goalplan
    O = goalplan.options({"keep": ["player:1", "player:2"], "sell": ["player:2", "player:3"], "skip": ["4", 5, "x"],
                          "max_trades": 99, "spend": -3, "deep": 1, "prefix": [{"b_rid": "2", "a_gives": [{"kind": "player", "id": 9}], "b_gives": []}]})
    assert O["keep"] == ["player:1", "player:2"] and O["sell"] == ["player:3"]  # keep wins over sell
    assert O["skip"] == [4, 5] and O["max_trades"] == goalplan.TRADE_LIMIT and O["spend"] == 0 and O["deep"] is True
    assert O["prefix"] == [{"b_rid": 2, "a_gives": [{"kind": "player", "id": "9"}], "b_gives": []}]
    assert goalplan.options({}) == goalplan.options(None) and goalplan.options({})["max_trades"] == goalplan.MAX_TRADES
    # Backup offers: other managers first, then the same one for something else; nothing far worse.
    a = lambda i: {"kind": "player", "id": str(i)}
    c = lambda rid, score, *get: {"rid": rid, "score": score, "get": [a(g) for g in get], "give": [a(0)]}
    best = c(1, 10, 1)
    cands = [best, c(1, 9, 1, 2), c(2, 8, 3), c(2, 7, 4), c(4, 6, 6), c(3, 3, 5)]  # best first, as a search returns them
    # Managers 2 and 4 first (one each), then manager 1 for something else; 3 is too far behind.
    assert [(x["rid"], x["score"]) for x in goalplan._alts(cands, best)] == [(1, 9), (2, 8), (4, 6)]
    # While something marked to sell is still yours, only trades that move it.
    X = type("X", (), {"sell": {("player", "0")}, "rid_me": 8})()
    st = goalplan._State({("player", "0"): 8})
    moving, other = {"give": [a(0)]}, {"give": [a(5)]}
    assert goalplan._prefer_sell(X, st, [other, moving]) == [moving]
    st2 = goalplan._State({("player", "0"): 3})  # already traded away
    assert goalplan._prefer_sell(X, st2, [other, moving]) == [other, moving]
    # The plan state: what's given, got (and from whom), trades per partner.
    kid = goalplan._State({("player", "0"): 8, ("player", "6"): 4}).child(
        {"rid": 4, "give": [a(0)], "get": [a(6)], "sig": (4, frozenset(), frozenset()), "score": 2.5}, 8)
    assert kid.own == {("player", "0"): 4, ("player", "6"): 8} and kid.given == {("player", "0")}
    assert kid.got == {("player", "6"): 4} and kid.per == {4: 1} and kid.value == 2.5


def test_goal_ignores_players_you_want_to_sell():
    from app import goalplan
    lg = _points_league()
    qb, wr = _pl("1", "QB", 8000), _pl("2", "WR", 4000)
    G = goalplan._Goal(lg, 1, sell={("player", "2")})
    G.set_scale([qb, wr])
    assert G.lineup([qb, wr]) > G.lineup([qb, wr], goal=True) == G.lineup([qb])  # his points don't count toward the goal
    assert G.lam > 0 and abs(G.score([qb, wr]) - G.score([qb]) - G.lam * 4000) < 1e-9  # only his value does


def test_franchise_score_goal_values_and_its_best_year():
    from app import goalplan
    lg = _points_league()
    qb, backup = _pl("1", "QB", 8000), _pl("2", "QB", 500)  # 20 and 1.25 points a week vs. a line of 9
    wr = _pl("3", "WR", 4000)
    pick = {"kind": "pick", "id": "2029-1-1", "name": "2029 1st", "pos": "PICK", "season": 2029, "round": 1, "value": 3000}
    now = goalplan._FranchiseGoal(lg, 0, sell={("player", "3")})
    assert now.kind == "franchise" and now.then(wr) == 4000 and now.val(wr) == 0  # you asked to sell him: he doesn't count
    assert now.score([qb, wr, pick]) == 8000 + 3000 and now.strength([qb, wr, pick]) == 15000
    later = goalplan._FranchiseGoal(lg, 2)
    assert later.then(pick) == 3000 and later.then(wr) < 4000  # a pick keeps its value until its draft; players fade
    assert later.qb_count([qb, backup, wr]) == 1  # a backup QB isn't a starter
    assert goalplan.goal_spec("franchise") == ("franchise", None) and goalplan.goal_spec("franchise-2") == ("franchise", 2)
    assert goalplan.goal_spec("now") == ("lineup", 0) and goalplan.goal_spec(None) == ("any", None)
    assert set(goalplan.COMPARE) <= set(goalplan.GOALS)
    # Best year: the earliest that gets three quarters of the biggest gain.
    assert goalplan.best_year([2.4, 4.5, 9.2, 15.9]) == 3
    assert goalplan.best_year([2.0, 9.0, 10.0, 10.5]) == 1
    assert goalplan.best_year([-1.0, -2.0, -0.5, -3.0]) == 2  # nothing gains: the least bad


def _timing_league(monkeypatch, **kw):
    """A league on the 2026 calendar: season starts Sep 9, deadline week 12 (Nov 25-Dec 1), the
    championship ends Jan 5, the rookie draft was on Jul 4. No network."""
    import datetime as dt
    from types import SimpleNamespace
    monkeypatch.setattr(sleeper, "nfl_state", lambda *a, **k: {"season": "2026", "season_start_date": "2026-09-09"})
    monkeypatch.setattr(sleeper, "cached_drafts", lambda *a, **k: [{"start_time": dt.datetime(2026, 7, 4).timestamp() * 1000, "settings": {"rounds": 3}}])
    lg = SimpleNamespace(season=2026, info={"settings": {"trade_deadline": 12, "playoff_week_start": 15, "playoff_teams": 6, "draft_rounds": 3}},
                         cfg={"league_id": "L", "consolidation_exponent": 1.35}, seasonal={"groups": []}, sim=None, **kw)
    # Next year's picks by month (early 1sts gain about 17% from November to April).
    lg._timing_memo = {"tracks": ({(1, "early"): {11: 1.0, 12: 1.04, 1: 1.1, 2: None, 3: 1.16, 4: 1.17, 6: 0.9, 7: 0.9, 8: 0.9, 9: 0.94, 10: 0.94}}, 2027)}
    return lg


def _aging(pid, pos, value, year_later, age=26.0):
    """A player whose age curve says he's worth year_later a year from now."""
    return {**_pl(pid, pos, value, age=age), "age_outlook": {"path": [{"value": year_later, "typical": year_later}]}}


def test_timing_windows_and_when_trades_are_locked(monkeypatch):
    import datetime as dt
    from app import timing
    lg = _timing_league(monkeypatch)
    cal = timing.calendar(lg, dt.date(2026, 11, 24))
    S = cal["seasons"][2026]
    assert S["deadline"] == [dt.date(2026, 11, 25), dt.date(2026, 12, 1)] and S["champ"] == dt.date(2027, 1, 5)
    assert timing.rookie_draft(cal, 2027) == dt.date(2027, 7, 4)
    W = timing.windows(lg, cal=cal)
    assert [w["type"] for w in W] == ["now", "offseason", "predraft", "summer", "deadline"]
    assert W[0]["when"] == "the deadline is this week" and W[-1]["label"] == "Next season"
    # Between the deadline and the end of the championship nothing can happen now.
    locked = timing.windows(lg, dt.date(2026, 12, 10))
    assert timing.locked(timing.calendar(lg, dt.date(2026, 12, 10)), dt.date(2026, 12, 10)) and locked[0]["type"] == "offseason"
    # Early in the season, the deadline is its own window (contenders pay most then).
    early = timing.windows(lg, dt.date(2026, 9, 20))
    assert [w["type"] for w in early][:2] == ["now", "deadline"] and early[1]["label"] == "Before the deadline"


def test_timing_waits_for_a_better_price_within_the_goals_limits(monkeypatch):
    import datetime as dt
    from app import timing
    lg = _timing_league(monkeypatch)
    today = dt.date(2026, 11, 24)
    pick = {"kind": "pick", "id": "2027-1-1", "name": "2027 1st", "pos": "PICK", "season": 2027, "round": 1, "tier": "early", "value": 6000}
    steady = _aging("1", "WR", 6000, 6000)            # holds his value
    old_rb = _aging("2", "RB", 4000, 3000, age=28.0)  # loses a quarter of it in a year
    young = _aging("3", "WR", 4000, 4400, age=22.0)   # gains 10%
    sell_pick = {"give": [pick], "get": [steady], "rid": 2}
    T = timing.schedule(lg, [sell_pick], ("franchise", 2), today)["trades"][0]
    assert T["type"] == "predraft" and T["gain"] >= 15  # the pick peaks before the draft
    assert any("Waiting should get you about" in n for n in T["notes"]) and any("rookie draft" in n for n in T["notes"])
    assert next(o for o in T["options"] if o["type"] == "summer")["ok"] is False  # it's a player by then
    # Selling a fading veteran for a rising young player: now, and waiting would cost.
    T2 = timing.schedule(lg, [{"give": [old_rb], "get": [young], "rid": 2}], ("franchise", 2), today)["trades"][0]
    assert T2["type"] == "now" and T2["notes"][0].startswith("Don't wait")
    # Win now: before the deadline or not at all, even though April pays more.
    T3 = timing.schedule(lg, [sell_pick], ("lineup", 0), today)["trades"][0]
    assert T3["type"] == "now" and any("to help this season" in n for n in T3["notes"])
    # A trade that sends on what an earlier one brings in comes after it.
    S = timing.schedule(lg, [sell_pick, {"give": [steady], "get": [young], "rid": 3}], ("franchise", 2), today)
    assert S["trades"][1]["after"] == [1] and S["trades"][1]["type"] == "predraft"  # as soon as it can: the young WR only gets dearer
    assert [(g["type"], g["trades"]) for g in S["schedule"]] == [("predraft", [1, 2])]
    # After the deadline a win-now trade can't happen at all.
    T4 = timing.schedule(lg, [sell_pick], ("lineup", 0), dt.date(2026, 12, 10))["trades"][0]
    assert T4["type"] is None and any("locked" in n for n in T4["notes"])


def test_last_weeks_top_free_agent_scorers(monkeypatch):
    import datetime as dt
    from types import SimpleNamespace
    from app import journey, pickups
    row = lambda team="NE", date="2026-12-06": {"team": team, "opp": "BUF", "date": date, "stats": {"rec": 5, "rec_yd": 100, "rec_tgt": 7}}
    S = {"season": 2026, "weeks": [12, 13],
         "rows": {12: {"1": row(date="2026-11-29"), "9": row(date="2026-11-29")},
                  13: {"1": row(), "2": row(), "3": row(), "4": row(), "9": row()}},
         "proj": {12: {}, 13: {"1": {"stats": {"rec_yd": 30}}}},
         "pts": {12: {"1": 2.0, "9": 30.0}, 13: {"1": 27.4, "2": 13.6, "3": 4.0, "4": 20.0, "9": 3.0}},
         "rank": {12: {"1": 60, "9": 3}, 13: {"1": 6, "2": 30, "3": 80, "4": 12, "9": 70}},
         "tot": {"1": [29.4, 2], "2": [13.6, 1], "4": [20.0, 1], "9": [33.0, 2]}}
    me = {"roster_id": 1, "manager": "me", "players": []}
    nate = {"roster_id": 2, "manager": "Nate", "players": [{"id": "4"}]}
    db = {pid: {"full_name": f"P{pid}", "position": "WR"} for pid in "12349"}
    lg = SimpleNamespace(superflex=True, info={"scoring_settings": {"rec_yd": 0.1}}, teams={1: me, 2: nate}, me=me, players_db=db,
                         player_asset=lambda pid: {"id": pid, "value": 300}, annotate=lambda a: a)
    monkeypatch.setattr(journey, "index", lambda lg: {"4": [{"kind": "claimed", "date": "2026-12-09", "bid": 12}]})
    # Past claims: five right after a starter-level week (P9 was WR3 in week 12), one not.
    claims = [{"type": "claim", "season": 2026, "pos": "WR", "player_id": "9", "date": "2026-12-01", "bid": b} for b in (0, 5, 10, 20, 40)]
    claims.append({"type": "claim", "season": 2026, "pos": "WR", "player_id": "1", "date": "2026-12-01", "bid": 99})  # after his WR60 week
    H = pickups.hot(lg, S, claims, lambda a: {"mid": 1, "lo": 0, "hi": 3, "n": 8}, left=100, today=dt.date(2026, 12, 9))
    assert H["week"] == 13 and H["fresh"] and H["hot_bid"]["n"] == 5 and H["hot_bid"]["mid"] == 10
    assert [p["id"] for p in H["players"]] == ["1", "2"]  # free agents only, most points first; under 5 points isn't news
    p1 = H["players"][0]
    assert p1["big"] and p1["bid"]["basis"] == "hot" and p1["proj"] == 3.0 and p1["recent"] == [2.0] and p1["ppg"] == 14.7
    assert not H["players"][1]["big"] and H["players"][1]["bid"]["mid"] == 1  # WR30: not a starter-level week, valued as usual
    assert H["claimed"] == [{**{k: v for k, v in H["claimed"][0].items()}, "id": "4", "manager": "Nate", "bid": 12, "how": "claimed", "on": "2026-12-09", "mine": False}]
    assert not pickups.hot(lg, S, claims, lambda a: {}, 100, today=dt.date(2026, 12, 20))["fresh"]  # a stale week
    assert pickups.hot(lg, {"weeks": []}, claims, lambda a: {}, 100) is None


def test_headshots_are_kept_on_disk_and_missing_ones_remembered(tmp_path, monkeypatch):
    import os
    import time
    from types import SimpleNamespace
    import httpx
    from app import headshots
    monkeypatch.setattr(headshots, "DIR", tmp_path / "headshots")
    calls = []

    def get(url, status=200, ctype="image/jpeg", body=b"JPEGDATA"):
        calls.append(url)
        return SimpleNamespace(status_code=status, headers={"content-type": ctype}, content=body)

    f = headshots.path("4881", get=get)
    assert f and f.read_bytes() == b"JPEGDATA" and calls == ["https://sleepercdn.com/content/nfl/players/thumb/4881.jpg"]
    assert headshots.path("4881", get=get) == f and len(calls) == 1  # served from disk after that
    # No photo at Sleeper (403): none, and not asked again for a while.
    miss = lambda url: get(url, status=403, ctype="text/html", body=b"<html>")
    assert headshots.path("123", get=miss) is None and headshots.path("123", get=miss) is None and len(calls) == 2
    # An old photo is refreshed; if Sleeper can't be reached, the old one still serves.
    old = time.time() - headshots.REFRESH - 10
    os.utime(f, (old, old))

    def down(url):
        raise httpx.ConnectError("offline")
    assert headshots.path("4881", get=down) == f and f.read_bytes() == b"JPEGDATA"
    assert headshots.path("4881", get=lambda url: get(url, body=b"NEWPHOTO")).read_bytes() == b"NEWPHOTO"
    assert headshots.path("../etc", get=get) is None and headshots.path("DEF", get=get) is None  # only player ids


def test_player_draft_capital(monkeypatch):
    from types import SimpleNamespace
    from app import rookies
    monkeypatch.setattr(rookies, "_nfl_draft", lambda: [[2024, "g1", "RB", "Al", 40, 2, "NWE"], [2024, "g2", "RB", "Bo", 12, 1, "KAN"]])
    row = lambda sid, gsis, year, rnd, pick, ovr, pos="RB": {"sleeper_id": sid, "gsis_id": gsis, "position": pos, "draft_year": year,
                                                            "draft_round": rnd, "draft_pick": pick, "draft_ovr": ovr, "college": "State"}
    ids = [row("1", "g1", "2024", "2", "8", "40"), row("2", "g2", "2024", "1", "12", "12"), row("3", "g3", "2024", "NA", "NA", "NA"),
           row("4", "g4", "2024", "1", "1", "1", pos="QB"), row("NA", "g5", "2024", "3", "1", "65")]
    th = rookies.thresholds(True)
    finish = {("g1", 2024): 30, ("g1", 2025): 10, ("g2", 2024): 40}  # Al: RB10 in 2025 (elite); Bo: RB40 (bust so far)
    D = rookies._drafted(ids, finish, th, last=2025)
    assert set(D) == {"1", "2", "3", "4"}
    assert D["1"] == {"year": 2024, "round": 2, "pick": 8, "overall": 40, "team": "NE", "college": "State", "pos": "RB",
                      "seasons": 2, "outcome": "elite", "best": 10, "best_season": 2025}
    assert D["2"]["team"] == "KC" and D["2"]["outcome"] == "bust" and D["3"]["overall"] is None and D["3"]["round"] is None  # undrafted
    grid = rookies.CAPITAL_GRID
    cap = {"grid": grid, "from": 2000, "to": 2023, "window": 3,
           "positions": {"RB": {"n": 100, "hit": [50.0] * len(grid), "elite": [20.0] * len(grid), "bust": [40.0] * len(grid)}}}
    lg = SimpleNamespace(rookies={"drafted": D, "capital": cap, "thresholds": th, "window": 3},
                         values=SimpleNamespace(player_value={"1": 3000, "2": 1000, "3": 2000, "4": 9000}))
    al = rookies.player_draft(lg, "1")
    assert al["pos_pick"] == 2 and al["class_drafted"] == 2  # the 2nd RB taken (Bo went 12th); undrafted 3 and the QB don't count
    assert al["value_rank"] == 1 and al["class_valued"] == 3  # but the most valuable 2024 RB now, undrafted ones included
    assert al["odds"] == {"hit": 50.0, "elite": 20.0, "bust": 40.0} and al["cuts"] == {"elite": 12, "starter": 24, "flex": 36}
    assert rookies.player_draft(lg, "3")["odds"] is None and "pos_pick" not in rookies.player_draft(lg, "3")
    assert rookies.player_draft(lg, "99") is None and rookies.player_draft(SimpleNamespace(rookies=None), "1") is None


def test_player_journey_stints():
    from app import journey
    mv = lambda kind, date, value, **kw: {"kind": kind, "date": date, "value": value, **kw}
    moves = [mv("drafted", "2025-07-01", 1458, to="Nate", to_uid="n"),
             mv("traded", "2025-09-23", 2522, to="Mia", to_uid="m", **{"from": "Nate", "from_uid": "n"}),
             mv("dropped", "2026-03-01", 900, **{"from": "Mia", "from_uid": "m"}),
             mv("claimed", "2026-03-04", 950, to="Me", to_uid="me")]
    S = journey.stints(moves, 1200, me="me")
    assert [(s["manager"], s["start"], s["end"]) for s in S] == [("Nate", "2025-07-01", "2025-09-23"), ("Mia", "2025-09-23", "2026-03-01"),
                                                                 (None, "2026-03-01", "2026-03-04"), ("Me", "2026-03-04", None)]
    assert (S[0]["value_in"], S[0]["value_out"], S[0]["how_in"], S[0]["how_out"]) == (1458, 2522, "drafted", "traded")
    assert S[2]["how_in"] == "dropped" and S[3]["value_out"] == 1200 and [s["mine"] for s in S] == [False, False, False, True]
    # Already on a roster when the history starts: that stretch has no start.
    S2 = journey.stints([mv("traded", "2025-10-01", 3000, to="Mia", to_uid="m", **{"from": "Old", "from_uid": "o"})], None)
    assert [(s["manager"], s["start"], s["end"]) for s in S2] == [("Old", None, "2025-10-01"), ("Mia", "2025-10-01", None)]
    assert journey.stints([], 500) == []


def test_saved_plan_tracks_done_and_stale_trades():
    from types import SimpleNamespace
    from app import plan
    P = lambda pid: {"kind": "player", "id": pid, "name": pid.upper()}
    teams = {1: {"roster_id": 1, "manager": "me", "players": [P("a"), P("e")], "picks": []},
             2: {"roster_id": 2, "manager": "Bo", "players": [P("b"), P("c")], "picks": []},
             3: {"roster_id": 3, "manager": "Cy", "players": [P("d"), P("x")], "picks": []}}
    lg = SimpleNamespace(teams=teams, me=teams[1])
    ref = lambda *ids: [{"kind": "player", "id": i} for i in ids]
    trades = [{"b_rid": 3, "a_gives": ref("y"), "b_gives": ref("x"), "status": "todo", "names": {"player:y": "Yan"}},  # y left; x is still theirs
              {"b_rid": 2, "a_gives": ref("e"), "b_gives": ref("b"), "status": "todo"},   # still to do
              {"b_rid": 3, "a_gives": ref("b"), "b_gives": ref("d"), "status": "todo"},   # sends on b, which trade 2 brings in
              {"b_rid": 2, "a_gives": ref("c"), "b_gives": ref("a"), "status": "todo"},   # c is theirs, a is mine: it happened
              {"b_rid": 2, "a_gives": ref("e"), "b_gives": ref("c"), "status": "declined"}]
    out, changed = plan.track(lg, trades)
    assert changed and out[3]["status"] == "done" and out[3]["at"]
    assert out[0]["stale"] == ["Yan is no longer on a roster."]
    assert "stale" not in out[1] and "stale" not in out[2]  # a chain isn't stale
    assert out[4] == trades[4]
    # Once e has gone elsewhere, trade 2 is stale, and so is the chain that needed it.
    teams[1]["players"] = [P("a")]
    teams[3]["players"].append(P("e"))
    out, _ = plan.track(lg, trades)
    assert out[1]["stale"] == ["E is on Cy's roster."] and out[2]["stale"] == ["B is on Bo's roster."]


def test_store_keeps_the_plan_and_its_settings(tmp_path, monkeypatch):
    from app import store
    monkeypatch.setattr(store, "DATA_DIR", tmp_path)
    store.set_section("L1", "plan", {"trades": [{"b_rid": 2, "a_gives": [], "b_gives": [], "status": "todo"}], "goal": "2"})
    store.set_section("L1", "plan_settings", {"keep": ["player:1"], "deep": True})
    data = store.load("L1")
    assert data["plan"]["goal"] == "2" and len(data["plan"]["trades"]) == 1 and data["plan_settings"]["deep"] is True
    assert store.load("L2")["plan"] == {} and store.load("L2")["plan_settings"] == {}  # leagues don't mix


def test_franchise_score_and_rank_move_with_a_trade():
    from app.plan import franchise
    t = lambda *vals: {"players": [{"value": v} for v in vals], "picks": []}
    teams = {1: t(5000, 3000), 2: t(4000), 3: t(2000)}  # average 4,667
    assert {k: v for k, v in franchise(teams, 1).items() if k != "avg"} == {"score": 171, "rank": 1, "value": 8000}
    after = {1: t(5000), 2: t(4000, 3000), 3: t(2000)}  # 1 sends 3,000 to 2: the average stays put
    assert franchise(after, 1)["score"] == 107 and franchise(after, 1)["rank"] == 2 and franchise(after, 2)["rank"] == 1


def test_roster_view_shows_the_lineup_change_and_a_draft_target():
    from app import future
    lg = _points_league(_prospect_memo={"by": {2027: [("A", "QB"), ("X", "WR"), ("B", "QB"), ("C", "QB"), ("D", "QB")]}}, teams={1: {}, 2: {}})
    qb1, qb2 = _pl("1", "QB", 8000), _pl("2", "QB", 5000)
    rb, wr, te, wr2 = _pl("3", "RB", 4000), _pl("4", "WR", 3600), _pl("5", "TE", 2000), _pl("6", "WR", 1200)
    pick = {"kind": "pick", "id": "2027-1-9", "name": "2027 1st", "pos": "PICK", "season": 2027, "round": 1, "value": 3800}
    star = _pl("7", "WR", 7000)
    before = [qb1, qb2, rb, wr, te, wr2, pick]
    after = [qb1, rb, wr, te, wr2, pick, star]  # QB2 traded for a star WR
    V = future.roster_view(lg, before, after, 1)
    assert V["year"] == "2027" and V["points"][1] > 0
    assert [g["name"] for g in V["gone"]] == ["P2"]
    sf = next(s for s in V["slots"] if s["slot"] == "SUPER_FLEX")
    assert sf["before"]["name"] == "P2" and sf["after"]["kind"] == "pick" and sf["after"]["pos"] == "QB"  # draft a QB
    assert any(s["after"] and s["after"]["name"] == "P7" and s["after"]["new"] for s in V["slots"])
    p = V["picks"][0]
    assert p["target"] == "QB" and [x["name"] for x in p["prospects"]] == ["A", "B", "C"] and p["instead"]
    # A late pick skips the prospects likely gone by then (two spots of slack).
    late = {**pick, "tier": "late"}  # 2 teams: the late 1st is pick 2, so from rank 1
    assert [x["rank"] for x in future._near_pick(lg, late, "QB")] == [1, 3, 4]
    second = {**pick, "round": 2, "slot_range": ["2.02", "2.02"]}  # pick 4 overall: from rank 2
    assert [x["name"] for x in future._near_pick(lg, second, "QB")] == ["B", "C", "D"]
    assert V["qb"] == {"need": 2, "line": 9.0, "before": 2, "after": 2, "from_picks": 1}


def test_calculator_lean_needs_enough_consistent_trades():
    from app.calcfit import MIN_TRADES, _at, _verdict
    assert _verdict([0.2, 0.25, 0.18, 0.22])["lean"] == "ktc"        # consistently better on KTC
    assert _verdict([-0.2, -0.25, -0.18, -0.22])["lean"] == "dynastyprocess"
    assert _verdict([0.3, 0.3])["lean"] is None                      # too few trades
    assert _verdict([0.3, -0.3, 0.25, -0.2])["lean"] is None         # no consistent direction
    assert MIN_TRADES >= 3
    series = [["2025-01-01", 100], ["2025-02-01", 200]]
    assert _at(series, "2025-01-15") == 100
    assert _at(series, "2024-12-01") == 100   # before his history starts: first value
    assert _at(series, "2025-03-01") == 200


def test_market_view_leans_toward_their_calculator():
    from app.trade import market_view
    a = {"value": 1000, "market": 1000, "sources": {"ktc": 1400, "dynastyprocess": 800}}
    assert market_view(a) == 1000
    assert market_view(a, {"calc": {"source": "ktc", "strength": 0.5}}) == 1200
    assert market_view(a, {"calc": {"source": "dynastyprocess", "strength": 0.5}}) == 900
    assert market_view({**a, "sources": {}}, {"calc": {"source": "ktc", "strength": 0.5}}) == 1000


def test_roster_room_taxi_and_cuts():
    from types import SimpleNamespace
    from app.roster import _plan
    p = lambda i, v, exp=3, **kw: {"kind": "player", "id": str(i), "name": f"P{i}", "pos": "WR", "value": v, "redraft": v,
                                   "years_exp": exp, "taxi": False, "ir": False, **kw}
    players = [p(i, 1000 + 100 * i) for i in range(5)] + [p(10, 300, exp=2, taxi=True), p(11, 400, exp=0, taxi=True)]
    picks = [{"id": "2027-1-1", "name": "2027 1st", "season": 2027, "value": 2500}, {"id": "2027-2-1", "name": "2027 2nd", "season": 2027, "value": 900}]
    lg = SimpleNamespace(season=2026, me=None)
    plan = _plan(lg, {"roster_id": 1, "manager": "x", "players": players, "picks": picks},
                 {"limit": 6, "taxi_slots": 2, "taxi_years": 3, "allow_vets": False})
    assert [a["name"] for a in plan["promoted"]] == ["P10"]          # third-year player ages off taxi
    assert [a["name"] for a in plan["to_taxi"]] == ["Rookie from 2027 2nd"]  # lowest rookie takes the open spot
    assert plan["active"] == 5 + 1 + 1 and plan["over"] == 1
    assert [c["name"] for c in plan["cuts"]] == ["P10"]              # lowest value next year goes first


def test_recap_ordinals():
    from app.recap import _ordinal
    assert [_ordinal(n) for n in (1, 2, 3, 4, 11, 12, 13, 21, 22, 101)] == ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st"]


def test_rookie_outcomes_use_best_finish_in_first_three_seasons():
    from app.rookies import _outcome, _rates, _tier_label, thresholds
    th = thresholds(superflex=True)
    p = {"cls": 2021, "gsis": "x", "pos": "WR"}
    finish = {("x", 2021): 40, ("x", 2022): 20, ("x", 2024): 3}  # year 4 doesn't count
    assert _outcome(p, finish, th, 2025)[:2] == ("starter", 20)
    assert _outcome({**p, "pos": "TE"}, {("x", 2022): 15}, th, 2025)[0] == "flex"
    assert _outcome({**p, "pos": "QB"}, {("x", 2021): 20}, th, 2025)[0] == "starter"          # QB20 starts in superflex
    assert _outcome({**p, "pos": "QB"}, {("x", 2021): 20}, thresholds(False), 2025)[0] == "flex"  # but not in 1QB
    assert _outcome(p, {}, th, 2025)[0] == "bust"
    r = _rates([{"outcome": o} for o in ("elite", "starter", "bust", "bust")])
    assert r["hit"] == 50.0 and r["bust"] == 50.0 and r["n"] == 4
    assert _tier_label(1, "early", 12) == "1.01–1.04" and _tier_label(2, "late", 12) == "2.09–2.12"


def test_pick_slot_pricing():
    from types import SimpleNamespace
    from app import pickvalue
    price = {(1, "early"): 6000, (1, "mid"): 4000, (1, "late"): 3000, (2, "early"): 2000, (2, "mid"): 1800, (2, "late"): 1600}
    values = SimpleNamespace(pick=lambda s, r, t: {"value": price[(r, t)], "market": price[(r, t)]})
    lg = SimpleNamespace(teams={i: {} for i in range(12)}, draft_rounds=2, values=values)
    val, _ = pickvalue.market_curve(lg, 2027)
    assert len(val) == 24
    assert val[0] > 6000 > val[3]                       # 1.01 above the early-1st price, 1.04 below
    assert abs(sum(val[0:4]) / 4 - 6000) < 1             # the tier still averages to its price
    assert all(a >= b for a, b in zip(val, val[1:]))      # never cheaper to pick earlier
    assert pickvalue.slot_in_round(2, 1, 12, True) == 12 and pickvalue.slot_in_round(2, 1, 12, False) == 1
    d = pickvalue.future_dist(rank=12, n=12, years_out=1)  # worst team: picks first
    assert abs(sum(d) - 1) < 1e-9 and d.index(max(d)) == 0 and min(d) > 0
    assert pickvalue._range([0, 0, 1.0] + [0] * 9) == (3, 3)


def test_seasonal_bands_and_outlook():
    from app import seasonal
    assert seasonal.band("RB", 23.9) == "young" and seasonal.band("RB", 24.5) == "prime" and seasonal.band("RB", 26.2) == "vet"
    assert seasonal.band("K", 25) is None
    idx = [100] * 12
    idx[0] = 112  # January high
    S = {"month": 9, "groups": [{"pos": "RB", "band": "prime", "label": "RB 24–25", "index": idx}]}
    o = seasonal.outlook(S, "RB", 24.5)
    assert o["best"] == "Jan" and o["best_pct"] == 12.0
    assert "Jan" in seasonal.note(o)
    assert seasonal.outlook(S, "WR", 24.5) is None


def test_calendar_nfl_draft_is_last_thursday_of_april():
    import datetime as dt
    from app.agenda import _nfl_draft
    for y in (2026, 2027, 2028):
        d = _nfl_draft(y)
        assert d.weekday() == 3 and d.month == 4 and (d + dt.timedelta(days=7)).month == 5


def test_capital_odds_lookup():
    from app.rookies import CAPITAL_GRID, capital_odds
    cap = {"grid": CAPITAL_GRID, "positions": {"WR": {"hit": [100 - i * 0.5 for i in range(len(CAPITAL_GRID))],
                                                       "elite": [0] * len(CAPITAL_GRID), "bust": [0] * len(CAPITAL_GRID)}}}
    assert capital_odds(cap, "WR", 1)["hit"] == 100
    assert capital_odds(cap, "WR", 33)["hit"] < capital_odds(cap, "WR", 10)["hit"]   # later picks: lower odds
    assert capital_odds(cap, "TE", 10) is None and capital_odds(cap, "WR", None) is None


def test_recap_streaks():
    from app.recap import _streak
    assert _streak(["W", "L", "W", "W"]) == "W2" and _streak(["L"]) == "L1" and _streak([]) == ""


def test_lineup_scoring_and_slots():
    from app import lineup
    scoring = {"rec": 1.0, "rec_yd": 0.1, "rec_td": 6.0, "bonus_rec_te": 0.5}
    assert lineup.score({"rec": 5, "rec_yd": 60, "rec_td": 1, "bonus_rec_te": 5, "pts_ppr": 99}, scoring) == 5 + 6 + 6 + 2.5
    assert lineup.spread("WR", 0) == 0 and lineup.spread("WR", 15) > lineup.spread("QB", 15)  # receivers swing more than QBs
    P = lambda i, pos, proj: {"id": str(i), "pos": pos, "proj": proj, "sd": lineup.spread(pos, proj)}
    pool = [P(1, "QB", 20), P(2, "RB", 15), P(3, "WR", 14), P(4, "RB", 12), P(5, "TE", 9), P(6, "WR", 3)]
    best = lineup._best(["QB", "RB", "WR", "TE", "FLEX"], pool, {}, key=lambda p: p["proj"])
    assert {p["id"] for p in best.values()} == {"1", "2", "3", "4", "5"}  # the 12-point RB takes FLEX over the 3-point WR
    kept = lineup._best(["QB", "RB", "WR", "TE", "FLEX"], pool, {4: pool[5]}, key=lambda p: p["proj"])
    assert kept[4]["id"] == "6"                                            # a locked starter stays put


def test_second_half_model():
    from app import secondhalf as h
    assert h._coef("WR", 8) == h.COEF[8]["WR"]
    mid = h._coef("QB", 6)                                                 # linear between the fitted weeks
    assert h.COEF[5]["QB"][1] < mid[1] < h.COEF[8]["QB"][1]
    u = lambda ppg, wo: {"games": 7, "ppg": ppg, "ppg_l3": ppg, "wo_pg": wo, "wo_l3": wo}
    busy, lucky = h.model_ppg("WR", u(10, 14), 7), h.model_ppg("WR", u(10, 5), 7)
    assert busy > 10 > lucky                                               # volume beats points
    assert h.edge("WR", u(10, 14), 7, busy) > 0 > h.edge("WR", u(10, 5), 7, lucky)
    assert abs(h.edge("WR", u(10, 40), 7, h.model_ppg("WR", u(10, 40), 7))) == h.EDGE_CAP
    assert h.edge("QB", u(25, 35), 7, h.model_ppg("QB", u(25, 35), 7)) == 0  # QBs: no volume signal
    assert h.model_ppg("QB", u(25, 35), 7) < 25                            # hot QB starts regress
    assert h.model_ppg("WR", {**u(10, 14), "games": 2}, 7) is None         # too few games
    soft = h.model_ppg("RB", u(15, 18), 7, sched=1.08)
    assert soft > h.model_ppg("RB", u(15, 18), 7, sched=1.0)               # schedule counts for RBs only
    assert h.model_ppg("WR", u(10, 14), 7, sched=1.08) == busy


def test_second_half_edge_only_in_real_gain():
    from app.trade import context_value
    a = {"kind": "player", "pos": "WR", "age": 25, "value": 3000, "redraft": 4000, "h2": {"edge": 0.15}}
    team = {"w": 0.9}
    plain = context_value({**a, "h2": None}, team)
    assert context_value(a, team) > plain                                  # counts in the team's real gain
    assert context_value(a, team, {}) == plain                             # not in what a manager perceives


def test_track_snapshot_key_and_h2_grading(monkeypatch):
    import datetime as dt
    from app import track
    assert track._key(dt.date(2026, 10, 27)) == "2026-10-27"               # a Tuesday starts its own week
    assert track._key(dt.date(2026, 11, 2)) == "2026-10-27"                # through the next Monday
    weekly = {5: {"a": {"pts_ppr": 20, "off_snp": 50}, "b": {"pts_ppr": 6, "off_snp": 40}},
              6: {"a": {"pts_ppr": 18, "off_snp": 50}, "b": {"pts_ppr": 8, "off_snp": 40}},
              7: {"a": {"pts_ppr": 22, "off_snp": 50}}}                     # b missed week 7
    monkeypatch.setattr(track.opportunity, "season_stats", lambda season: weekly)
    snap = {"date": "2026-10-01", "season": 2026, "week": 5, "h2": {
        "a": {"pos": "WR", "rate": 18.0, "so_far": 14.0, "model": 17.0, "sleeper": 19.0, "change": 4.0, "f": 1.0, "play": [5, 6, 7], "owner_rid": 1},
        "b": {"pos": "RB", "rate": 9.0, "so_far": 12.0, "model": None, "sleeper": 9.0, "change": -3.0, "f": 1.0, "play": [5, 6, 7], "owner_rid": 2}}}
    lg = type("L", (), {"players_db": {}})()
    (g,) = track._grade_h2(lg, [snap])
    assert g["n"] == 2 and g["weeks"] == [5, 6, 7]
    assert g["outlook"] == 2.0                                              # actual 20 and 7 a game: missed by 2 and 2
    assert g["pace"] == 5.5 and g["movers_hit"] == 100                     # pace missed by 6 and 5; both calls went the right way


def test_draftday_order_and_mock():
    from app import draftday
    D = {"type": "snake", "settings": {"teams": 3, "rounds": 2}, "slot_to_roster_id": {"1": 30, "2": 10, "3": 20}}
    made = [{"pick_no": 1, "roster_id": 30, "player_id": "x"}]
    seq = draftday.pick_order(D, draftday._order(None, D), made, {(2, 10): 30})
    assert [s["orig"] for s in seq] == [30, 10, 20, 20, 10, 30]             # snake: round 2 runs backwards
    assert [s["owner"] for s in seq] == [30, 10, 20, 20, 30, 30]            # 10's 2nd was traded to 30
    assert seq[0]["player"] == "x" and seq[3]["label"] == "2.01"
    lg = type("L", (), {"teams": {}})()
    board = [{"id": str(i), "value": 1000 - 100 * i, "pos": "WR"} for i in range(5)]
    avail, _ = draftday.mock(lg, seq, 1, 6, board, 30, {}, None, skip=4, n_sims=20)
    assert avail[0]["0"] == 20                                              # the best player is there at the first pick
    assert avail[4]["4"] == 20 or avail[4]["3"] < 20                        # 3 picks taken, then 30 passes at pick 5


def test_offseason_free_agency_date():
    import datetime as dt
    from app.offseason import _free_agency
    d = _free_agency(2027)
    assert d.weekday() == 2 and 8 <= d.day <= 14 and d.month == 3          # second Wednesday of March


def test_live_play_parsing():
    from app import live
    sc = {"pass_yd": 0.04, "pass_td": 4, "pass_int": -1, "rec": 1, "rec_yd": 0.1, "rec_td": 6, "rush_yd": 0.1, "rush_td": 6,
          "fum_lost": -2, "bonus_rec_te": 0.5}
    pat = lambda first, last: live.name_pattern({"first_name": first, "last_name": last})

    def credit(first, last, pos, play):
        body = dict(play, text=live.main_text(play["text"]))
        p = pat(first, last)
        m = p.search(body["text"])
        if not m:
            return None
        r = live.role(body, m.start())
        lost = live.fumble(body, p)[1]
        return r, round(live.play_points(body, r, pos, sc, lost), 2), live.headline(body, r, lost)

    td = {"type": "Passing Touchdown", "yards": 24, "turnover": False, "score": True,
          "text": "(Shotgun) C.Williams pass short right to L.Burden for 24 yards, TOUCHDOWN. TWO-POINT CONVERSION ATTEMPT. C.Williams pass to C.Kmet is complete."}
    assert credit("Caleb", "Williams", "QB", td) == ("passer", 4.96, "Touchdown: 24-yd pass")
    assert credit("Luther", "Burden III", "WR", td) == ("receiver", 9.4, "Touchdown: 24-yd catch")   # the suffix is optional
    assert credit("Cole", "Kmet", "TE", td) is None                                                  # the conversion isn't his touchdown
    fum = {"type": "Fumble Recovery (Opponent)", "yards": 22, "turnover": True, "score": False,
           "text": "(Shotgun) B.Purdy pass short left to G.Kittle to ATL 19 for 22 yards (J.Bates). G.Kittle FUMBLES (J.Bates), RECOVERED by ATL."}
    assert credit("Brock", "Purdy", "QB", fum)[2] != "Fumble lost"                                  # the fumble is the receiver's
    assert credit("George", "Kittle", "TE", fum)[2] == "Fumble lost"
    run = {"type": "Rushing Touchdown", "yards": 62, "turnover": False, "score": True,
           "text": "(Shotgun) B.Nix scrambles up the middle for 62 yards, TOUCHDOWN. W.Lutz extra point is GOOD, Center-M.Fraboni."}
    assert credit("Bo", "Nix", "QB", run) == ("rusher", 12.2, "Touchdown: 62-yd run")
    eligible = {"type": "Rushing Touchdown", "yards": 9, "turnover": False, "score": True,
                "text": "S.Anderson reported in as eligible.  R.Dowdle right guard for 9 yards, TOUCHDOWN. C.Boswell extra point is GOOD."}
    assert credit("Rico", "Dowdle", "RB", eligible) == ("rusher", 6.9, "Touchdown: 9-yd run")       # notes before the carrier
    lateral = {"type": "Rush", "yards": -5, "turnover": False, "score": False,  # ESPN doesn't flag this as a turnover
               "text": "B.Mayfield to ATL 17 for -2 yards. FUMBLES, and recovers at ATL 18. B.Mayfield to ATL 16 for 2 yards. "
                       "Lateral to B.Irving to ATL 1 for 15 yards (J.Bates). FUMBLES (J.Bates), ball out of bounds in End Zone, Touchback."}
    assert credit("Bucky", "Irving", "RB", lateral)[0::2] == ("rusher", "Fumble lost")               # out of the end zone: lost
    assert pat("Josh", "Allen").search("Jos.Allen pass short") and not pat("Josh", "Allen").search("J.Allenby")
    assert live._remaining({"state": "in", "period": 3, "clock": 450}) == 0.375                     # 7:30 left in Q3
    assert live._remaining({"state": "pre"}) == 1.0 and live._remaining(None) == 0.0
    assert live._approx_time("2026-11-01T18:00Z", 2, "15:00") == "2026-11-01T18:45:00Z"


def test_live_stat_lines_and_interceptions(monkeypatch):
    from app import live
    assert live.stat_line("QB", {"pass_cmp": 18, "pass_att": 27, "pass_yd": 245, "pass_td": 2, "pass_int": 1, "rush_att": 4, "rush_yd": 22}) \
        == "18/27, 245 yds, 2 TD, 1 INT · 4 car, 22 yds"
    assert live.stat_line("WR", {"rec": 5, "rec_tgt": 8, "rec_yd": 78, "rec_td": 1}) == "5/8 rec, 78 yds, 1 TD"
    assert live.stat_line("K", {"fgm": 1, "fga": 2, "xpm": 3, "xpa": 3, "fgm_lng": 47}) == "FG 1/2, XP 3/3, long 47"
    assert live.stat_line("DEF", {"gp": 1, "pts_allow": 24, "sack": 2, "int": 1}) == "24 pts allowed, 2 sacks, 1 INT"
    assert live.stat_line("RB", {}) is None

    # An interception thrown at a rostered WR is the passer's play, not the receiver's.
    db = {"1": {"first_name": "Joe", "last_name": "Burrow"}, "2": {"first_name": "Ja'Marr", "last_name": "Chase"}}
    lg = type("L", (), {"players_db": db, "season": 2026})()
    G = {"CIN": {"event": "9", "state": "in", "team_id": "4", "opp": "TEN", "date": "2026-11-01T18:00Z", "team_name": "Bengals", "opp_name": "Titans"}}
    pick = {"id": "p1", "type": "Pass Interception Return", "text": "(Shotgun) J.Burrow pass deep left intended for J.Chase INTERCEPTED by L.Sneed at TEN 10. L.Sneed to TEN 40 for 30 yards.",
            "yards": 30, "score": False, "turnover": True, "period": 1, "clock": "9:12", "team_id": "4", "wallclock": None}
    monkeypatch.setattr(live.espn, "game", lambda event, state: {"plays": [pick], "injuries": []})
    p = lambda pid, pos, name: {"id": pid, "pos": pos, "nfl_team": "CIN", "name": name}
    sides = [{"manager": "me", "starters": [p("1", "QB", "Joe Burrow")], "bench": []},
             {"manager": "them", "starters": [p("2", "WR", "Ja'Marr Chase")], "bench": []}]
    plays = live.big_plays(lg, sides, G, 8, {"pass_int": -2})
    assert [(x["name"], x["headline"]) for x in plays] == [("Joe Burrow", "Interception")]


def test_live_breakdown_and_injuries():
    from app import live
    sc = {"pass_yd": 0.04, "pass_td": 4, "rush_yd": 0.1, "fgm_40_49": 4, "pts_allow_21_27": 0}
    b = live.breakdown({"pass_yd": 72, "pass_td": 1, "rush_yd": 2, "pass_att": 6, "fgm_40_49": 1}, sc)
    assert b[0] == ["Passing TDs", 1, 4, 4] and ["Field goals 40–49 yds", 1, 4, 4] in b
    assert round(sum(x[3] for x in b), 2) == 11.08 and all(x[0] != "Pass attempts" for x in b)  # unscored stats left out

    pid = lambda first, last: live.name_pattern({"first_name": first, "last_name": last})
    g = {"opp": "BUF", "date": "2026-11-01T18:00Z", "state": "in", "team_name": "Ravens", "opp_name": "Bills"}
    lamar = {"id": "1", "name": "Lamar Jackson", "pos": "QB", "nfl_team": "BAL"}
    flowers = {"id": "2", "name": "Zay Flowers", "pos": "WR", "nfl_team": "BAL"}
    henry = {"id": "3", "name": "Derrick Henry", "pos": "RB", "nfl_team": "BAL"}
    side = {"manager": "me"}
    gm = {"plays": [{"id": "a", "text": "L.Jackson pass incomplete short right to Z.Flowers. BLT-L.Jackson was injured during the play.",
                     "period": 1, "clock": "10:04", "wallclock": "2026-11-01T18:20:00Z"}],
          "injuries": [{"name": "Lamar Jackson", "team": "BAL", "status": "Out", "date": "2026-11-01T18:26Z", "part": "right thumb"},
                       {"name": "Zay Flowers", "team": "BAL", "status": "Questionable", "date": "2026-10-30T15:00Z", "part": "ankle"},
                       {"name": "Derrick Henry", "team": "BAL", "status": "Doubtful", "date": "2026-11-01T19:10Z", "part": None}]}
    cands = [(p, True, side, pid(*p["name"].split()), g) for p in (lamar, flowers, henry)]
    out = live.injuries(gm, cands, [side], 8, 2026)
    assert [(x["name"], x["headline"]) for x in out] == [("Lamar Jackson", "Injured: ruled out (right thumb)"),
                                                         ("Derrick Henry", "Injured: doubtful to return")]
    assert lamar["hurt"] == {"status": "Out", "part": "right thumb"} and "hurt" not in flowers   # a pregame report isn't an in-game injury
    assert out[0]["period"] == 1 and out[1]["wallclock"] == "2026-11-01T19:10Z"                # no play note: timed by the ruling


def test_live_clip_search_is_specific_to_the_play():
    from urllib.parse import unquote
    from app import live
    q = lambda url: unquote(url.split("q=", 1)[1].split("&", 1)[0])
    td = q(live._x_url(["Irving"], "TB", "ATL", "play", "2026-11-01T18:20:00Z", False))
    assert td.startswith('"Irving" (from:NFL OR from:Buccaneers) filter:videos')
    assert "since_time:1793557140 until_time:1793559000" in td                       # 1 minute before to 30 after
    tdpass = q(live._x_url(["Lawrence"] + live._receiver("T.Lawrence pass short middle to Bri.Thomas for 12 yards, TOUCHDOWN."),
                           "JAX", "IND", "play", "2026-11-01T18:20:00Z", False))
    assert tdpass.startswith('("Lawrence" OR "Thomas")')                          # captions usually name the receiver
    fum = q(live._x_url(["Irving"], "TB", "ATL", "fumble", "2026-11-01T18:20:00Z", False))
    assert fum.startswith("(from:Buccaneers OR from:AtlantaFalcons) filter:videos")  # only the two teams' accounts:
    assert "from:NFL" not in fum and "Irving" not in fum                             # the NFL posts every game's turnovers
    inj = q(live._x_url(["Lamar Jackson"], "BAL", "BUF", "injury", "2026-11-01T18:26Z", True))
    assert '"Lamar Jackson" (injury' in inj and "from:" not in inj                          # any account
    assert "since_time:1793556660 until_time:1793560260" in inj                      # an estimated time gets a wider window


def test_projected_starters_and_unpriced_starter_price(monkeypatch):
    from types import SimpleNamespace
    from app import lineup, pickups
    qbs = {"a": 20, "b": 15, "c": 14, "d": 12, "e": 11, "f": 10, "g": 9}   # starters; "z" backs up "g"
    values = {"a": 9000, "b": 3000, "c": 1500, "d": 900, "e": 600, "f": 0, "g": 800, "z": 2000}
    db = {p: {"position": "QB"} for p in [*qbs, "z"]}
    proj = {p: {"stats": {"pts": v}, "team": f"T{p}"} for p, v in qbs.items()}
    proj["z"] = {"stats": {"pts": 3}, "team": "Tg"}
    lg = SimpleNamespace(season=2026, info={"scoring_settings": {"pts": 1}}, players_db=db,
                         player_asset=lambda p: {"value": values[p], "redraft": values[p] // 2})
    monkeypatch.setattr(lineup, "current_week", lambda lg: 9)
    monkeypatch.setattr(lineup, "projections", lambda season, week, ttl=0: proj)
    week, st = pickups.projected_starters(lg)
    assert week == 9 and "z" not in st and st["f"] == 10
    # f's five nearest priced starters: g (9), e (11), d (12), c (14), b (15); lower quartile = 2nd lowest.
    assert pickups.starter_price(lg, "f", st) == {"value": 800, "redraft": 400, "n": 5}


def test_starter_qb_claims_match_claim_week_or_next(monkeypatch):
    from types import SimpleNamespace
    from app import lineup, pickups
    db = {"q1": {"position": "QB"}, "q2": {"position": "QB"}, "q3": {"position": "QB"}, "s1": {"position": "QB"}}
    # q1 starts in week 4, q2 only in week 5 (named the starter a week later), q3 never.
    proj = {4: {"q1": 15, "s1": 20, "q3": 2}, 5: {"q2": 14, "s1": 3}}
    teams = {"q1": "A", "s1": "B", "q2": "B", "q3": "B"}
    monkeypatch.setattr(lineup, "current_week", lambda lg: 9)
    monkeypatch.setattr(lineup, "projections", lambda season, week, ttl=0: {
        p: {"stats": {"pts": v}, "team": teams[p]} for p, v in proj.get(week, {}).items()})
    lg = SimpleNamespace(season=2026, info={"scoring_settings": {"pts": 1}}, players_db=db)
    claim = lambda pid, bid, week=4, typ="claim": {"type": typ, "pos": "QB", "season": 2026, "week": week, "player_id": pid, "name": pid, "bid": bid}
    got = pickups.starter_qb_claims(lg, [claim("q1", 30), claim("q2", 12), claim("q3", 50), claim("q1", 9, typ="free_agent"), claim("q1", 7, week=None)])
    assert [c["bid"] for c in got] == [30, 12]
    assert pickups._bid_range([30, 12, 5, 40, 21], 25) == {"mid": 21, "lo": 12, "hi": 25, "n": 5}


def test_rising_free_agents():
    from app.pickups import rising
    row = lambda name, **a: {"asset": {"name": name, "value": 800, "sources": {}, "trend": None, "breakout": 0, "opp": None, "nfl_team": "MIA", **a}, "score": 0, "bid": {}}
    avail = [
        row("starter", est={"market": 237}, proj={"week": 10, "pts": 12.4}),
        row("climber", trend=300, sources={"fantasycalc": 900}),            # 600 -> 900: +50%
        row("noise", trend=700, sources={"fantasycalc": 709}),              # from ~0: ignored
        row("role", breakout=45, opp={"notes": [{"key": "rising", "text": "Role rising"}]}),
        row("weak role", breakout=20, opp={"notes": [{"key": "rising", "text": "Role rising"}]}),
    ]
    got = {r["asset"]["name"]: r["rising_why"] for r in rising(avail)}
    assert set(got) == {"starter", "climber", "role"}
    assert got["climber"] == ["Market value up 50% in the last 30 days"]
    assert "still priced as a backup" in got["starter"][0]


def test_player_game_log_ranks_and_byes(monkeypatch):
    from types import SimpleNamespace
    from app import opportunity, playerstats, sleeper
    db = {p: {"position": "WR", "team": t} for p, t in (("a", "A"), ("b", "B"), ("c", "C"))}
    box = lambda team, opp, pts, **st: {"team": team, "opp": opp, "date": None, "stats": {"gp": 1, "pts": pts, **st}}
    weeks = {1: {"a": box("A", "B", 10, off_snp=30, tm_off_snp=60, rec=3, rec_tgt=5, rec_yd=40), "b": box("B", "A", 20), "c": box("C", "D", 5)},
             2: {"b": box("B", "C", 8), "c": box("C", "B", 12)},                      # A on bye
             3: {"b": box("B", "A", 4), "c": box("C", "D", 6)}}                       # A played (B's opponent), "a" didn't
    monkeypatch.setattr(opportunity, "weeks_done", lambda season: [1, 2, 3])
    monkeypatch.setattr(sleeper, "nfl_state", lambda: {"season": "2026"})
    monkeypatch.setattr(playerstats, "week_stats", lambda season, week, ttl: weeks[week])
    monkeypatch.setattr(playerstats.lineup, "projections", lambda season, week, ttl=0: {"a": {"stats": {"pts": 12}}} if week == 1 else {})
    lg = SimpleNamespace(season=2026, info={"scoring_settings": {"pts": 1}}, players_db=db)
    S = playerstats.build(lg, 2026)
    P = playerstats.player(lg, "a", S)
    assert [g["status"] for g in P["games"]] == ["played", "bye", "out"]
    assert P["games"][0] | {"line": None} == {"week": 1, "status": "played", "opp": "B", "team": "A", "pts": 10, "proj": 12, "rank": 2,
                                               "line": None, "snap_pct": 50}
    # Season: b 32 (10.7 a game), c 23 (7.7), a 10 (10.0, and 1 game is half of 3 weeks, rounded down).
    assert (P["gp"], P["pts"], P["pts_rank"], P["ppg_rank"], P["top12"], P["beat_proj"], P["n_proj"]) == (1, 10, 3, 2, 1, 0, 1)
    assert P["line"] == "3/5 rec, 40 yds" and P["per_game"] == {"rec_tgt": 5, "rec": 3, "rec_yd": 40}


def test_planned_league_moves_rosters_and_redoes_needs():
    from types import SimpleNamespace
    from app import plan
    from app.league import League
    P = lambda pid, pos, v, rid: {"kind": "player", "id": pid, "name": pid, "pos": pos, "value": v, "redraft": v, "age": 25,
                                  "taxi": False, "ir": False, "roster_id": rid}
    teams = {1: {"roster_id": 1, "players": [P("q1", "QB", 6000, 1), P("r1", "RB", 2000, 1)], "picks": [], "w": 0.6},
             2: {"roster_id": 2, "players": [P("q2", "QB", 3000, 2), P("r2", "RB", 5000, 2)], "picks": [], "w": 0.6}}
    lg = SimpleNamespace(teams=teams, slots=["QB", "RB"], superflex=False, _needs_text=lambda t: League._needs_text(None, t))
    League._lineup(lg, teams[1]); League._lineup(lg, teams[2]); League._position_strength(lg)
    lg.me = teams[1]
    assert teams[1]["need_now"]["RB"] > 0 > teams[1]["need_now"]["QB"]
    own, assets = plan._ownership(lg)
    own[("player", "q1")], own[("player", "r2")] = 2, 1          # q1 for r2
    view = plan.Planned(lg, own, assets)
    assert sorted(a["id"] for a in view.me["players"]) == ["r1", "r2"]
    assert view.me["need_now"]["QB"] > 0 > view.me["need_now"]["RB"] and view.me["needs"] == ["QB"]
    assert next(a for a in view.teams[2]["players"] if a["id"] == "q1")["roster_id"] == 2
    # The real league is unchanged.
    assert [a["id"] for a in teams[1]["players"]] == ["q1", "r1"] and teams[1]["need_now"]["RB"] > 0
    assert assets[("player", "q1")]["roster_id"] == 1 and assets[("player", "r2")]["starter"]


def test_plan_overlaps_are_shared_sends_not_chains():
    from types import SimpleNamespace
    from app import plan
    P = lambda pid: {"kind": "player", "id": pid, "name": pid.upper()}
    lg = SimpleNamespace(teams={1: {"roster_id": 1, "players": [P("a"), P("b")], "picks": []},
                                2: {"roster_id": 2, "players": [P("c")], "picks": []},
                                3: {"roster_id": 3, "players": [P("d")], "picks": []}})
    ref = lambda *ids: [{"kind": "player", "id": i} for i in ids]
    trades = [{"b_rid": 2, "a_gives": ref("a"), "b_gives": ref("c")},   # a for c
              {"b_rid": 3, "a_gives": ref("a"), "b_gives": ref("d")},   # a again: an alternative
              {"b_rid": 3, "a_gives": ref("c", "b"), "b_gives": []}]    # sends on c: a chain, not an overlap
    assert plan._overlaps(lg, trades) == [(0, 1, ["A"])]


def test_typical_rookie_class_mix():
    from app import rookieclass
    # Two past 2-team classes (top 2 = 1st round, top 4 = rounds 1-2).
    pk = lambda cls, pos, v: {"cls": cls, "pos": pos, "value": v}
    picks = [pk(2020, "QB", 90), pk(2020, "WR", 80), pk(2020, "RB", 20), pk(2020, "RB", 10),
             pk(2021, "WR", 70), pk(2021, "WR", 60), pk(2021, "QB", 40), pk(2021, "TE", 30), pk(2021, "TE", 1)]
    t = rookieclass.typical({"picks": picks}, 2)
    assert t["classes"] == 2 and t["r1"] == {"QB": 0.5, "RB": 0, "WR": 1.5, "TE": 0}
    assert t["r12"] == {"QB": 1, "RB": 1, "WR": 1.5, "TE": 0.5}
    assert t["share"]["QB"] == round((90 / 200 + 40 / 200) * 100 / 2, 1)
    assert rookieclass.typical(None, 2) is None


def test_wrapped_best_lineup_and_leaders():
    from app import wrapped
    pool = [("q1", "QB", 20), ("q2", "QB", 18), ("r1", "RB", 15), ("r2", "RB", 12), ("w1", "WR", 9)]
    # QB and RB first, then the flex takes the best RB/WR left, the superflex the best of anyone left.
    assert wrapped._best_lineup(["QB", "RB", "FLEX", "SUPER_FLEX"], pool) == 20 + 15 + 12 + 18
    st = [{"manager": "a", "user_id": 1, "trades": 3}, {"manager": "b", "user_id": 2, "trades": 1}, {"manager": "c", "user_id": 3, "trades": 3}]
    assert wrapped._leader(st, "trades") == {"manager": "a", "user_id": 1, "n": 3, "tied": 2}
    assert wrapped._leader([], "trades") is None


def test_wrapped_butterfly_replays_the_season(monkeypatch):
    from app import records, wrapped
    # Four teams, two regular-season weeks, the top two meet in a one-week final (week 3).
    S = {"league": {"league_id": "L", "settings": {"playoff_teams": 2, "playoff_round_type": 0}}, "playoff_start": 3,
         "owners": {1: "a", 2: "b", 3: "c", 4: "d"}}
    monkeypatch.setattr(records, "winners_bracket", lambda lid, done: [{"m": 1, "r": 1, "p": 1, "t1": 1, "t2": 2, "w": 1, "l": 2}])
    g = lambda w, a, b, pa, pb: {"week": w, "playoffs": w >= 3, "a": a, "b": b, "pa": pa, "pb": pb}
    games = [g(1, "a", "b", 100, 90), g(1, "c", "d", 80, 79), g(2, "a", "c", 100, 95), g(2, "b", "d", 99, 98), g(3, "a", "b", 110, 100)]
    scores = {(x[k], x["week"]): x["p" + k] for x in games for k in "ab"} | {("c", 3): 130, ("d", 3): 50}
    standings = [{"user_id": u, "rank": i + 1} for i, u in enumerate("abcd")]
    # c lost week 2 by 5 with a 12-point WR on the bench behind a 5-point starter.
    detail = {("c", 2): ([("WR", "p1", 5.0)], [("p2", "WR", 12.0)])}
    out = wrapped._butterfly(S, games, scores, detail, standings, "a", nm=str.upper, pname=lambda p: p)
    assert len(out) == 1
    b = out[0]
    assert (b["user_id"], b["week"], b["swing"], b["new_champion_id"]) == ("c", 2, 7.0, "c")
    assert {(m["user_id"], m["from"], m["to"]) for m in b["moved"]} == {("c", None, 1), ("a", 1, 2), ("b", 2, None)}
    assert b["fate"]["opp_id"] == "c" and b["fate"]["round"] == "final"  # c beats a 130-110 in the final


def test_goal_plan_values_and_pools():
    from app import goalplan
    lg = _points_league()
    pick = {"kind": "pick", "id": "2027-1-1", "name": "2027 1st", "pos": "PICK", "season": 2027, "round": 1, "value": 5000}
    vet = _pl("1", "RB", 2000, redraft=6000)
    now = goalplan._Goal(lg, 0)
    assert now.pts(pick) == 0 and now.cands(pick) == []  # picks don't score this season
    assert abs(now.pts(vet) - 15) < 0.1 and now.worth(vet) == 2000  # win now: this season's production, today's value as roster value
    later = goalplan._Goal(lg, 1)
    assert later.pts(pick) > 0 and later.then(vet) < 2000  # a 2027 pick plays in 2027; values fade without an age curve
    later.set_scale([vet])
    assert later.lam > 0
    assert goalplan._mix([1, 2, 3, 4], [4, 3, 2, 1], 3) == [1, 4, 2]


def test_logged_offers_weigh_half_and_rejections_set_a_floor():
    from app import offers, tendencies
    a = lambda pos, v, age=25.0, kind="player": {"kind": kind, "pos": pos, "value": v, "redraft": v, "age": age}
    side = lambda recv, sent: {"received": recv, "sent": sent, "recv_value": sum(x["value"] for x in recv), "sent_value": sum(x["value"] for x in sent)}
    trade = ({"id": "t1"}, side([a("WR", 1000)], [a("RB", 1000)]), ["x"], 1.0)  # an even trade
    p0 = tendencies._profile([trade], "u", {}, "me", 2025, 2025, 2026)
    assert p0["value_edge"] == 0 and p0["n_offers"] == 0
    # An offer they sent, asking 20% in their favor, at half weight: edge = 0.5 * 0.2 / 1.5.
    offer = ({"id": "offer:1"}, side([a("WR", 1000)], [a("QB", 800)]), ["me"], offers.OFFER_WEIGHT)
    p1 = tendencies._profile([trade, offer], "u", {}, "me", 2025, 2025, 2026)
    assert p1["n_trades"] == 1 and p1["n_offers"] == 1 and abs(p1["value_edge"] - round(0.1 / 1.5, 3)) < 1e-9
    assert p1["partners"] == {"x": 1}  # offers aren't trades with you
    # They turned down a deal that gave them +10%: their edge moves toward 15%.
    p2 = tendencies._profile([trade], "u", {}, "me", 2025, 2025, 2026, floors=[{"date": "2026-08-01", "gain": 0.10}])
    assert p2["value_edge"] == round(0.15 * 0.5 / 1.5, 3) and p2["confidence"] > p0["confidence"]
    assert any("Turned down your offer on 2026-08-01" in n for n in p2["notes"])
    # How each offer counts.
    assert offers.counts({"sent_by": "them", "outcome": "pending"}) == "offer"
    assert offers.counts({"sent_by": "me", "outcome": "declined"}) == "floor"
    assert offers.counts({"sent_by": "me", "outcome": "pending"}) is None
    assert offers.counts({"sent_by": "them", "outcome": "accepted"}) is None


def test_old_dynastyprocess_files_dont_break_value_history(monkeypatch):
    from types import SimpleNamespace
    from app import history
    monkeypatch.setattr(history, "cached", lambda key, ttl, fetch, *a: fetch())
    files = {
        "2019": "﻿mergename,pos,team,age,dynoECR,dyno2QBECR\nPat Mahomes,QB,KC,23,1,1\n",       # rankings only
        "2020a": '"player","pos","value_1qb","value_2qb"\n"Patrick Mahomes","QB","9000","9500"\n',  # no fp_id yet
        "2021": '"player","pos","value_1qb","value_2qb","fp_id"\n"Patrick Mahomes","QB","9100","9600","17240"\n',
    }
    monkeypatch.setattr(history, "_http", SimpleNamespace(get=lambda url: SimpleNamespace(text=next(v for k, v in files.items() if f"/{k}/" in url))))
    assert history._snapshot("2019", True) == []
    assert history._snapshot("2020a", True) == [{"fp_id": None, "name": "Patrick Mahomes", "pos": "QB", "value": 9500.0}]
    assert history._snapshot("2021", False)[0]["fp_id"] == "17240"


def test_saved_leagues_keep_their_own_settings(tmp_path, monkeypatch):
    from app import config
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "CONFIG_PATH", tmp_path / "config.json")
    config.save({"league_id": "111", "username": "me", "my_strategy": "rebuild", "linked_league_ids": []})
    config.save({"league_id": "222", "username": "other", "my_strategy": "contend", "linked_league_ids": ["9"]})
    cfg = config.load()
    assert cfg["profiles"]["111"]["username"] == "me" and cfg["profiles"]["222"]["linked_league_ids"] == ["9"]
    # Switching back restores that league's own settings, untouched by the other.
    config.save(config.profile_settings("111"))
    cfg = config.load()
    assert (cfg["league_id"], cfg["username"], cfg["my_strategy"], cfg["linked_league_ids"]) == ("111", "me", "rebuild", [])
    assert cfg["profiles"]["222"]["username"] == "other"
    import pytest
    with pytest.raises(ValueError):
        config.remove_profile("111")  # the open league can't be forgotten
    config.remove_profile("222")
    assert set(config.load()["profiles"]) == {"111"}


def test_point_rate_is_value_lost_per_point():
    from types import SimpleNamespace
    from app import retro
    p = lambda pos, v, nxt, ppg: {"pos": pos, "value": v, "age_outlook": {"path": [{"typical": nxt}]},
                                  "opp": {"role": {"games": 8, "ppg": ppg}}}
    # 20 WRs that each lose 340 a year while scoring 10 a game (170 a season): 2.0 per point.
    wrs = [p("WR", 2000, 1660, 10.0) for _ in range(20)]
    few_qbs = [p("QB", 5000, 4000, 20.0) for _ in range(3)]  # too few to calibrate: the default rate
    lg = SimpleNamespace(teams={1: {"players": wrs + few_qbs}})
    rates = retro.point_rates(lg)
    assert rates["WR"] == 2.0 and rates["QB"] == retro.POINT_RATES["QB"]


def test_trades_sent_straight_back_are_undone():
    from app import retro
    t = lambda tid, ms, adds, drops: {"transaction_id": tid, "status_updated": ms, "adds": adds, "drops": drops, "draft_picks": []}
    day = 86400000
    trades = [t("a", 0, {"1": 3, "2": 3}, {"1": 5, "2": 5}),            # 3 gets two players from 5
              t("b", day // 100, {"1": 5, "2": 5}, {"1": 3, "2": 3}),   # minutes later, both go back
              t("c", 2 * day, {"9": 3}, {"9": 4}),                       # a real trade
              t("d", 40 * day, {"9": 4}, {"9": 3})]                      # sent back, but weeks later: a new deal
    out = retro._undone(trades)
    assert set(out) == {"a", "b"}


def test_trade_tree_follows_returns_and_draws_each_deal_once():
    from app import tradetree
    held = lambda now: {"status": "held", "terminal": now}
    A = lambda kind, aid, frm, now=100, ret=None, pick=None: {"kind": kind, "id": aid, "name": aid, "pos": "WR" if kind == "player" else "PICK",
                                                             "then": 100, "now": now, "points": 10, "ret": ret or held(now), "from": frm, "pick": pick}
    side = lambda rid, recv: {"roster_id": rid, "manager": f"m{rid}", "user_id": f"u{rid}", "received": recv}
    trades = [
        # 1. Team 1 trades star S to team 2 for two firsts.
        {"id": "t1", "date": "2024-01-01", "ts": 1, "season": "2024", "sides": [
            side(1, [A("pick", "2025-1-2", 2), A("pick", "2026-1-2", 2)]), side(2, [A("player", "S", 1)])]},
        # 2. Team 1 sends the 2025 first (drafted as player Y) to team 3 for Z.
        {"id": "t2", "date": "2024-06-01", "ts": 2, "season": "2024", "sides": [
            side(1, [A("player", "Z", 3)]), side(3, [A("player", "Y", 1)])]},
        # 3. Team 1 sends Z and the 2026 first, from different branches, together to team 4 for W.
        {"id": "t3", "date": "2025-01-01", "ts": 3, "season": "2025", "sides": [
            side(1, [A("player", "W", 4, now=900)]), side(4, [A("player", "Z", 1), A("pick", "2026-1-2", 1)])]},
    ]
    trades[0]["sides"][0]["received"][0]["pick"] = {"became_id": "Y"}
    T = tradetree.build({"trades": trades}, "t1")
    tree = T["sides"][0]["tree"]
    assert [d["id"] for d in tree["deals"]] == ["t2", "t3"] or [d["id"] for d in tree["deals"]] == ["t2"]
    # t3 is drawn exactly once, and the summary counts W once.
    def deals(h): return [d["id"] for d in h["deals"]] + [x for d in h["deals"] for x in deals(d["got"])]
    assert deals(tree).count("t3") == 1
    S = T["sides"][0]["summary"]
    assert [a["name"] for a in S["held"]] == ["W"] and S["held_value"] == 900


def test_draft_grades_are_vs_the_league_and_short_records_count_less():
    from app import drafts
    pk = lambda uid, rnd, dv, tr, pos="WR": {"draft_id": "d1", "kind": "rookie", "round": rnd, "user_id": uid, "drafter": uid, "pos": pos,
                                             "draft_value": dv, "total_return": tr, "points": 0.0, "name": f"{uid}{rnd}{tr}", "pick_no": 1, "draft": "2026 Rookie draft"}
    # Round 1 returned 80% on average: a pick that returned 100% beat the league by 20% of its value.
    picks = [pk("a", 1, 1000, 1000), pk("b", 1, 1000, 600)]
    drafts._grade(picks)
    assert [p["vs_league"] for p in picks] == [200, -200]
    # A short great record vs. a long good one: the long record ranks first.
    many = [pk("long", 2, 1000, 1150) for _ in range(30)] + [pk("short", 2, 1000, 1400) for _ in range(3)] + [pk("x", 2, 1000, 900) for _ in range(30)]
    drafts._grade(many)
    out = drafts.drafters(many, {"long", "short", "x"})
    assert set(out) == {"rookie", "startup"}  # graded apart; no combined view
    ranks = {r["user_id"]: r["rank"] for r in out["rookie"]}
    assert ranks["long"] == 1 and ranks["short"] == 2
    # Letter grades from the shrunk score: a short record drifts toward a C.
    assert [drafts.letter(x) for x in (8, 4, 0, -5, -9, None)] == ["A", "B", "C", "D", "F", None]


def test_todo_checks_are_per_league_and_old_ones_drop(tmp_path, monkeypatch):
    import datetime as dt
    import json
    from app import store
    monkeypatch.setattr(store, "DATA_DIR", tmp_path)
    today = dt.date.today().isoformat()
    assert store.set_todo("A", "fa:2026w11:123", True) == {"fa:2026w11:123": today}
    assert store.load("B")["todo_done"] == {}                  # another league's list is untouched
    p = store.path("A")
    data = json.loads(p.read_text(encoding="utf-8"))
    data["todo_done"]["cal:2025-01-01:x"] = "2025-01-01"        # a tick from long ago
    p.write_text(json.dumps(data), encoding="utf-8")
    assert store.set_todo("A", "trade:2026w11", True) == {"fa:2026w11:123": today, "trade:2026w11": today}
    assert store.set_todo("A", "fa:2026w11:123", False) == {"trade:2026w11": today}


def test_hover_card_seasons_and_recent_weeks(monkeypatch):
    from types import SimpleNamespace
    from app import opportunity, playerstats, sleeper
    db = {p: {"position": "WR"} for p in "abcd"}
    box = lambda team, opp, pts: {"team": team, "opp": opp, "date": None, "stats": {"gp": 1, "pts": pts}}
    weeks = {1: {"a": box("A", "B", 10), "b": box("B", "A", 20)}, 2: {"b": box("B", "C", 8)}, 3: {"a": box("A", "C", 7), "b": box("B", "A", 4)}}
    monkeypatch.setattr(opportunity, "weeks_done", lambda season: [1, 2, 3] if season == 2026 else list(range(1, 19)))
    monkeypatch.setattr(sleeper, "nfl_state", lambda: {"season": "2026"})
    monkeypatch.setattr(playerstats, "week_stats", lambda season, week, ttl: weeks[week])
    monkeypatch.setattr(playerstats.lineup, "projections", lambda season, week, ttl=0: {})
    # Whole-season totals: "a" missed 2025 and played ten games in 2024; "c" played four games in 2025.
    tot = {2025: {"b": {"team": "B", "stats": {"gp": 17, "pts": 170}}, "c": {"team": "C", "stats": {"gp": 4, "pts": 60}}},
           2024: {"a": {"team": "A", "stats": {"gp": 10, "pts": 150, "rec": 50, "rec_tgt": 70, "rec_yd": 600}}, "b": {"team": "B", "stats": {"gp": 17, "pts": 170}}}}
    monkeypatch.setattr(playerstats, "season_totals", lambda season: tot[season])
    lg = SimpleNamespace(season=2026, info={"scoring_settings": {"pts": 1}}, players_db=db)
    S = playerstats.build(lg, 2026)
    past = [(yr, playerstats.seasons(lg, yr)) for yr in (2025, 2024)]
    # 2025: c scored less than b, and four games is short of half the season, so c gets no per-game rank.
    assert (past[0][1]["b"]["pts_rank"], past[0][1]["c"]["pts_rank"], past[0][1]["b"]["ppg_rank"]) == (1, 2, 1)
    assert "ppg_rank" not in past[0][1]["c"]

    A = playerstats.card(lg, "a", S, past)
    assert [(g["week"], g["status"], g["pts"]) for g in A["recent"]] == [(3, "played", 7), (2, "bye", None), (1, "played", 10)]
    s26, s25, s24 = A["seasons"]
    assert (s26["season"], s26["gp"], s26["pts"], s26["in_progress"]) == (2026, 2, 17, True)
    assert s25 == {"season": 2025, "gp": 0}                     # a missed season after his first one stays
    assert (s24["gp"], s24["pts"], s24["ppg"], s24["pts_rank"], s24["ppg_rank"], s24["line"]) == (10, 150, 15.0, 2, 1, "50/70 rec, 600 yds")
    assert [s["season"] for s in playerstats.card(lg, "c", S, past)["seasons"]] == [2026, 2025]   # 2024 was before his first game
    assert playerstats.card(lg, "d", S, past)["seasons"] == []                                     # no NFL games at all


def test_contract_view_free_agency_cap_table_and_deals():
    from app.opportunity import contract_view
    row = lambda cap, pro, gtd: {"cap": cap, "base": 0.0, "pro": pro, "gtd": gtd}
    seasons = {"2024": row(1.0, 0.2, 0.0), "2025": row(1.1, 0.2, 0.0), "2026": row(1.2, 0.2, 0.5), "2027": row(1.3, 0.2, 0.0), "2028": row(5.0, 0.0, 0.0)}
    deal = lambda typ, signed, yrs, **kw: {"apy": 1.2, "gtd": 0.7, "seasons": {}, "history": [{"type": typ, "signed": signed, "yrs": yrs, "team": "Bucs"}], **kw}
    # A fourth-round rookie in his third season: through 2027, then unrestricted.
    V = contract_view(deal("Drafted", 2024, 4, draft_year=2024, draft_round=4, draft_overall=125, seasons=seasons), 2026, 2, {"leave_p": 0.06})
    assert (V["end"], V["left"], V["status"]["kind"], V["status"]["year"], V["deal"]) == (2027, 2, "ufa", 2028, "Rookie deal")
    # The cap table runs from this season to the end of the deal (2028 is past it); this season's release
    # decision has passed, and cutting him before 2027 leaves 0.2 of bonus and saves 1.1.
    assert [(r["season"], r["dead"], r["save"]) for r in V["cap"]] == [(2026, None, None), (2027, 0.2, 1.1)]
    # A first-round rookie deal ends in a fifth-year team option.
    assert contract_view(deal("Drafted", 2025, 4, draft_round=1), 2026, 1, None)["status"]["kind"] == "option"
    # Undrafted: three NFL seasons when it ends means restricted; two means exclusive rights.
    assert contract_view(deal("UDFA", 2024, 3), 2026, 2, None)["status"]["kind"] == "rfa"
    assert contract_view(deal("ERFA", 2026, 1), 2026, 1, None)["status"]["kind"] == "erfa"
    old = contract_view(deal("UFA", 2022, 3), 2026, 6, None)
    assert (old["status"]["kind"], old["left"]) == ("expired", 0)
    # A multi-year "Franchise" contract is the long-term deal after the tag; an extension adds years after the old deal.
    tagged = {"apy": 52.0, "gtd": 135.0, "seasons": {}, "history": [{"type": "Drafted", "signed": 2018, "yrs": 4, "team": "Ravens"},
              {"type": "Franchise", "signed": 2023, "yrs": 1, "team": "Ravens"}, {"type": "Franchise", "signed": 2023, "yrs": 5, "team": "Ravens"}]}
    T = contract_view(tagged, 2026, 8, None)
    assert (T["deal"], T["end"]) == ("Long-term deal after the franchise tag", 2027)
    assert [(h["deal"], h["current"]) for h in T["history"]] == [("Rookie deal", False), ("Franchise tag", False), ("Long-term deal after the franchise tag", True)]
    assert contract_view(deal("Extension", 2025, 4), 2026, 5, None)["end"] == 2029


def test_recap_trade_assets_for_the_trade_graphic():
    from app.recap import _trade_asset
    name = {3: "MattOutten"}.get
    p = _trade_asset({"kind": "pick", "id": "2027-2-3", "name": "2027 Round 2 pick", "pos": "PICK", "value": 1333.4,
                      "season": 2027, "round": 2, "orig_roster_id": 3, "drafted": None}, name)
    assert p["label"] == "2027 2nd" and p["orig"] == "MattOutten" and p["became"] is None and p["value"] == 1333
    used = _trade_asset({"kind": "pick", "id": "2026-1-3", "name": "2026 Round 1 pick → Fernando Mendoza", "pos": "PICK", "value": 5000,
                         "season": 2026, "round": 1, "orig_roster_id": 3, "drafted": "1234"}, name)
    assert used["label"] == "2026 1st" and used["became"] == "Fernando Mendoza" and used["became_id"] == "1234"
    assert _trade_asset({"kind": "pick", "id": "x", "name": "2028 Round 4 pick", "pos": "PICK", "value": 10, "season": 2028, "round": 4,
                         "orig_roster_id": 9, "drafted": None}, name)["label"] == "2028 4th"
    pl = _trade_asset({"kind": "player", "id": "5872", "name": "Deebo Samuel Sr.", "pos": "WR", "value": 2100.6}, name)
    assert pl == {"kind": "player", "id": "5872", "name": "Deebo Samuel Sr.", "pos": "WR", "value": 2101}


def test_share_snapshot_file_names():
    """The snapshot's file for each API address (static/app.js's staticKey must agree)."""
    from app.share import key
    assert key("/api/overview") == "overview"
    assert key("/api/recap?week=3") == "recap_week-3"
    assert key("/api/player/4046/stats") == "player.4046.stats"
    assert key("/api/trade-tree/1428935485501235200") == "trade-tree.1428935485501235200"
    assert key("/api/wrapped/2025") == "wrapped.2025"
    assert key("/api/scout?b=3&a=8") == key("/api/scout?a=8&b=3") == "scout_a-8_b-3"


def test_share_working_copy_leaves_private_data_behind(tmp_path):
    """The snapshot is built from a copy of data/ with the cache and league settings only: no notes,
    overrides, offers or plans, other leagues' settings dropped, and (by default) nobody as "you"."""
    import json
    import shutil
    from app.share import _working_copy
    src = tmp_path / "data"
    (src / "cache").mkdir(parents=True)
    (src / "cache" / "x.json").write_text("{}")
    lg = src / "leagues" / "123"
    lg.mkdir(parents=True)
    (lg / "user.json").write_text(json.dumps({"player_notes": {"1": "secret"}}))
    (lg / "offers.json").write_text("[]")
    cfg = {"league_id": "123", "username": "me", "my_strategy": "rebuild",
           "profiles": {"123": {"name": "L", "username": "me"}, "456": {"name": "Other"}}}
    (src / "config.json").write_text(json.dumps(cfg))
    for as_me in (False, True):
        work = _working_copy(src, as_me)
        try:
            assert (work / "cache" / "x.json").exists() and not (work / "leagues").exists()
            c = json.loads((work / "config.json").read_text())
            assert c["profiles"] == {"123": {"name": "L"}} and c["auto_refresh_minutes"] == 0
            assert (c["username"] == "me") is as_me
        finally:
            shutil.rmtree(work)
