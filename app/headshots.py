"""Player photos: Sleeper's headshot for each player, kept on disk so pages load them from this
server (fast, and they still show when the internet is down).

A photo is downloaded the first time a page asks for it and refreshed after REFRESH days. Sleeper
answers 403 for a player it has no photo for; that's remembered for MISSING days so pages don't
keep asking (they show the player's initials instead). If Sleeper can't be reached, the photo on
disk, if any, is served as it is.
"""
from __future__ import annotations

import os
import threading
import time
from pathlib import Path

import httpx

from .config import CACHE_DIR

URL = "https://sleepercdn.com/content/nfl/players/thumb/{}.jpg"
DIR = CACHE_DIR / "headshots"
REFRESH = 60 * 86400
MISSING = 7 * 86400
_client = httpx.Client(timeout=8, headers={"User-Agent": "front-office/1.0"}, follow_redirects=True)


def path(pid: str, get=None) -> Path | None:
    """The photo file for a Sleeper player id (downloading it if needed), or None if there's none.
    get: the HTTP GET to use (tests)."""
    if not pid.isdigit() or len(pid) > 12:
        return None
    photo, none = DIR / f"{pid}.jpg", DIR / f"{pid}.none"
    now = time.time()
    stale = not photo.exists() or now - photo.stat().st_mtime > REFRESH
    known_missing = none.exists() and now - none.stat().st_mtime < MISSING
    if stale and not known_missing:
        try:
            r = (get or _client.get)(URL.format(pid))
            DIR.mkdir(parents=True, exist_ok=True)
            if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/") and r.content:
                tmp = DIR / f"{pid}.{threading.get_ident()}.tmp"
                tmp.write_bytes(r.content)
                os.replace(tmp, photo)
                none.unlink(missing_ok=True)
            elif r.status_code in (403, 404):
                none.touch()
        except (httpx.HTTPError, OSError):
            pass  # offline, or the disk hiccuped: serve what's there
    return photo if photo.exists() else None
