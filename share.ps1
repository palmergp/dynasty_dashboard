# Builds a read-only copy of Front Office in site\ that needs no server, to publish for friends.
# It leaves out your notes, overrides, offers and plans, and the pages built around your team.
#   -AsMe      keep your team highlighted as "you" (default: a neutral view of the league)
#   -Tools     also share breakouts, buy low and second half
#   -NoPhotos  leave out player photos (initials instead)
#   -Out dir   write somewhere other than site\
#   -Preview   open the result here afterwards, at http://127.0.0.1:8010 (Ctrl+C stops it)
# Then upload the folder: see "Share a snapshot" in the README.
param([switch]$AsMe, [switch]$Tools, [switch]$NoPhotos, [string]$Out = "site", [switch]$Preview)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    python -m venv .venv
}
.\.venv\Scripts\python.exe -m pip install --quiet --disable-pip-version-check -r requirements.txt
$a = @("-m", "app.share", "--out", $Out)
if ($AsMe) { $a += "--as-me" }
if ($Tools) { $a += "--tools" }
if ($NoPhotos) { $a += "--no-photos" }
.\.venv\Scripts\python.exe @a
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if ($Preview) {
    Start-Process "http://127.0.0.1:8010"
    .\.venv\Scripts\python.exe -m http.server 8010 --bind 127.0.0.1 --directory $Out
}
