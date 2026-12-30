# Front Office

<img src="static/logo.svg" width="96" alt="Front Office logo">

A local web app for running a Sleeper dynasty team. It pulls your league from the Sleeper API, blends dynasty values from three sources, works out each team's contention window and needs, profiles each manager's trade tendencies, and suggests trades tailored to every partner. It also sets your weekly lineup, follows your matchup live with big-play highlights, runs your rookie draft, plans the offseason, and grades its own past advice.

## Getting started

### 1. Install Python
You need **Python 3.10 or newer** (developed on 3.12) and an internet connection.
- **Windows:** install from [python.org](https://www.python.org/downloads/). On the first installer screen, check **"Add python.exe to PATH"**. In a new terminal, `python --version` should print 3.10 or higher. If it opens the Microsoft Store instead, turn off the `python.exe` "App execution alias" in Windows Settings.
- **macOS:** install from python.org or with `brew install python`. Check with `python3 --version`.
- **Linux:** use your package manager. On Debian/Ubuntu you also need `python3-venv`.

### 2. Get the code
Either clone it with git:
```
git clone https://github.com/palmergp/dynasty_dashboard.git
cd dynasty_dashboard
```
or download the ZIP from GitHub (**Code › Download ZIP**), unzip it, and open a terminal in that folder.

### 3. Start the app
**Windows (PowerShell):**
```powershell
.\run.ps1
```
If PowerShell says *running scripts is disabled on this system*, run it once like this instead:
```powershell
powershell -ExecutionPolicy Bypass -File .\run.ps1
```
If you downloaded the ZIP, you can also run `Unblock-File .\run.ps1` once.

**macOS / Linux:**
```bash
chmod +x run.sh   # first time only
./run.sh
```

The first run creates a virtual environment in `.venv` and installs the requirements, which takes a minute or two. It then starts the server at http://127.0.0.1:8000 and opens your browser. Leave the terminal open while you use the app, and press Ctrl+C to stop it.

### Using it on your phone
The app also listens on your local network, so a phone on the same Wi-Fi can open it. The terminal prints the address (like `http://192.168.1.20:8000`), and **Settings › Open on your phone** shows it with a QR code to scan. The computer has to stay awake with the app running.
- **Windows:** the first time, Windows Firewall may ask whether to allow Python; allow it on **private** networks. If phones can't connect, check that your home Wi-Fi is set to **Private** (Settings › Network & internet › Wi-Fi › your network). On a Public network the firewall blocks it, which is what you want at a coffee shop.
- **Home screen:** in your phone's browser, use *Add to Home Screen* (Safari's share menu, or Chrome's menu) to get an app icon. On iPhone it then opens full screen like an app. (Chrome on Android only opens it full screen on https sites, so there it opens as a browser tab.)
- Anyone on the same Wi-Fi can open the app (and change its settings), so on networks you don't trust start it with `.\run.ps1 -LocalOnly` (macOS/Linux: `./run.sh --local-only`).
- **For friends elsewhere:** publish a read-only copy instead. See [Share a snapshot](#share-a-snapshot).

### 4. Point it at your league
The app starts on the author's league. Go to **Settings**, click **+ Add a league**, enter your league ID and click **Look up**. Pick which team is yours, choose your strategy (rebuild / contend / auto) and click **Add and open**.

- **More than one league:** every league you add is saved with its own team, strategy, notes and offer log. Use **Switch league** in Settings to move between them, and **Forget** to drop one from the list (its notes and offer log are kept, so adding it again brings them back). Adding or switching never changes another league's settings.
- **League ID:** open your league at [sleeper.com](https://sleeper.com). The long number in the address bar (`sleeper.com/leagues/<league id>/...`) is the ID. 
- **Restarted leagues:** if your league was restarted (for example, to add teams), also add the old league's ID under **Linked older league IDs**. See [Restarted leagues](#restarted-leagues-linked-history).

The first load of a league takes a minute or more while it downloads rosters, every season's transactions, values, weekly stats, contracts and the value history. After that everything is cached and pages load quickly. **Refresh** in Settings re-downloads the live data.

### Staying up to date
While the app is running, it rebuilds in the background every 15 minutes (`auto_refresh_minutes` in `data/config.json`; 0 turns it off). Live Sleeper data is re-downloaded once it's 15 minutes old, values every 12 hours. The header shows when the data was last updated. When newer data arrives, a **New data · refresh** button appears, so the page you're on never reloads under you.

### Updating
Run `git pull` (or download a fresh ZIP), then start the app again as usual. The run scripts install any new requirements. Your settings, notes and cache in `data/` are kept.

### Troubleshooting
- **Port 8000 is already in use:** stop the other server, or run `.venv\Scripts\python -m uvicorn app.main:app --port 8001` (macOS/Linux: `.venv/bin/python ...`) and open http://127.0.0.1:8001.
- **A page shows an error after changing leagues:** check the league ID and username in Settings, then click Refresh.
- **Starting over:** delete the `data/` folder to clear settings and cache.
- **Tests:** `.venv\Scripts\python -m pytest` (macOS/Linux: `.venv/bin/python -m pytest`) runs the fast unit tests.
- **Smoke test:** this starts the app on a *copy* of your `data/` folder and loads every page in headless Edge or Chrome. Each page has to render its content with no JavaScript errors, and every API endpoint has to respond. It takes about a minute with a warm cache. Run it with `$env:SMOKE=1; .\.venv\Scripts\python -m pytest tests\test_smoke.py` (macOS/Linux: `SMOKE=1 .venv/bin/python -m pytest tests/test_smoke.py`).

## Pages

The app has six sections along the top (a tab bar at the bottom on phones and tablets): **Home**, **Trade**, **Players**, **Draft**, **League** and **History**. Each section's tabs sit underneath, and a tab that holds several related views shows them as pills at the top of the page (Trade › Find has *Best partners*, *Sell before the deadline*, *Buy low*, *Breakouts* and *Second half*). Pages inside a tab, like a player, a manager or a trade tree, show breadcrumbs back to where they live. A section remembers the page you were last on, and a tab the view.

**Finding things:** press <kbd>/</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>⌘</kbd> <kbd>K</kbd> on a Mac) anywhere, or click the search box at the top, to search every player in the league (rostered or free agent), every manager, every page and a few actions (refresh the data, switch league, light or dark mode). Type a player's name and the first result opens his page, with *Trade for him* (or *Shop him*, if he's yours) right under it; a manager gets *Trade with* and their trading and drafting pages; "2027 1st" finds picks. Recent picks show when the box is empty.

**Player cards:** rest the mouse on any player's name for a moment and a card pops up with his team, age, value, whose roster he's on and how long he's signed, his last five weeks (opponent, points, his finish at his position that week, and the box score) and his last three seasons (games, points, per game, where he finished at his position, and the season's box-score totals), all in your league's scoring. Move onto the card to read it; it closes when you move away, scroll or press <kbd>Esc</kbd>. Click the name for his full page. On a phone or tablet a tap opens the page instead.

**Look and feel:** light or dark follows your device until you pick one with the moon/sun button at the top (or Settings › Appearance). Long page introductions fold to two lines with *More about this page*. Every card with a heading folds: click its arrow (or its title) to leave just the header. What you fold or open is remembered for that page in this browser, and some pages start with their reference cards folded (charts, model checks, league-wide lists) so the answers come first. Folding one of two cards side by side saves no room, so a card folded only by default opens when the card beside it is open (and opening one of a folded pair opens both); on phones, where every card has its own row, the defaults hold. Cards you fold yourself stay folded. Tables longer than 30 rows show their top 25 with *Show all N rows*; sorting still sorts all of them. The longest pages (Record book, Wrapped, Drafts, the recap, Draft prep, the deadline list, Hit rates, Rankings) list their cards as jump links under *On this page*. Settings is the icon at the top right. Page addresses from before the redesign still work and land on the tab they now belong to.

**Home**

| Page | What it's for |
|---|---|
| **This week › Overview** | **Do this next**: the few things worth doing now, worked out from the rest of the app and ranked by how soon they matter (sell before the trade deadline and to whom, lineup changes to make in Sleeper, a free agent who just had a starter-level week and is still there, the best free-agent add and bid, a player rising on waivers, injury news since your last visit, what's coming up on the calendar, and after the season the next steps on the offseason checklist), each with a button to the page that handles it (the deadline item also has *Open the deal*, which loads the suggested ask into the evaluator). Using an item's button checks it off, or tick its circle when you've handled it some other way: it moves to a *Done* list at the bottom (tick it again to put it back). Ticks are saved by the app, so they show on your phone too, and they last until the advice changes: a new week, a different player, new news, or the final week before the deadline. Beside it: this week's matchup (live score, projection and win chance), your season (record, playoff odds, projected draft slot, rookie drafting grade) and the next dates on the calendar. Above it, your window and ranks (franchise, contend, win-now, dynasty, picks, roster age). Below: *Since your last visit*: value moves and injury changes on your roster, trades and notable adds, newly available players and new breakout flags, with a *Mark all as seen* button. *Free agents & breakout targets*: free agents rising on waivers (projected starters still priced as backups, a 30-day market climb of 25%+, or a growing role) with the reason and a bid, the best adds for you, and players on other rosters about to break out. Also your sell candidates and positional outlook, and a league table of every team's window, strength, picks, needs and tendency tags (folded until you open it). |
| **This week › Live matchup** | Your matchup (or any team's, any week) as it happens: both lineups with points (hover a score for how it adds up in your scoring) and each player's stat line, his game clock and whether his team has the ball, a live win chance, and every big play by anyone on either roster (touchdowns, turnovers, 20+ yard plays, 5+ point plays) with its fantasy points, plus in-game injuries (hurt on a play, ruled out or questionable to return). Flip through the plays, and open *Find clip on X* (video posts about that play from the NFL's and the teams' official accounts, posted within 30 minutes of it) or the game's highlights on YouTube. Refreshes every 30 seconds while games are on, with a pop-up for each new big play. |
| **This week › Lineup** | Start/sit for this week (any team): the lineup with the best chance to win, the changes to make in Sleeper, each player's projection and likely range, coin-flip decisions, injured or bye-week starters, free agents who'd start, and the opponent's best lineup. |
| **This week › Calendar** | Your league's key dates through next year's rookie draft (trade deadline, playoffs, NFL draft, roster cuts, rookie draft) and the months picks and players usually peak or bottom out in value, each with what to do then. |
| **Offseason › Checklist** | A checklist from the championship to next season, in order, with the players and picks each step is about: sell players at their winter high or before the age curve bites, decide on expiring contracts before free agency, sell picks in overpriced slots before the NFL draft, clear roster spots and trade for other teams' cut candidates before the rookie draft, and buy while values are low in summer. Tick items off as you go (saved in your browser). |
| **Offseason › Roster room** | Next offseason's roster crunch: incoming rookies, who stays on, moves to or ages off the taxi squad, how many players you'll have to cut and in what order (trade the ones with value first), and every other team's crunch, with the best players likely to be cut elsewhere. |

**Trade**

| Page | What it's for |
|---|---|
| **Find › Best partners** | Teams ranked by fit down the side (a row of pills on phones); pick one to see why they fit and their 3 suggested packages. Each package shows market fairness, your team-context gain, their acceptance likelihood, and the reasons behind it. |
| **Find › Sell before the deadline** | Your players worth selling before the trade deadline (countdown included): who values them most among likely playoff teams, what they're expected to lose in a year, and a ready-made asking price from each of the two best buyers that works for both sides and, when possible, doesn't weaken the buyer's lineup this season (shown in points per week). Also when players are usually worth the most by month, position and age. Also an out-of-sample check of how the sell verdicts have held up. |
| **Find › Buy low** | Players whose value dropped 15%+ from their 4-month high while their role held (price dips, scoring slumps, injury dips), split into trade targets, free agents and your own players not to sell low. Also a check of how past price dips turned out. |
| **Find › Breakouts** | Players whose role is likely to grow before the market prices it in: free agents, trade targets on other rosters (with a "Trade for" button) or your own. Includes a breakout-vs-value map, the breakout board, the contract-year-backup watchlist (the Isaiah Likely pattern), depth-chart shake-ups for next season (who moves up if a starter leaves), and a backtest of how last season's flags did. |
| **Find › Second half** | For any team: win-now trade targets (players on other rosters who'd add the most to its best lineup for the rest of the season and the fantasy playoffs, the biggest upgrades and the best value per dynasty point, sellers marked), the contenders who'd gain most from each of its players, each player's outlook from here vs. his pace so far, and league-wide risers and fallers. |
| **Evaluate** | Build any trade between two teams by clicking assets. *Scouting* sums up Team B: window, record, ranks and playoff odds; what they need now and later and where they're deep; their trade habits and your notes on them; and the calculator their past trades lean toward (KTC or DynastyProcess). With a lean, it lists your assets that calculator rates above the consensus (offer these) and theirs it rates below (ask for these), and tags them in the pickers. *Make it work for both sides* suggests the smallest changes (ask for more, keep a piece, swap one) that make the deal good for Team A and acceptable to Team B. *Season impact* shows both teams' playoff odds, title odds and projected draft slot with and without the trade. *Message to send* writes a short note for Team B on why the deal helps them. *Add to trade plan* queues the trade on Plan. Shows the market verdict, a per-source breakdown, and for each side: context value, lineup impact, age change, pick capital, roster cuts and acceptance. "Suggest trades with Team B" generates packages for one partner. |
| **Plan** | Several of your trades together, in order: conflicts (an asset traded twice, roster overflow, too few QBs), and the combined effect on market value, this season's playoff odds and your own 1st's slot, your rebuild timeline ranks, position values, age, pick capital and next offseason's cuts. *Overlapping trades*: when two trades both send out (or both bring in) the same player or pick, it runs the plan with each one and not the other and compares them side by side (your gain, market, acceptance, expected gain, rebuild ranks, playoff odds, cuts). It recommends the one with the higher expected gain (team-context gain x acceptance), says why, lists what favors the other, and *Keep* removes the loser. *Next trades* suggests trades that build on the plan: the Best partners model run on everyone's rosters as the plan leaves them (lineups, needs and surpluses redone; values, tendencies and windows as today), leaving out players and picks the plan already moves. *Add to plan* appends one. The plan is saved on the server, so every device sees the same one. A trade checks itself off when its players and picks move the way it says (*Plan progress* lists what's done); a trade whose players or picks have gone elsewhere is flagged with why, and *Rebuild the plan from trade N* keeps the trades before it and finds new ones. *They said no* logs the trade as a declined offer (the manager's trade profile learns from it), takes it out of the plan and offers to rebuild the rest without it. Home's *Do this next* shows the plan's next step. *Propose a plan*: pick a goal (win now, compete in one, two or three years, or raise your franchise score) and get a few trades built around it, each the best expected gain toward your projected lineup's points per week in that year (with some weight on what your roster is worth today) that the partner would plausibly accept, chosen one at a time on the league as the earlier ones leave it; when two are close, the one that raises your playoff odds more. Your settings steer it: how many trades (1–6), how much franchise score it may spend (0–15 points, 5 by default), players and picks to *keep* (never traded) or *sell* (moved first when a partner would likely accept), managers to *skip*, and *Look ahead* (slower: tries chains of trades and keeps the finished plan with the best playoff odds). A plan never leaves you fewer starting-caliber QBs that year than you need (two in superflex); selling one and drafting his replacement counts only if the pick projects as a starter by then, and it's flagged with the hit rate. You see your rank and playoff odds in every year before and after, your franchise score before and after (and per trade), what it costs, *Backup offers* for each trade (the next-best deals from that point, other managers first; *Use this instead* rebuilds the rest around one), and *Your roster after these trades*: the target year's starting lineup slot by slot (who's new, who they replace, points a week, who backs each starter up), a draft target for each pick (the position it starts at, the round's hit rate, and prospects ranked around where the pick lands), the rest of the roster and what you traded away. *Franchise score* aims the plan at what everything you own will be worth instead of a season: pick the year to score it in, or *Best year*, which builds a plan for each year (now, 2027, 2028, 2029) and picks the earliest that gets most of the biggest gain (trades are close to fair at today's prices, so the room is a year or more out). It shows each year's gain side by side, your franchise score and rank every year before and after, and what it costs your lineup. Every trade says *when* to make it: now, right after the championship, before the NFL draft, in the summer or next season, from how both sides' values usually move until then (age curves, each position and age group's calendar, next year's picks rising toward the draft), with why; the plan waits only when that gets you 5%+ more. Your saved plan has a *When* column, and Home's *Do this next* shows the trade that's due now. *Which goal to aim for?* builds a plan for every goal and compares them side by side. Your saved plan shows the same roster view for each year, and the franchise score and playoff odds before and after. |

**Players**

| Page | What it's for |
|---|---|
| **Players** | Every rostered player with values from each source, win-now value and 30-day trend. You can add your own value override and notes here. |
| **Player page** | Click any player's name (they're links everywhere in the app, with his photo beside it), or search for him. Photos are Sleeper's headshots, downloaded once and kept by the server (in `data/cache/headshots`, refreshed every 60 days); a player without one shows his initials. *Trade for him* (on another roster) or *Shop him* (yours) opens the evaluator with him loaded; a free agent links to Free agents for his bid. *Contract* (from OverTheCap): how long he's signed and how many seasons are left, his average salary and guarantees, what he becomes when it ends (unrestricted, restricted or exclusive-rights free agent, or a first-round pick's fifth-year option), the app's odds he's on another NFL team next season and why, and, folded, his cap hit each season with what a release would leave on the cap and save, plus every deal he's signed. Shows his season stats: fantasy points and per-game average with his rank at his position, top-12 weeks, snap share, how often he beat his projection, and a game log with each week's box score and finish, all in your league's scoring. *Draft capital*: where the NFL drafted him (year, round, pick, overall, team and college, or undrafted), how many at his position went before him in his class and where the market ranks him among them now, how often players at his position drafted around that pick since 2000 had a starter or elite season in their first three years (with a chart of those rates across the whole draft, his pick marked), and how his own first three seasons have gone. Also his value history, notes and breakout score, a sell-timing verdict (sell now / within a year / hold / rising with age), and his projected value vs. peers and expected value over the next 3 years. It also charts the typical value change by age at his position. The Players table has an *Age outlook* column for scanning. *History in this league*: every move he's made, across every season: drafted, traded (with the rest of the deal), claimed (with the bid), picked up, dropped, each with the manager at the time and his value that day, ending with where he is now. On a wide screen it's his weekly value as a line, shaded and colored by who had him (dashed while he was a free agent), with each move numbered on the line and as a card below; hover the line for the date and who had him. On a phone it's a compact line, then the moves down a rail colored by who had him, with how long each manager kept him and how his value moved meanwhile. The legend gives each manager's total time with him; your stretches and moves are highlighted. |
| **Free agents** | Every available QB/RB/WR/TE on an NFL roster, scored for your team. Suggested adds (with why, who to drop, the gain and a FAAB bid), drop candidates, a map of upside vs. value to you, and a filterable, sortable table of everyone available with usage, depth chart, contract and a suggested bid. *Rising on waivers* lists free agents whose value is rising or about to (projected starters still priced as backups, a 30-day market climb of 25%+, or a growing role), each with the reason and a bid. *Last week's top scorers on waivers* (for about a week after each week's games): the free agents who scored the most that week in your league's scoring, with their finish at their position (a starter-level week is marked), what Sleeper projected, their stat line, snaps, the three weeks before, value and a bid; players coming off a starter-level week are bid from what this league has paid this season for one. It also lists who from that week has already been claimed since, by whom and for how much. |

**Draft**

| Page | What it's for |
|---|---|
| **Rookie draft › Prep** | The next rookie draft: your picks (valued across the slots they can land in, with how often picks there have hit or busted and whether the market has under- or overpriced them) with projected slots and values, pick capital by team, a heatmap of where every first-round pick will likely land, and how each manager drafts (position leanings, how often they take the best available). Once the rookie class has values after the NFL draft, it adds a big board and mock drafts of who's likely available at each of your picks. *When to sell picks* shows how next year's picks typically gain or lose value month by month. *Future rookie classes*: the next two classes from KeepTradeCut's devy rankings, with each position's count in the projected 1st round and rounds 1–2 and its share of the class's value, vs. a typical class (2019 on), flagged heavy or light; the top prospects at a position; and, from mock drafts of each class, the chance a first-round player at that position is still there at each of your picks (next year's order from the season simulation, the year after from projected lineups). |
| **Rookie draft › Live** | The rookie draft room, live while the draft runs (refreshes every 15 seconds): who's on the clock, your next pick, the best available rookies with the chance each is still there at your next pick and the one after (from mock drafts of the picks in between) and who's likely to take him, and what moving up or down costs in pick value vs. the chance your top targets are still there. Before then, *Replay* steps through last year's draft pick by pick. |
| **Hit rates** | How often rookie picks turn into starters or busts, by round, slot (early/mid/late) and position, from the 2019+ rookie classes. *By NFL draft capital* gives hit rates by position and overall NFL pick (every QB/RB/WR/TE drafted since 2000); rookies in their first three seasons get these odds in their notes, and the draft board shows them. *Early or late* charts hit and bust rates slot by slot and how much value the players taken in each range kept after three years (which slots the market under- or overprices), how long each position keeps producing and keeps its dynasty value, and every pick from every class with its outcome. |

**League**

| Page | What it's for |
|---|---|
| **Standings › Now** | Franchise score rankings (players + picks vs. league average), and a league map (win-now strength vs. franchise value, in four quadrants). Also franchise composition (top-10 players / depth / picks), roster value over time, a positional strength heatmap (now and long-term), and age structure. |
| **Standings › This season** | Playoff, bye, title and last-place odds for every team, from simulating the rest of the season with weekly projections. Also projected wins, strength of schedule ahead and so far, your remaining games with win chances, and each team's projected rookie-draft slot. |
| **Standings › Years ahead** | Every team's projected lineup, in expected points a week, and playoff odds, now and 1, 2 and 3 years out if nobody trades, with ranks, the playoff line, the year you'd reach it, your core players' projected values and points, and your picks turning into rookies. *Build toward a year* finds the trades that raise your lineup most in a year you pick, at no more than a 10% cost today and without selling a starting QB you need. |
| **Managers** | Every manager as a card (record, franchise rank, contend score, trades, needs, rookie drafting grade, trade habits), you first. Open one for their page, with tabs: **Overview** (roster with values, each player's notes folded under a count, picks, needs and the window override, a summary of how they trade and their latest trades), **How they trade** (the manager profile with tendency bars and auto notes, your own notes on them, which calculator their trades lean toward with what to offer and ask for, their playoff odds and the offers you've logged with them), **Drafting** (their draft report), **Pickups** (their pickup report) and **Trades** (every trade they've made, graded by total return). *Trade with them* opens the evaluator with their roster, and the manager menu switches managers without leaving the tab. |
| **Managers › Drafting** | One team's draft-class value vs. the league median, stat tiles, every pick with its draft-day value, current value, sparkline and status (on roster, traded, dropped), and its roster construction. |
| **Managers › Pickups** | One team's pickup tiles and ranks, its pickup value vs. the league median, and every pickup with value at pickup, peak while held, value now, value captured, start points, a sparkline and the outcome. |
| **Recaps › Weekly recap** | Any completed week: a scoreboard (each game with projections, the winner's pre-game win chance, lineup efficiency and all-play record), awards (top and low score, closest game, blowout, biggest upset, unluckiest loss, luckiest win, best lineup, points left on the bench with the swap that cost them, player and dud of the week, biggest beat of the projection), standings with movement, streaks, all-play record, luck and playoff odds, a preview of next week with win chances and a game of the week, trades, big waiver bids and dynasty value movers. Each trade is drawn as a picture: the teams side by side (yours in blue), each with what it got (player photos, positions and today's values; picks as *2027 2nd*, with whose they were and who they became), and a bar splitting the trade by total return, with who's ahead. Plus a version to paste into the league chat, with or without emoji. |
| **Recaps › Wrapped** | A season's story, any season in the league's history (the current one too, "so far"). *Play the recap* runs a full-screen, Spotify Wrapped-style reveal, each stat with its own animated scene (a thrown football, rising scores, falling money for the biggest bid, a heart monitor for the closest game, a flock of sheep for the fleece, rain on the bench, a chalkboard play, a drumroll and trophy for the champion, a field goal to end it): points scored, the top player and best single game, highest score, biggest blowout and closest game, waiver pickups and the biggest bid, the pickup of the year, trades and the fleece of the year, the draft, luck, points left on the bench, your own season (finish, MVP, best pickup, lineups), the champion (confetti included), and the butterfly effect: the one small lineup call that would have crowned someone else. Player slides (the top player, best single game, biggest bid, pickup of the year, first draft pick, your MVP) show his photo, and players named in a slide get small ones. Tap or use the arrow keys to move, space to pause. Below it, a dashboard: standings with max points for (which sets the league's draft order), all-play record, luck, lineup efficiency, bench points, lineup losses, moves, FAAB and trades; awards; top and bottom games; top players and each team's MVP; each team's best pickup and the biggest bids; every trade graded by total return, drawn like the weekly recap's (who got what, side by side, with how many points each player scored for them and the value split; the fleece of the year is outlined, and its slide in *Play the recap* shows the same picture); the draft's steals and busts; and the butterfly effect, worked out by replaying the season (standings, seeds, the real playoff bracket with every team's actual weekly scores) once for each game, with the smallest lineup swap that flips it. |

**History**

| Page | What it's for |
|---|---|
| **Record book** | All-time records: champions, all-time standings (titles, finals, record, points), highest and lowest scores, biggest blowouts and closest games, best seasons, best single-game and "franchise player" performances, biggest trade fleeces (by total return, or pick the peak gap, the gap at the time of the trade or today from the card's dropdown; every player is valued at the time, at the peak and today) and biggest reversals, best and worst rookie drafters and draft classes, by return vs. the league (*Show draft* lists every player in the class with his value draft day → now and total return), draft steals and busts, and best pickups. Grouped into one card per section (games, seasons, players, trades, drafts, pickups), with jump links at the top. Your entries are highlighted. |
| **Trades › Trade history** | Who won every trade, by *total return*: for everything a side received, the fantasy points it scored in their starting lineup (converted to value at the going rate: what a typical player at that position loses in value per point he scores, calibrated on this league's rosters) plus its value when they let it go (traded or dropped) or today if they still hold it. A retired player keeps the points he scored instead of dragging his side to zero, and selling at the right time counts. Trades sent straight back within two weeks (a mistake undone) are marked *Undone* and left out of results and records. Trades are listed one per line (date, what each side got, who won and by how much; yours are marked); open one for the full breakdown, drawn like the weekly recap's: each side's haul with photos, each asset's value then and now, points for them and where it went, and each side's total return underneath. Each trade also shows the value gap on trade day, the peak gap since and the gap today, the value of each player then and now, the start points each side got, and a chart of each side's haul over time. Also a manager leaderboard (record, summed gaps then and now, points gained and given), a chart of won-at-the-time vs. won-in-hindsight, and filters by season and manager. *Trade tree* (a link on every trade, and on the record book's trades): where each side's return went next, and next, until today, drawn as a tree: boxes of what the team held, joined by the later trades they went out in (with the date, the partner and anything else they added). Picks continue as the player drafted. Each branch ends with what's still held (today's value) or a player who was dropped, and each side gets a summary: value still held, points along the way, and assets gone. |
| **Trades › Offer log** | Offers Sleeper's API doesn't show (turned down, countered, pending), logged by hand from Evaluate (*Log as an offer*: date, who sent it, outcome, note), or on the Offer log page (*Log a past offer*), which can name any player or pick in the league, including picks since traded or used. Each is valued on its date: today's consensus value moved by how much that player's or pick's value changed since, in DynastyProcess's weekly history, so an offer logged today matches the evaluator and an older one reflects the market then. Offers a manager sent you count toward their trade profile at half the weight of a completed trade and toward which calculator they trust; offers of yours they turned down or countered set a floor under their value edge (the bar in their acceptance odds). Accepted offers are skipped, since the trade is already in Sleeper's history. Logged offers show on that manager's scouting card in Evaluate. Saved in `data/`, never in git. |
| **Trades › League prices** | How this league prices each position, pick round and age group in real trades, compared with the market on each trade day, with the trades behind each number. Also which calculator (KeepTradeCut or DynastyProcess) each manager seems to trade by. |
| **Drafts** | Draft performance for the startup and rookie drafts. A line chart of every team's draft-class value over time, with up to 4 teams highlighted, as total value or indexed to draft day = 100. Also a scorecard (draft-day value, value now, change, % still on roster and in the league, best and worst picks), the league's biggest risers and fallers, and roster construction (startup / rookie draft / trade / waivers). *Draft picks by team*: pick a team and see every player they drafted, with his value on draft day, points for them (in their starting lineup until they let him go), points in anyone's lineup since, value now and total return for them (points at the same value-per-point rate as Trade history plus his value now, or when they traded or dropped him). The scorecard adds each class's total return, and each team's draft report gets the same columns. *Drafter rankings* (rookie and startup drafts ranked separately, since a startup is a different exercise): each manager scored by *return vs. the league*, their picks' total return against what the league's picks in the same draft and rounds returned for the same draft-day value, so market swings that hit every team cancel out. Ranked with short records counting less (picks ÷ (picks + 20)) and credited to whoever made each pick. Also hit rate (got back at least the draft-day value), bust rate (under half) and best picks. A drafter's *rookie drafting grade* (A–F) comes from rookie drafts only: A is +7 or better after the short-record adjustment, B +3, C within 3, D down to −7, F below; under 3 rookie picks, no grade yet. It shows in the rankings, on each team page, and in the record book. Each team's draft report gets a *Drafter profile*: the rookie grade and rank, by position and by round, best and worst picks, and notes on strengths and weaknesses, with the startup draft shown separately. |
| **Pickups** | Every waiver claim and free-agent add. Shows pickups per team, a line chart of the value of pickups on each roster over time, and a scorecard (pickups, FAAB spent, still rostered, hits, value at pickup, value captured, start points, best pickups). Also the league's top pickups by value captured and by start points. Season filter. |
| **Track record** | How the app's own calls have turned out in this league. Start/sit: your lineups vs. the app's every completed week (and the same for every manager). Second-half outlooks, sell-timing verdicts, the buy-low list and your sell candidates are saved weekly and graded as results come in. Every trade suggestion you're shown is logged with how its two sides' values have moved since and whether you traded with that manager. |

**Settings**

| Page | What it's for |
|---|---|
| **Settings** | Your leagues (switch, add one by ID and pick your team, forget), this league's team, strategy and linked IDs, source weights, stud premium, pick multipliers per round, and a data refresh. *Open on your phone* (the address and its QR code) comes third, so on a wide window it sits in the top row. Also *Data health*: every data source, when it last loaded and whether it failed. *Appearance*: light, dark or match your device, and the keyboard shortcuts. |

## Share a snapshot
Friends can't reach the app on your computer. Instead, you can give them a read-only copy that needs no server: a folder of pages and data that you upload to a free static host.

```powershell
.\share.ps1            # builds site\ (about a minute)
.\share.ps1 -Preview   # builds it, then opens it at http://127.0.0.1:8010 so you can look it over
```

On macOS or Linux, run `./share.sh` or `./share.sh --preview`.

**What's in it:**
- Standings: rankings, season odds and years ahead.
- Every manager: overview, how they trade, drafting, pickups and trades.
- The weekly recap for every week, and Wrapped for every season, slides included.
- The record book, trade history and trade trees, and league prices.
- Past drafts, pickup history, rostered players and rookie hit rates.
- A page, with a photo, for every player those pages mention.

Search, folding, sorting, light and dark mode, and the player hover cards all work.

**What's left out:**
- **Your notes, value overrides, window overrides, offer log, trade plans and to-dos.** The snapshot is built from a copy of `data/` without them, so they aren't in its files at all.
- **The pages built around your team:** Home, Live matchup, Lineup, Calendar, Offseason, Roster room, Best partners, Sell before the deadline, Evaluate, Plan, Draft prep, Draft day, Offer log, Track record and Free agents. Links to them show as plain text, and buttons that need the server (*Trade for him*, *Open in evaluator*, the window picker) are hidden. The *Build toward a year* card on Years ahead is hidden too.
- **Your point of view.** No team is "you", so everyone sees the league the same way. `-AsMe` keeps your team highlighted.
- **Breakouts, Buy low and Second half**, which anyone could use to find trades against you. `-Tools` adds them, and with `-AsMe` it adds Free agents too.

Nothing in it updates; the header says **Snapshot ·** and the date it was built. To refresh it, run `share.ps1` again and upload the new folder. Each build replaces `site\`.

**Publishing.** All of these are free, and your friends don't need an account:
- **Cloudflare Pages:** in the Cloudflare dashboard, go to *Workers & Pages › Create › Pages › Upload assets*, name the project and drop in the `site` folder. You get `https://<name>.pages.dev`. To update it, open the project and create a new deployment with the new folder.
  - **From the command line** (needs [Node.js](https://nodejs.org)): create the project once with `npx wrangler pages project create <name> --production-branch main --force`. After that, `.\share.ps1 -Deploy <name>` rebuilds and uploads it in one step. The first time, Wrangler opens a browser for you to log in to Cloudflare. The `--force` keeps it on Pages; without it, newer Wrangler versions put the site on Workers, whose `workers.dev` address includes your account's subdomain.
- **Netlify:** drag the `site` folder onto Netlify Drop (app.netlify.com/drop), and sign in to keep the site.
- **GitHub Pages:** put the folder's contents in a repository and turn on Pages. On a free account the repository must be public, so the data files are public there too.

**Where it works:**
- It works at any address, including a subfolder.
- It has to be opened over http(s). Opening `index.html` straight from disk won't load the data, because browsers block that. To look at it locally, use `-Preview`.
- On an iPhone, *Add to Home Screen* gives it an icon, and it opens full screen.

**Who can see it:**
- Anyone with the link can open it. It asks search engines not to index it, but it isn't private. If you want a login, Cloudflare Access (free for small groups) can put an email check in front of a Pages site.
- The snapshot contains values, stats, contracts and photos from the [data sources](#data-sources-and-terms). Share it with your league rather than publishing it as a public site.

## Restarted leagues (linked history)
Some leagues restart in a new Sleeper league, for example to add teams, and Sleeper doesn't connect the old seasons. To include them, put the old league's ID (any season of it) under **Settings › Linked older league IDs**. The app then:
- Adds the old league and all its previous seasons, up to the season the new league started, as history.
- Matches old teams to current teams by **owner**, so history follows each manager. An orphaned old roster keeps its last owner, and managers who left get a franchise of their own.
- Ignores old-league activity after the new league's first draft. The old league often keeps auto-scoring after a restart.
- Treats the new league's startup-sized draft as a roster migration, not a real draft. Each player keeps his original acquisition (startup, rookie draft, trade, waivers).

Trade tendencies, the Drafts, Waivers and Rankings pages, and roster construction all use the combined history. The Settings page shows the season chain that was built. Value history is fetched back to just before the league's first draft, so old drafts get real draft-day values.

One install can hold several leagues. Each league you've opened is saved under **Settings › Saved leagues**, with its own username, strategy and linked IDs. Notes, value overrides and window overrides are kept per league, so switching never mixes them.

## How the model works

**Values** (`app/values.py`)
- Sources: FantasyCalc (API), KeepTradeCut (parsed from the rankings page) and DynastyProcess (GitHub CSVs). Each is fetched for this league's format: superflex, PPR, 12 teams.
- The sources use differently shaped value curves. So each source is **rank-mapped onto a consensus curve**: its Nth-best player gets the consensus Nth-best value. Each source keeps its own ordering, and only real ranking disagreements remain.
- The available sources are averaged by your weights, then your overrides are applied.
- Win-now values come from FantasyCalc's redraft values.

**Picks**
- Ownership comes from Sleeper's traded picks, covering the next 3 drafts.
- Next year's picks get an early, mid or late tier from each original team's projected finish.

**Teams** (`app/league.py`)
- Each team's best lineup is built from win-now values.
- Positional needs are z-scores against the league, both now (starters) and future (dynasty).
- The contend score blends lineup strength, record and points for (record counts more as the season goes on), plus trade behavior.
- Labels: 60 or above is a contender, 40 or below a rebuilder. You can override any team's window.

**Tendencies** (`app/tendencies.py`)
- Every trade is credited to whoever managed the roster at the time, so Jdell33 doesn't inherit the previous owner's history.
- Per manager, the app measures:
  - consolidation (fewer, better pieces vs. depth)
  - pick appetite
  - youth appetite (value-weighted age change)
  - positional appetite
  - trade edge: how far ahead they come out per trade, by total return (points scored plus value kept or cashed out, as on Trade history). Undone trades are left out.
  - activity and partners
- Each tendency is weighted by a confidence of n/(n+3), where n is the number of trades.
- Used picks are valued as the player who was drafted with them. Startup-draft picks are treated as players.

**Drafts** (`app/history.py`, `app/drafts.py`)
- Value history comes from DynastyProcess's GitHub repo. Its values file is committed weekly, so the git history is a free weekly archive going back years. The app fetches snapshots from just before the league's first draft.
- Each snapshot is fetched once and cached. It's mapped onto the app's scale with the same DynastyProcess→consensus curve used for today's values.
- Sleeper doesn't timestamp individual picks. Each pick's date is interpolated between the draft's first and last pick (the startup was a slow draft, June 15 – July 21, 2025), and the player is valued at the snapshot on or before that date.
- Picks are credited to the team that made them.
- Roster construction counts each current player under his most recent move onto his current team, using every draft and every trade, waiver and free-agent transaction.

**Waivers** (`app/waivers.py`)
- Each add from a waiver or free-agent transaction is one pickup. It's held until that team drops or trades the player.
- **Value captured**: the player's value today if still rostered, his value on the trade date if flipped in a trade, and 0 if dropped.
- **Hit**: captured value of 1,000 or more.
- **Start points**: fantasy points scored in that team's starting lineup while it held him, from Sleeper weekly matchups.
- Sleeper files offseason moves under week 1, so pickups made before kickoff are labeled "offseason".

**Franchise score** (`app/league.py`, `app/rankings.py`)
- Franchise value is the total value of every rostered player plus every owned rookie pick for the next 3 drafts, on the same scale.
- Franchise score is that total relative to the league average (100 = average). It rates assets, not this season's strength; the league map shows both.
- Roster value over time is rebuilt by replaying every draft pick, trade and waiver move to get each team's roster at each weekly snapshot. It covers players only, because there's no history of pick values.

**Sorting.** Click any column header, or press Enter/Space on it. Numbers sort high-to-low first and text A–Z, and blanks always go last. The last sort is remembered per page.

**Tooltips.** Labels with a dotted underline, window badges, tendency tags, need cells and values explain themselves on hover or keyboard focus. The text lives in `HELP`, `TAG_HELP` and `WINDOW_HELP` in `static/app.js`.

**Opportunity and breakouts** (`app/opportunity.py`, `app/pickups.py`)
- Usage comes from Sleeper's weekly stats: snaps, targets, carries, air yards, red-zone looks and PPR points. Team totals are summed from teammates. *Weighted opportunities* are carries + 1.5× targets (dropbacks for QBs).
- Contracts come from nflverse's copy of OverTheCap (refreshed daily), joined through DynastyProcess's ID map. Extension years count from the end of the current deal.
- Each NFL depth chart is ranked by opportunities per game (recent games count half), with Sleeper's depth chart as the fallback.
- **Leave risk** for next season is a rule of thumb:
  - expiring deal: about 55%
  - expiring and past the age cliff: 70%
  - productive starter on an expiring deal: 25% (usually extended or tagged)
  - restricted free agent, or a 1st-round rookie with a 5th-year option: 20–25%
  - an aging player the team can cut and save 60%+ of his cap hit: 30–45%
- **Breakout score** (0–100) combines these signals, each from 0 to 1:
  - efficient (30%): points per opportunity vs. the position median
  - contract-year backup (20%): his deal ends while he's behind a starter
  - rising role (15%): last 3 games vs. earlier
  - youth and draft capital (15%)
  - opening now (10%): a player ahead of him is out, and he isn't out longer himself
  - path opening (shown, but 0% of the score): a player ahead of him may leave
- The score is discounted a little for players who already have a full role, more for those already valued at 4,000+, and for players past age 25.
- **Backtest:** the weights were checked by running the model as of the end of each season from 2022 to 2025 (that season's usage, the contracts in force then and the values then) and comparing values a year later. The Breakouts page shows it live.
  - Pooled over the four seasons, the top 20 scores gained 500+ value 22.5% of the time, vs. 4.0% for everyone under 4,000. They beat similar-value players by about 386 on average.
  - Every season beat the base rate by 4× or more: 20%, 35%, 15% and 20% vs. 3–5%.
  - Efficiency and contract-year backups predicted gains in all four seasons, and youth in three.
  - "The starter ahead may leave" did worse than average in all four, because teams usually bring in a replacement, so it no longer counts toward the score.
  - Weights were chosen so they also held up on seasons they weren't tuned on.
  - "Opening now" can't be backtested, because there's no injury history.
  - Isaiah Likely ranked in the top ~11% at the end of 2025.
- **Pickup score** = his value to your team (dynasty value adjusted for your window and needs, as in trades) + a breakout allowance of up to 750.
  - Projected starters (each NFL team's top-projected QB, RB and TE and top two WRs this week, from Sleeper's projections in league scoring) are flagged. One that no value source has priced yet, like an undrafted QB pressed into service after injuries, gets the lower quartile of the dynasty and win-now values of the five priced starters at his position projected closest to him, marked "est.". A projected starting QB who is priced below that gets the same floor: in superflex every starting QB is rostered, and the value sources take days to reprice a backup who was just named the starter.
  - Every available player gets a suggested FAAB bid, not just the suggested adds.
  - Rising on waivers (Home and Free agents): up to five available players, by pickup score, that are projected starters still priced below comparable starters, up 25%+ in FantasyCalc value over 30 days (from 400+; below that the trends are noise), or have a rising role or an opening now with a breakout score of 40+.
  - Bids: the median winning bid (and middle half) on the 8 past claims, over the last two seasons, closest in value. A projected starting QB is bid from past claims on QBs projected to start the week of the claim or the next instead: superflex managers pay for those even when the value sources price them at nothing (in this league a median of $21, up to $100+).
  - The suggested drop is your active player with the lowest pickup score. Open roster or taxi spots are used first.
  - The suggested bid is the median winning bid on the 8 most similar-value claims in this league over the last two seasons.
- **In trades:** rebuilding teams value breakout upside up to 15% more, and suggestions call out "buy before a breakout" targets. Player notes include contract and breakout signals.

**Sell timing** (`app/aging.py`)
- From about four years of weekly values, each player worth 800+ is compared with his value a year later.
- Raw changes are negative at almost every age, because each rookie class pushes everyone down and valuable players drift back toward the middle. So each change is divided by the typical change for players at the same position and value level. What's left is the age effect.
- The median by position and age, smoothed across neighboring ages, is the curve. On it, RBs start falling behind peers around 25–26, WRs around 27, and TEs around 31.
- Verdicts: **sell now** at 12%+ expected loss vs. peers over a year, **sell within a year** at 6%+ (or 15%+ over two years), **rising** at a 6%+ gain, and **hold** otherwise.
- The same verdict drives the age line in player notes and the dashboard's sell candidates, so they always agree with the player page. A Hold whose decline starts in year two says so.
- **Season stats** on the player page come from Sleeper's weekly box scores and projections, scored with your league's settings, so the positional ranks match what your league rewards. Per-game ranks only count players who played at least half the weeks. A week without a stat line is a bye when his team didn't play; otherwise it's a missed game. Sleeper lists inactive players as active, so an injury and a healthy scratch look the same. Until week 1 is done, it shows last season.
- **Expected value** on the player page adds back the average raw change for players at his position and value level over 1–3 years. It's usually below today's value even for a Hold. It uses the average, not the median, because lower-value players split between fading out and holding on.

**Playoff odds** (`app/season.py`)
- Each team's weekly mean is its best possible lineup from Sleeper's player projections for that week, so byes and injuries count. Scores vary by the league's own week-to-week spread (the standard deviation of teams' scores around their averages).
- 4,000 simulations of the remaining schedule rank teams by wins, then points for. With 6 playoff teams, seeds 1–2 get byes. The playoffs are played with each team's projected strength in the playoff weeks.
- **Rookie-draft order** uses whichever rule reproduces the league's last rookie draft: non-playoff teams by max points ("potential points", lowest first) or by record (worst first). Playoff teams follow by the round they went out in, champion last.

**Draft prep** (`app/draftprep.py`)
- Pick slots are the simulated draft-order distribution. Values are the blended market value for an early, mid or late pick in that round.
- **Manager habits** come from every startup and rookie draft: position shares vs. the league (shrunk toward average for small samples) and how often they took the most valuable player left.
- **Mock drafts** run each simulated draft order. Each manager takes the best value × position habit × positional need, with some randomness.
- **Mock check:** replaying the 2026 rookie draft pick by pick, the model's first choice was the actual pick 42% of the time and in its top 3 67% of the time. Always taking the best available player scored 39%.

**Trade review** (`app/retro.py`)
- Each side's haul is valued as a package (with the stud premium) at every weekly DynastyProcess snapshot from the trade date on, so then, peak and now are on one consistent scale.
- **Gap** = value received minus value sent. A trade is **even** while the gap is under 250 or under 8% of the bigger side. Otherwise the side ahead today **won**.
- Startup picks count as the player taken.
- Rookie picks count at today's generic value for their round until used, then as the drafted player. (League prices does use pick values from the week of each trade; see below.)
- **Points** are what the acquired players scored in the receiving team's starting lineup while it held them.
- Trades made before the first fetched snapshot are marked "early" and use that snapshot.

**Deadline sell list** (`app/deadline.py`, `app/counter.py`)
- Buyers are teams with a 25%+ chance to make the playoffs in the season simulation.
- **Premium** = the most a buyer values the player (their team context and tendencies) minus what he's worth to your team. **Decline** = his value minus his expected value in a year.
- **Sell score** = premium + half the decline. Listed: players a buyer values above you, plus players expected to lose 10%+ whom a buyer values within 10% of your value.
- **What to ask for** is the best 1–3-asset package from that buyer that gains you 3%+ in team context and that they'd accept about 45%+ of the time.

**Counter-offers** (`app/counter.py`)
- Tries one change at a time (ask for one or two more of their assets, keep one of yours, swap one of yours) and, if the deal is already good for you but unlikely to be accepted, sweeteners (add one of yours, drop one of theirs).
- Keeps the changes that reach +3% for Team A and 45+ acceptance for Team B, closest to the original deal first.

**Buy low** (`app/buylow.py`)
- Drop = today's DynastyProcess value vs. the high of the last 4 months (weekly values), at least 15%.
- Role held = over the last 3 games, at least 85% of his season share of his team's opportunities at his position, and a real role. Injured players qualify on the role they had before the injury and are labeled.
- Left out: players whose age verdict is "sell now" or "sell within a year", and players 33+.

**Rebuild timeline** (`app/future.py`, `app/production.py`)
- Players follow their expected value (age curve plus the average change at their position and value level). Late in a career (QB 34+, RB 29+, WR/TE 31+) the age curve can't raise a value: the few players still valued that old are the ones who kept going, so the curve rises there. Each of those years also carries a growing chance he's done (6% more per year past that age).
- Each projected value becomes **expected points per week**, fit on this season in this league's scoring: points = f(value) × exp(b × (age − 26)) × a rookie-season rate. f is the average points a week of players at that position and value (weeks they didn't play count as 0, so a backup projects near 0), smoothed and never lower for a higher value. b is fit per position: older players score more than their value suggests, because it's discounted for a short career. The age term stops growing at 34. Rookies score less again, QBs and TEs most. "Now" uses redraft values through their own curve. With fewer than 4 weeks played it uses last season, and with no stats at all, rough built-in curves.
- Summing dynasty values let a backup QB worth 500 "fill" a superflex slot at little cost. In points, he's about 0, so a team needs real starters.
- Picks keep their value until their draft, then become a rookie who ages like a typical rookie at his position. Each pick plays the position that helps that lineup most, and that position is its draft target.
- Strength = expected points a week of the best starting lineup: highest projection first, each into the narrowest open slot that takes him, a pick in one slot at most. The playoff line is the Nth-best team, N = playoff spots.
- **Bench depth**: a starter's projection already counts the weeks he misses (byes, injuries) as 0. Each position's availability is the share of weeks its top players played this season (QB 24, RB 36, WR 48, TE 16 per 12 teams, by redraft value): about 84–91% here. In the weeks a starter misses, the best bench player who fits his slot plays, or a waiver pickup (the second-best unrostered player at a position that fits) when nobody on the bench beats the wire. One backup can cover several starters, since they rarely miss the same week, so a third QB is worth something in superflex and a fourth almost nothing. A slot nobody on the roster can play better than the wire goes to a waiver pickup too.
- **Playoff odds** (later years): 300 simulated seasons. Each player's value that year is his expected value times a draw from how similar players' values actually moved over that many years (by position and value level: percentiles of the 1-, 2- and 3-year change, busts included; a drafted rookie is as uncertain as a veteran two years further out), turned into points; each team starts its best lineup, a pick at the one position it was drafted at; then each team's season gets luck (9% of an average lineup: injuries, hot streaks, and wins aren't only points). The same draws follow an asset wherever it goes, so a trade's before and after differ only by the trade. This season's odds come from the season simulation. Young rosters and picks have more upside and more risk, so odds and ranks don't always agree, and three years out most teams sit between 40% and 75%.
- A **starting-caliber QB** projects at least as well as the 30th-best QB does now, roughly an NFL starter.
- It's a guide to who will be good when, not exact standings: breakouts are only in it as averages, and it doesn't know what other managers will do.

**Pick timing** (`app/pickhistory.py`)
- DynastyProcess's weekly pick rankings (values-picks.csv history, back to February 2021) rank picks among players. Each rank becomes a value with today's rank → value curve, so a pick's value is what it would buy in players at the time.
- For each finished draft class, its value by month (June before the draft through April) is divided by its own average; the average over classes is the typical shape.
- Most Februaries, DP's pick ranks are briefly off-scale (about half their usual numbers), so snapshots that jump 25%+ away from their neighbors are dropped.
- So far: next year's picks are cheapest in summer and early fall, and climb into the draft. From October, a typical 1st gains about 14% by March and an early 1st about 21% by April.

**League prices** (`app/market.py`)
- Each completed trade is valued as of its trade day: players with DynastyProcess's weekly values, rookie picks with DP's pick rankings that week, startup picks as the player taken.
- For each side, log(received ÷ sent) is shared among the assets it sent by value. Averaged across trades, that's a price index per kind of asset, pulled toward 0 with two "at market" pseudo-trades so small samples don't swing.
- A league with few trades will read close to market everywhere, which is an honest "no edge yet".

**Build toward a year** (`app/target.py`)
- Uses the rebuild timeline's projections. For each team, your assets that add least to your lineup in the target year (but that they value) are tried against theirs that add most, 1–2 for 1–3.
- Kept: deals they'd accept about 45%+ of the time, that cost you at most 10% in team-context value today, and that keep as many starting-caliber QBs that year as you need (or have). Ranked by your lineup gain in that year (points a week) × acceptance.

**Calculator leans** (`app/calcfit.py`)
- Every completed trade is valued on its trade date in KeepTradeCut's numbers (each traded player's daily KTC history, from his KTC page) and DynastyProcess's (weekly history). Rookie picks use DP's pick ranking that week, converted into each calculator's numbers at the same rank, so they don't favor either one. FantasyCalc has no history, so it isn't checked.
- A manager who trusts a calculator accepts deals that look fine on it, so their side should look better on that one. Lean = the average of (result on KTC − result on DP) over their trades; it counts with 4+ trades and at least 1.5 standard errors from zero.
- A lean shifts the market half of that manager's acceptance odds 30% (likely) or 50% (clear) toward their calculator, and Best partners (like the evaluator's scouting card) lists your assets it rates above the consensus and theirs it rates below.
- DP's values fall off faster from stars to depth than KTC's, so a DP lean also reflects valuing studs more.

**Model checks** (`app/checks.py`)
- Sell verdicts, out of sample: the age curve is refit using only results known a year before the latest full year of data, then every player's verdict over that year (every 4 weeks) is compared with what happened to his value relative to similar players. So far: "sell now" players finished about 10% behind similar players, "sell within a year" about 7% behind, "hold" about even and "rising" about 4% ahead. Expected values averaged 98% of what happened, with a typical miss around 22%.
- Buy low: every 4 weeks since 2021, players down 15%+ from their 4-month high are compared with similar players 6 and 12 months later. Moderate (15–25%) dips beat similar players by about 8% over a year; deeper drops did no better than their peers, so the list stops rewarding drops past 25%. Past usage isn't available, so the role filter isn't tested.

**Season impact** (`app/season.py`)
- The season simulation runs twice with the same random games, once with each team's roster after the trade. The difference is the trade's effect on playoff odds, title odds and the projected slot of each team's own first-round pick.

**Offer message** (`app/pitch.py`)
- Built only from points in the other manager's favor: a need the player fills (only if he'd start and their lineup doesn't get weaker), their lineup and playoff-odds gain, their window, the calculator that has them ahead (theirs if they lean), and their trade habits. Nothing about your own gain.

**Weekly recap** (`app/recap.py`)
- From Sleeper's weekly matchups and projections. A game's pre-game win chance comes from both teams' starters' projections and the league's week-to-week spread; an upset is a winner who had under a 35% chance.
- Lineup efficiency = points ÷ the best possible lineup from that week's roster. All-play = record against every team every week; luck = actual wins minus the wins the all-play rate predicts.
- Next week's preview uses each team's best lineup by that week's projections; the game of the week is the closest game with the most playoff stakes (teams whose odds are nearest 50%).
- Trades: each side's share of the bar is its total return from the trade retrospective (the same numbers as Trade history), so the bar and the verdict agree; it can differ from adding up the listed values, since one star counts for more than several smaller pieces and points scored since count too.

**Lineup** (`app/lineup.py`)
- Sleeper's weekly stat projections, scored with the league's own scoring settings. Each player's week-to-week spread is fit by position on 2018–2024 weeks (nflverse): about 5.3 + 0.11 × projection for QBs, 3.5 + 0.28× for RBs, 3.0 + 0.33× for WRs and 2.1 + 0.40× for TEs.
- Starts from the most projected points (strict slots first, then flex), then makes swaps while they raise the chance of beating the opponent's best projected lineup: underdogs gain from higher ceilings on close calls. Players whose game has started stay put. K, DEF and IDP slots aren't covered.

**Second half** (`app/secondhalf.py`)
- Backtest on nflverse weekly stats, 2016–2025 (players with 3+ games and 5+ PPR points a game, split after weeks 5, 8 and 11, each season predicted from the others). Volume beats points: targets and carries per game predict RB/WR/TE scoring better than points per game. Where that model and a points-only forecast disagreed by 1.5+ points a game at midseason, the model was right 64–70% of the time (RB 68%, WR 64%, TE 70%); the WR edge fades after week 11. Last-3-game form added little. QBs: points per game only, regressing toward the middle.
- Matchups barely carry over: points a defense allowed by position in weeks 1–8 correlate 0.18 with what it allows in weeks 9–17. The remaining schedule helps a little for RBs only (in the model); the fantasy-playoff schedule predicted nothing at any position.
- Outlook per game = average of that model and Sleeper's projections for the remaining weeks (injuries, trades, depth charts), in the league's scoring. Games left = weeks Sleeper projects him to play. Lineup gain = the team's best lineup each remaining week with vs. without him.
- Trade math: a contender's win-now value moves by 75% of the gap between the usage model and a points-only forecast, capped at ±15% (QBs not at all). It counts in a team's real gain, not in what managers are assumed to perceive. Suggestions, the deadline list and player notes call out second-half risers and sell-high fallers.

**Matchup** (`app/live.py`, `app/espn.py`)
- Points come from Sleeper's matchups (re-read at most every 30 seconds). Game clocks, possession and play-by-play come from ESPN's public scoreboard and game summaries (every 20 seconds while games are on). ESPN's feed is unofficial, so it can change without notice.
- Win chance: each team's points so far plus each starter's projection for the share of his game still to play, with the Lineup page's week-to-week spread shrunk to match. Kickers and defenses use Sleeper's projected points.
- Big plays: plays that name a rostered QB/RB/WR/TE on either team ("F.Last" in ESPN's text, on his team's offense), with the kick, conversion or penalty text cut off. Each play's fantasy points use the league's scoring for passing, receiving (with the TE bonus) and rushing yards and touchdowns, interceptions and lost fumbles; a fumble counts against the player named right before it. Interceptions count only for the passer, and a play is a receiver's only when he caught the ball.
- Stat lines and score breakdowns come from Sleeper's weekly stats (which update during games) times the league's scoring settings.
- Injuries: ESPN's play text notes who "was injured during the play", and the game's injury list gets rulings made after kickoff (out, doubtful or questionable to return). The injury's clip link searches X for any video post about it, since official accounts rarely post injuries. Return touchdowns and two-point plays aren't covered.
- Clips: no free source hands out a clip per play (ESPN's game feeds carry no video, the X API charges per post read, and Reddit's API needs approval), so each play links to an X search instead: video posts from the play to 30 minutes after it, from the NFL's and his team's accounts, naming him (or, on a pass, its receiver, since captions usually name the catch). Turnovers show every video the two teams' own accounts posted in that window (not the NFL's, which posts every game's turnovers), since the defense usually posts them, often without his name or the word fumble. Injuries search any account for his full name and injury words. Open bench sections and the plays list's scroll position stay put through each refresh.

**Track record** (`app/track.py`)
- Start/sit: each completed week is replayed with that week's Sleeper projections (as Sleeper has them now, which may differ a little from before kickoff). The app's lineup is the most projected points from the players each team had that week, taxi players left out, scored with what they actually scored. QB/RB/WR/TE slots only.
- Once a week while the app runs, a snapshot goes to `data/leagues/<id>/track/`: every rostered player's second-half outlook, pace, Sleeper projection and usage model, value and sell-timing verdict, the buy-low list and your sell candidates.
- Outlooks are graded once players have played 2+ games since (average miss vs. points a game since, next to the pace and Sleeper's miss; how often risers and fallers moved the predicted way). Value calls are graded after 28 days, vs. players at the same position and value level in that snapshot.
- Suggestions shown in Trade › Find (Best partners) go to `track/suggestions.json` (each trade once). Their sides are re-valued at today's prices (a used pick counts as the player taken), and a later trade with that manager is marked.

**Draft day** (`app/draftday.py`)
- Reads the league's open rookie draft from Sleeper's public draft API (at most every 10 seconds). Pick owners come from the draft order and traded picks; a snake draft reverses even rounds.
- 300 mock drafts of the picks up to your one after next: each manager takes the best value × their position habits × their needs (as in Upcoming draft's mock drafts), with noise. You take the best value × your needs. For the column at your following pick, your next pick is skipped, so it reads "if you take someone else".
- Moving up costs (or moving down gains) the difference in market pick value between the two slots. Moving down is mocked with your pick going to a team that takes the best value.
- Replay uses the last completed rookie draft, today's values (so it knows how the class turned out), next year's pick prices, and manager habits from earlier drafts only.

**Offseason checklist** (`app/offseason.py`)
- Built from the other reports: winter value peaks by position and age (player value calendar), sell-timing verdicts, NFL contracts ending this season, pick slots the market over- or underprices and when picks usually peak, the roster room plan and other teams' likely cuts, and the buy-low list. Free agency is dated to the NFL's usual second Wednesday of March, and the rookie draft to the date of the league's last one.

**Roster room** (`app/roster.py`)
- Next season: one rookie per pick in the next draft. Taxi players past the league's taxi years come off; open taxi spots go to the lowest-valued rookies (and, if the league allows veterans on taxi, to taxi-age players who don't start).
- Anything over the roster limit (QB/RB/WR/TE spots; each kicker or defense slot takes one off) has to be cut, lowest expected value a year from now first. Taxi players can be in the cut order too, since a rookie can take their spot. IR players are left on IR.

**Rookie hit rates** (`app/rookies.py`)
- Each rookie class since 2019 is ranked by DynastyProcess's values (superflex or 1QB, to match the league) from its last weekly snapshot between mid-May and mid-July of the draft year (values.csv history). The top teams × rounds become picks 1.01, 1.02, … It's a stand-in for where players actually went in rookie drafts.
- Outcomes come from nflverse regular-season stats: positional rank by PPR points per game (7+ games), best season within his first 3. Elite = top-12 RB/WR, top-6 TE; starter = top-24 RB/WR, top-12 TE; flex = top-36 RB/WR, top-18 TE. QBs use 12/24/32 in superflex and 6/12/24 in 1QB. Hit = elite or starter; bust = not even a flex season. Only classes with 3 finished seasons count.
- So far (12-team superflex): 1st-round picks hit 67% of the time and bust 13% (picks 1–4: 85% / 5%); 2nd-rounders 27% / 50%; 3rd-rounders 18% / 73%. About 60 picks per round, so each rate is good to roughly ±12 points.
- Longevity: every QB/RB/WR/TE drafted into the NFL since 2000 who had a starter season, followed for 12 seasons. RBs peak in year 2 and half as many are still starting by year 8; WRs by year 9, TEs by year 6, and QBs keep going past year 12. Dynasty value: a position's rookie picks' total value k years later as a share of draft day; RB picks are down to about a third of it by year 5, while WR picks are worth about twice their draft-day value in years 3–5.

**Pick values** (`app/pickvalue.py`)
- The value sources price picks as early/mid/late in each round. Each tier's price is placed at the middle of its slots and interpolated, giving a price for every slot (1.01 above the early-1st price, 1.04 below).
- Next year's picks are worth the price at each slot weighted by the season simulation's chance of landing there, so a near-certain 1.01 is worth more than a generic early 1st and a pick that could land anywhere from 1.04 to 1.08 is priced across that range. This value is used everywhere (trades, timeline, draft capital).
- Picks two or more years out keep the market's generic value (that's how other managers price them) but get a rough projected range from the rebuild timeline: the original team's projected lineup rank the season before, spread wider each year out.
- Every pick shows hit and bust odds for its likely slots and how much value players taken there kept after three years (from the rookie history). That last number compares the market with itself: above about 115% the market has underpriced picks there (buy), below about 85% overpriced (sell before the draft). It's a signal, not part of the trade value.
- So far: 1.01–1.03 have hit about 87% of the time and the rest of the 1st about 58%. Late 1sts (124% of value kept) and late 2nds (126%) have been underpriced; early and mid 2nds (76–84%) and mid and late 3rds (about 62%) overpriced. Early 3rds held up better than late ones.

**When players are worth the most** (`app/seasonal.py`)
- From DynastyProcess's weekly values: each player's monthly value is divided by his centered 13-month average, which removes his long-run trend (aging, breakouts) and leaves the calendar effect. Averaged by position and age group (players worth 1,500+).
- Most groups dip in May, when the new rookie class arrives, and run high from late in the season through winter. Most swings are within ±5% (only those are mentioned in player notes); young RBs swing the most (RBs aged 24–25: about 95% of normal in October, 109% in January).

**Rookie odds by NFL draft capital** (`app/rookies.py`)
- Every QB/RB/WR/TE drafted into the NFL since 2000 with three seasons played, same hit/bust definitions as above, smoothed by position over log(overall pick). Current players' NFL pick comes from DynastyProcess's player ID table.
- RBs keep good odds deepest (about half of picks 33–64 hit); WRs are the least certain even in the top 10 (about 52% hit, 33% bust).

**Trade plan** (`app/plan.py`, `app/goalplan.py`, `app/timing.py`)
- Replays your trades in order on copies of the rosters (later trades can send on assets from earlier ones; anything traded twice is flagged and skipped), then re-runs the season simulation, the rebuild timeline and the roster-room plan with everyone's new rosters. It flags a year where the plan leaves you fewer starting-caliber QBs than before.
- Franchise score before and after: everything you own at today's values vs. the league average. Trades move value between teams, so the average doesn't change.
- Proposed plans maximize your target year's lineup points + 0.3 × (today's roster value at your lineup's points-per-value rate), so a trade must add enough points to be worth the value it gives up. 3-for-1 consolidation trades lose the most raw value. Hard limits: no fewer starting-caliber QBs that year than you need (unless you already have fewer); no more franchise-score points given up over the plan than your setting (5 by default); no trade outside 0.7–1.6× at market; partners must accept about 50%+ of the time; at most two trades with one partner.
- The search, each step: your assets that cost the goal least per unit of market value (and anything marked to sell), each partner's assets that add most, and every 1–3 for 1–2 package between them. A package whose best case (each incoming piece's gain alone, summed, plus the value swing) can't make the top 40 is skipped before its lineup is worked out. Players marked *sell* don't count toward the goal, so sending one out costs nothing; while one is still yours, only trades that move him are considered (when there are any). Among trades within 15% of the best expected gain, the one that raises your playoff odds in the target year most wins.
- *Look ahead* keeps 3 partial plans each step, each extended by its 4 best trades, lets a player the plan just got be traded on (not back to where he came from), and also runs the one-at-a-time plan; of the finished plans it keeps the one with the best playoff odds in the target year (this season: the best goal score), so it's never worse than one at a time.
- Franchise score goals: the sum of everything you own at its projected value in that year (players along the age curves, `future.asset_path`; picks keep their value until their draft, then age as rookies), without the players and picks you marked to sell. No lineup in it, so the per-asset cost and gain are exact and the search's bound only leaves out roster cuts. QB floor: starting-caliber QB players that year (picks don't count). Franchise score in a year = that sum vs. the league average of the same (100). *Best year*: a plan for each year; the earliest whose gain (in franchise-score points) is at least 75% of the biggest wins. With this league's data the gain grows the further out you aim (about +2 now, +5 in 2027, +9 in 2028, +16 in 2029), because sellable players lose value with age while picks hold theirs; plans for later years cost more lineup strength.
- When to trade (`app/timing.py`): windows over the next year (now while trades are open; before this season's deadline when it's weeks off; right after the championship; April, before the NFL draft; July; next season just before its deadline), skipping the locked stretch from the deadline to the end of the championship. Each side of a trade is projected to each window: players by their one-year age-curve change spread over the months times their position and age group's calendar index (the player calendar above), next year's picks by the pick-timing curve for their round (early 1sts their own); later classes as flat. The window where what you give buys the most vs. what you get wins if it beats the earliest allowed window by 5%; otherwise the earliest. Limits: a pick moves before its rookie draft (estimated from last year's date); win now means before this season's deadline, a later season before it starts; a trade that sends on something an earlier trade brings in comes after it; if you're in this season's playoff race (20%+ odds), a trade that weakens this season's lineup waits until after the season.
- Backup offers: the next-best trades from the same point (at least 40% of the chosen trade's expected gain), one per other manager first, then the same manager for something else. *Use this instead* reruns the plan with the trades before it and that one fixed (they're shown as *your pick*); a trade they turned down is left out of later plans.
- Saved plans (`/api/plan/saved`, in the league's `user.json`): each trade is to do, done or turned down. Checked on every load: a trade still to do whose players and picks have all moved as it says is done; one whose assets aren't where it needs them at that point in the plan (earlier trades still to do applied first, so a chain isn't flagged) is stale, with where they went. A plan this browser kept before plans moved to the server is moved up once.
- Draft targets: each pick drafted by the target year is a rookie at the position that adds most to that lineup. The round's hit rate at that position comes from past classes (Draft › Hit rates). Prospect names are KeepTradeCut's devy rankings for that class, at that position, from about the pick's projected slot (two spots of slack).

**Calendar** (`app/agenda.py`)
- League dates from Sleeper's settings and season start; the NFL draft as the last Thursday of April; the rookie draft from last year's date. Pick and player peaks come from pick timing and the player calendar above.

**Data health** (`app/health.py`)
- Lists each source, its cache time and its error, if any. Most extras fail quietly so the rest of the app keeps working.

**Trades** (`app/trade.py`, `app/suggest.py`)
- **Package value** = (Σ vᵖ)^(1/p), with p = 1.35 by default. This adds a stud premium, so two 3,000-value players don't equal one 6,000.
- **Context value** is what an asset is worth to a particular team:
  - Contenders weight win-now production more.
  - Rebuilders weight picks more and discount players nearing their position's age cliff (QB 32, RB 26, WR 28, TE 29).
  - Positional needs adjust the value up or down.
- **Acceptance** blends the other manager's tendency-adjusted context view 50/50 with the market (tilted toward their calculator if they have a clear lean). Real managers check trade calculators.
  - **Calibration:** in about 190 completed trades across two leagues, the side that gave up more value lost a median 26%. That holds even after team context, because managers' and calculators' valuations differ a lot. So the acceptance curve is gentle: a fair deal scores about 48 (a coin flip), +10% for them about 60, and a deal like that median real one about 20.
  - Labels: Likely 60+, Possible 35–59, Unlikely under 35.
  - Rejected offers aren't visible in Sleeper, so this checks plausibility, not the exact odds.
  - The threshold rises for managers who usually come out ahead.
  - Their consolidation habits are factored in.
- **Suggestions** search 1–2-for-1–3 packages for arbitrage: assets worth more to them than to you, in exchange for assets worth more to you. They are ranked by your expected gain × acceptance likelihood, and count roster cuts. Only deals they'd score 45+ are suggested, which keeps them near fair on the market. The gain comes from team context.

## Caveats
- Sleeper's API is read-only, so you send the proposals yourself in the Sleeper app.
- Every page that judges past trades (Trade history, Record book, Season Wrapped, team pages, the weekly recap and manager tendencies) uses **total return**, so "trade edge" includes hindsight. The structural tendencies (consolidation, picks, age, positions) don't depend on it. League prices use trade-day values, since they're about what managers paid at the time.
- In a young league, many managers have only a handful of trades. The tendencies are applied lightly, and the UI shows the confidence for each.
- Draft history uses DynastyProcess only, because it's the one free source with history. Its "now" values can differ from the three-source blend used elsewhere, and its weekly values can jump around, especially for fringe players.
- Usage, contracts and depth charts are free feeds. Sleeper's stats endpoint is undocumented, and OverTheCap data can lag on recent signings, so a few contracts show an end year already passed. If either feed fails, the app keeps working without breakout signals and shows a warning on the new pages.
- Leave risk ignores team context (cap space, draft capital, coaching changes). Treat "path opening" as a lead to research, not a forecast.
- The KeepTradeCut scraper depends on their page layout. If a source fails, the app uses the remaining sources and shows a warning on the dashboard.

## Data files
All local data lives in `data/` (git-ignored):
- `config.json`: settings, including a saved profile for each league you've opened.
- `leagues/<league id>/user.json`: that league's notes, value overrides and window overrides.
- `cache/`: API responses. Delete it to force a full refresh.

`site/` (also git-ignored) is the latest shared snapshot, if you've built one with `share.ps1`.

## Data sources and terms
This project isn't affiliated with or endorsed by Sleeper, FantasyCalc, KeepTradeCut, DynastyProcess, nflverse or OverTheCap. It reads their public APIs, files and web pages; the data belongs to its providers and is subject to their terms. KeepTradeCut values are read from its public rankings page (and, for calculator leans, the public pages of traded players), so check its terms before relying on that source; you can set its weight to 0 in Settings. No data is redistributed in this repository; everything is fetched and cached locally in `data/`. A [shared snapshot](#share-a-snapshot) does contain some of it (values, stats, contracts, photos), so keep it to your league.

## License
[MIT](LICENSE). This covers the code in this repository, not the data it fetches.
