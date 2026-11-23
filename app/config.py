"""App configuration, persisted to data/config.json so it can be edited from the UI."""
from __future__ import annotations

import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# DTH_DATA_DIR points the app at another data folder (the smoke tests use a copy).
DATA_DIR = Path(os.environ.get("DTH_DATA_DIR") or ROOT / "data")
CACHE_DIR = DATA_DIR / "cache"
CONFIG_PATH = DATA_DIR / "config.json"

DEFAULTS = {
    "league_id": "1327705946058686464",
    "username": "gpalmer",
    # Older leagues to include as history when the league was restarted (e.g. to expand)
    # and Sleeper doesn't link the seasons. Any season of the old league works.
    "linked_league_ids": [],
    # "auto" lets the model decide; "rebuild" / "contend" forces a strategy for my team.
    "my_strategy": "rebuild",
    # Relative weights for each value source; sources missing a player are skipped.
    "source_weights": {"fantasycalc": 1.0, "ktc": 1.0, "dynastyprocess": 1.0},
    # Exponent for package valuation: (sum v^p)^(1/p). Higher = stronger stud premium.
    "consolidation_exponent": 1.35,
    # Minimum market value for an asset to be offered/requested in generated trades.
    "suggestion_min_value": 800,
    # Rebuild the league in the background this often so live data stays fresh (0 = off).
    "auto_refresh_minutes": 15,
    # Per-league settings, remembered so switching back to a league restores them:
    # league_id -> {"name", "username", "my_strategy", "linked_league_ids"}.
    "profiles": {},
}
PROFILE_KEYS = ("username", "my_strategy", "linked_league_ids")


def load() -> dict:
    cfg = json.loads(json.dumps(DEFAULTS))
    if CONFIG_PATH.exists():
        saved = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        for k, v in saved.items():
            if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                cfg[k].update(v)
            else:
                cfg[k] = v
    return cfg


def merged(updates: dict) -> dict:
    """The current config with updates applied, without saving."""
    cfg = load()
    for k, v in updates.items():
        if k not in DEFAULTS:
            continue
        if isinstance(v, dict) and isinstance(cfg.get(k), dict):
            cfg[k].update(v)
        else:
            cfg[k] = v
    return cfg


def profile_settings(league_id: str) -> dict:
    """A saved league's own settings, ready to merge into the config when switching to it."""
    prof = load()["profiles"].get(str(league_id))
    if prof is None:
        raise KeyError(league_id)
    return {"league_id": str(league_id), **{k: prof[k] for k in PROFILE_KEYS if k in prof}}


def remove_profile(league_id: str) -> dict:
    """Forget a saved league (not the open one). Its notes and offer log stay in
    data/leagues/<id>, so adding it again brings them back."""
    cfg = load()
    if str(league_id) == str(cfg["league_id"]):
        raise ValueError("That's the league you have open; switch to another one first.")
    if cfg["profiles"].pop(str(league_id), None) is None:
        raise KeyError(league_id)
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    return cfg


def save(updates: dict) -> dict:
    cfg = merged(updates)
    prof = cfg["profiles"].setdefault(str(cfg["league_id"]), {})
    prof.update({k: cfg[k] for k in PROFILE_KEYS})
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    return cfg
