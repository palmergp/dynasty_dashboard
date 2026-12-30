#!/usr/bin/env bash
# Builds a read-only copy of Front Office in site/ that needs no server, to publish for friends
# (macOS / Linux). Options are passed on: --as-me, --tools, --no-photos, --out DIR.
# --preview opens the result at http://127.0.0.1:8010 afterwards. See "Share a snapshot" in the README.
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
    python3 -m venv .venv
fi
.venv/bin/python -m pip install --quiet --disable-pip-version-check -r requirements.txt
preview=0 out=site args=()
while [ $# -gt 0 ]; do
    case "$1" in
        --preview) preview=1 ;;
        --out) out="$2"; args+=(--out "$2"); shift ;;
        *) args+=("$1") ;;
    esac
    shift
done
.venv/bin/python -m app.share ${args[@]+"${args[@]}"}
if [ "$preview" = 1 ]; then
    (sleep 1; open http://127.0.0.1:8010 2>/dev/null || xdg-open http://127.0.0.1:8010 2>/dev/null || true) &
    exec .venv/bin/python -m http.server 8010 --bind 127.0.0.1 --directory "$out"
fi
