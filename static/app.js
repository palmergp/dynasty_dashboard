// Front Office UI — plain JS, hash routing, no build step.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => (n == null || isNaN(n) ? "–" : Math.round(n).toLocaleString());
const pct = (n, d = 1) => (n == null ? "–" : `${n > 0 ? "+" : ""}${Number(n).toFixed(d)}%`);
const signCls = n => (n > 0.5 ? "delta-pos" : n < -0.5 ? "delta-neg" : "");
const SRC = { fantasycalc: "FC", ktc: "KTC", dynastyprocess: "DP" };
const WINDOW_LABEL = { contend: "Contender", middle: "Middle", rebuild: "Rebuilder" };

// Record uncaught errors on <body data-js-error> so smoke tests (and you) can spot them.
window.addEventListener("error", e => { document.body.dataset.jsError = e.message; });
window.addEventListener("unhandledrejection", e => { document.body.dataset.jsError = String(e.reason && e.reason.message || e.reason); });

const state = { ov: null, trade: { a: null, b: null, aGives: [], bGives: [] }, teamCache: {}, cache: {} };

// A shared snapshot (python -m app.share) runs with no server: each address reads a saved file
// instead, and only its pages are in the menus. Controls that need the server are marked
// "live-only" and hidden there.
const STATIC = window.STATIC_SITE || null;
if (STATIC) document.documentElement.classList.add("static-site");
// /api/recap?week=3 -> data/recap_week-3.json. app/share.py has the same function (key()).
const staticKey = path => {
  const [base, q = ""] = path.replace(/^\/api\//, "").split("?");
  const parts = [decodeURIComponent(base).replace(/\//g, ".")];
  parts.push(...q.split("&").filter(Boolean).sort().map(x => decodeURIComponent(x).replace("=", "-")));
  return parts.join("_").replace(/[^A-Za-z0-9_.-]/g, "");
};
async function staticApi(path, opts) {
  if (opts.method && opts.method !== "GET") throw new Error("This is a read-only snapshot, so it can't save or change anything.");
  let res;
  try { res = await fetch(`data/${staticKey(path)}.json`); }
  catch { throw new Error("Couldn't load this part of the snapshot. Check your connection and try again."); }
  // Some hosts answer a missing file with the home page instead of a 404.
  if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) throw new Error("This part isn't in the shared snapshot.");
  return res.json();
}

async function api(path, opts = {}) {
  if (STATIC) return staticApi(path, opts);
  let res;
  try {
    res = await fetch(path, {
      headers: { "Content-Type": "application/json" }, ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {  // the browser never got an answer: the server is stopped, or this device lost the network
    throw new Error("Can't reach the Front Office server. Check that it's running (.\\run.ps1) and that this device is on the same network, then try again.");
  }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200);
}
async function overview(force) {
  if (!state.ov || force) state.ov = await api("/api/overview");
  return state.ov;
}
async function teamData(rid, force) {
  if (!state.teamCache[rid] || force) state.teamCache[rid] = await api(`/api/team/${rid}`);
  return state.teamCache[rid];
}
function invalidate() {
  state.ov = null; state.teamCache = {}; state.draftsData = null; state.waiversData = null; state.rankingsData = null;
  state.pickupsData = null; state.breakoutsData = null; state.reviewData = null; state.recordsData = null; state.backtestData = null; state.seasonData = null; state.draftPrepData = null;
  state.cache = {};
}

// ---------------------------------------------------------------- help tooltips
// Any element with data-tip shows an explanation on hover and on keyboard focus.
const tipAttr = (text, focusable = true) => `data-tip="${esc(text)}"${focusable ? ' tabindex="0"' : ""}`;
const hint = (labelHtml, text) => `<span class="has-tip" ${tipAttr(text)}>${labelHtml}</span>`;
(function initHelpTips() {
  const el = document.createElement("div");
  el.className = "help-tip"; el.setAttribute("role", "tooltip"); el.hidden = true;
  document.body.append(el);
  let cur = null;
  const show = t => {
    cur = t; el.textContent = t.dataset.tip; el.hidden = false;
    const r = t.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const top = r.bottom + 8 + h > window.innerHeight ? r.top - h - 8 : r.bottom + 8;
    el.style.left = left + "px"; el.style.top = top + "px";
  };
  const hide = () => { cur = null; el.hidden = true; };
  document.addEventListener("pointerover", e => { const t = e.target.closest("[data-tip]"); if (t && t !== cur) show(t); });
  document.addEventListener("pointerout", e => { const t = e.target.closest("[data-tip]"); if (t && !t.contains(e.relatedTarget)) hide(); });
  document.addEventListener("focusin", e => { const t = e.target.closest("[data-tip]"); if (t) show(t); });
  document.addEventListener("focusout", hide);
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); });
  window.addEventListener("scroll", hide, { passive: true });
})();

const WINDOW_HELP = {
  contend: "Contender (contend score 60+): a strong starting lineup and/or record. Values production now over the future.",
  middle: "Middle (contend score 41–59): not clearly contending or rebuilding.",
  rebuild: "Rebuilder (contend score 40 or less): values youth and draft picks over current production.",
};
const TAG_HELP = {
  "Very active": "Averages 5+ trades per season.",
  "Rarely trades": "Averages 1.5 or fewer trades per season. Expect to work harder to get a deal done.",
  "Consolidator": "Usually gets back fewer, better pieces than they send. Offer one strong player for several of theirs.",
  "Depth seeker": "Usually takes back more pieces than they send. Will split a stud into several assets.",
  "Pick buyer": "Net acquirer of rookie draft picks in trades. Picks are good currency with them.",
  "Pick seller": "Net seller of rookie draft picks in trades. Ask for their picks.",
  "Buys youth": "The players they acquire are younger (value-weighted) than the ones they give up.",
  "Buys veterans": "The players they acquire are older than the ones they give up: a win-now mindset.",
  "Shark": "Has come out ahead by 8%+ per trade on average. Judged at today's values, so includes hindsight.",
  "Generous": "Has given up 8%+ more value than they got per trade on average. Judged at today's values, so includes hindsight. Room to ask for more.",
  "No trade history": "Hasn't made a trade yet, so tendencies can't be estimated.",
};
const tagHelp = t => TAG_HELP[t] || (t.startsWith("Targets ") ? `Has added ${t.slice(8)} value through trades. Players at that position are good currency with them.` : "");
const NEED_HELP = {
  "Big need": "1+ standard deviations below the league average at this position.",
  "Need": "0.5–1 standard deviations below the league average.",
  "Avg": "Within half a standard deviation of the league average.",
  "Solid": "0.5–1 standard deviations above the league average.",
  "Strength": "1+ standard deviations above the league average.",
};

const HELP = {
  contend: "0–100. Blends starting-lineup strength (win-now values), record and points scored (record counts more as the season goes on), plus trade behavior. 60+ = contender, 40 or less = rebuilder.",
  window: "Each team's competitive window, based on its contend score. Hover a badge for details. You can override any team's window on its manager page (League › Managers).",
  winnow: "Where your best possible starting lineup ranks by win-now (redraft) value. 1 = strongest lineup in the league.",
  winnowTotal: "Total win-now (redraft) value of the team's best possible starting lineup. Higher = stronger this season.",
  dynasty: "Where the total dynasty value of your rostered players ranks (draft picks not included). 1 = most valuable roster.",
  dynastyTotal: "Total blended dynasty value of every rostered player (0–10,000 scale per player), draft picks not included.",
  picks: "Where the total value of the rookie picks you own for the next 3 drafts ranks. 1 = most pick capital.",
  pickTotal: "Total value of the rookie draft picks the team owns for the next 3 drafts.",
  age: "Average roster age weighted by dynasty value, so stars count more than bench players. Lower = younger core.",
  needs: "Positions where the team is clearly below league average: starters for contenders, long-term value for rebuilders. Good targets for selling to them.",
  tendencies: "Habits detected from this manager's trade history. Hover a tag for details. With only a few trades, these are applied lightly.",
  sell: "Players worth 1,000+ who are within 6 months of their position's age cliff (QB 32, RB 26, WR 28, TE 29), or whose win-now value is 25%+ above their dynasty value. Contenders pay the most for them now.",
  outlook: "How your roster compares with the league at each position, as a z-score: 0 = league average, ±1 = one standard deviation.",
  now: "Starters' win-now value at this position vs. the rest of the league.",
  future: "Dynasty value of your top players at this position vs. the rest of the league.",
  depth: "Value of backups beyond the starters. Surplus = spare trade chips; Thin = one injury from a hole.",
  market: "How the deal looks on trade calculators: the blended market value you get vs. give, with a premium for the single best piece. Positive = you get more.",
  teamValue: "How the deal looks for your team specifically: values adjusted for your window (rebuilders favor youth and picks) and your positional needs, minus anyone you'd have to cut.",
  fit: "0–100. Combines how opposite your windows are (contender vs. rebuilder trade best), the quality of the best package found, and how often they trade.",
  // waivers
  pickups: "Players added from waivers or free agency. Each add counts once, even if the same player is added again later.",
  faab: "Total free-agent budget ($) spent on winning waiver claims.",
  hits: "Pickups that are now worth 1,000+, or were traded away while worth 1,000+. In other words, they became real dynasty assets.",
  atPickup: "Dynasty value of the players on the day they were picked up. 0 = not yet on DynastyProcess's ranked list.",
  captured: "What the pickups are worth to the team today: current value if still rostered, value on the trade date if flipped in a trade, 0 if dropped.",
  startPts: "Fantasy points these players scored in this team's starting lineup while it held them. The in-season payoff that dynasty values miss.",
  stillRostered: "Pickups the team still holds today.",
  peak: "Highest weekly value while this team held him.",
  // franchise
  franchise: "Overall team state. The total value of every rostered player plus every rookie pick the team owns (next 3 drafts), relative to the league average. 100 = average; 120 = 20% more total assets than average.",
  franchiseValue: "Total dynasty value of all rostered players plus all owned rookie picks, on the same 0–10,000-per-asset scale.",
  core: "Value of the team's 10 most valuable players: the part of the roster that wins games and anchors trades.",
  depthValue: "Value of every rostered player outside the top 10.",
  pickValue: "Value of the rookie picks the team owns for the next 3 drafts (next year's picks are tiered early/mid/late by projected finish).",
  leagueMap: "Each team's starting-lineup strength this season (across) against its total franchise value (up). The lines mark league averages and split teams into four situations.",
  heat: "Each team's strength at each position vs. the league, in standard deviations. Blue = above average, red = below. 'Now' uses starters' win-now value; 'Long-term' uses dynasty value of the top players.",
};

// ---------------------------------------------------------------- components
const windowBadge = (w, src) => `<span class="badge w-${w}" ${tipAttr(WINDOW_HELP[w] + (src === "you" ? " ✎ = set by you, not auto-detected." : " Auto-detected; change it on the manager's page."))}>${WINDOW_LABEL[w] || w}${src === "you" ? " ✎" : ""}</span>`;
const posBadge = p => `<span class="pos pos-${esc(p)}">${esc(p)}</span>`;
const tags = ts => (ts || []).map(t => `<span class="badge tag" ${tipAttr(tagHelp(t))}>${esc(t)}</span>`).join("");
const accBadge = s => `<span class="badge acc-${s.acceptance_label}" ${tipAttr(`Model estimate of how likely they are to accept, 0–100: their team-context gain (with their trade tendencies) blended 50/50 with market value. 60+ Likely, 35–59 Possible, under 35 Unlikely. Calibrated on real completed trades: a fair deal is about a coin flip.`)}>${s.acceptance_label} (${s.acceptance})</span>`;

function assetMeta(a) {
  if (a.kind === "pick") return a.tier ? `${a.tier} projected` : "";
  const bits = [];
  if (a.age != null) bits.push(`${a.age}y`);
  if (a.nfl_team) bits.push(a.nfl_team);
  if (a.injury) bits.push(`<span class="delta-neg">${esc(a.injury)}</span>`);
  if (a.taxi) bits.push("taxi");
  return bits.join(" · ");
}
function assetLine(a, opts = {}) {
  const notes = opts.notes && a.notes && a.notes.length ? `<ul class="notes">${a.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<div class="asset ${opts.cls || ""}" data-kind="${a.kind}" data-id="${esc(a.id)}">
    ${posBadge(a.pos)}
    <div class="name">${opts.nolink ? esc(a.name) : pName(a)} <span class="muted small">${assetMeta(a)}</span>${notes}</div>
    <span class="val" ${tipAttr(sourceTitle(a), false)}>${fmt(a.value)}</span>
  </div>`;
}
function sourceTitle(a) {
  const parts = Object.entries(a.sources || {}).map(([k, v]) => `${SRC[k]} ${fmt(v)}`);
  if (a.redraft) parts.push(`win-now ${fmt(a.redraft)}`);
  if (a.override != null) parts.push(`override applied`);
  return `Blended dynasty value (0–10,000 scale). ${parts.join(" · ")}`;
}
function centerBar(p, max = 30) {
  const v = Math.max(-max, Math.min(max, p)) / max * 50;
  const color = p >= 0 ? "var(--good)" : "var(--bad)";
  const style = v >= 0 ? `left:50%;width:${v}%` : `left:${50 + v}%;width:${-v}%`;
  return `<div class="center-bar"><span style="${style};background:${color}"></span></div>`;
}
function needCell(z) {
  const cls = z >= 0.5 ? "pos-bad" : z <= -0.5 ? "pos-good" : "";
  const label = z >= 1 ? "Big need" : z >= 0.5 ? "Need" : z <= -1 ? "Strength" : z <= -0.5 ? "Solid" : "Avg";
  // z is a need score: positive = below league average at this position.
  const exact = Math.abs(z) < 0.05 ? "right at the league average" : `${Math.abs(z).toFixed(2)} standard deviations ${z > 0 ? "below" : "above"} the league average`;
  return `<span class="${cls}" ${tipAttr(`${label}: ${NEED_HELP[label]} This team is ${exact}.`, false)}>${label}</span>`;
}

// ---------------------------------------------------------------- views
// ---------------------------------------------------------------- home
// This week at a glance: what to do next (worked out from the other pages), your matchup and
// season, and what's coming up. Each card loads on its own so a slow one doesn't hold the page.
Object.assign(HELP, {
  todo: "Things worth doing now, worked out from the rest of the app: your lineup, the trade deadline, free agents, what's changed, the calendar and, after the season, the offseason checklist. Each one opens the page that handles it. Using its button, or ticking its circle, checks it off: it moves to Done (tick again to undo) and stays there on every device until the advice changes.",
});
const daysUntil = d => Math.round((new Date(d + "T00:00") - new Date(new Date().toDateString())) / 864e5);
const whenTxt = d => { const n = daysUntil(d); return n < 0 ? `${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`; };
const plainWindow = w => `<span class="badge w-${w}">${WINDOW_LABEL[w] || w}</span>`;
const initials = name => esc(String(name || "?").replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+|(?=[A-Z][a-z])/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?");
const avatarHue = name => [...String(name || "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const avatar = (name, cls = "") => `<span class="avatar ${cls}" style="--hue:${avatarHue(name)}" aria-hidden="true">${initials(name)}</span>`;

async function viewHome() {
  const ov = await overview();
  const me = ov.teams.find(t => t.is_me);
  const errs = Object.entries(ov.source_errors || {});
  const warn = errs.length ? `<div class="warnbox">Some value sources failed and were skipped: ${errs.map(([k, v]) => `${k} (${esc(v)})`).join("; ")}</div>` : "";
  if (!me) return `${warn}<div class="warnbox">Couldn't find "${esc(ov.config.username)}" in this league. <a href="#/settings">Check Settings</a>.</div>${landscapeCard(ov, true)}`;
  const meT = await teamData(me.roster_id);
  const n = ov.teams.length;
  const rank = key => [...ov.teams].sort((a, b) => b[key] - a[key]).findIndex(t => t.is_me) + 1;
  const sells = meT.players.filter(p => meT.sell_candidates.includes(p.id));
  const feed = api("/api/feed");
  feed.catch(() => {});  // each card shows its own error
  setTimeout(() => { homeTodo(me, feed); homeSide(me); dashFeed(feed); dashOpportunity(me.roster_id); }, 0);
  const hr = new Date().getHours();
  const hello = hr < 5 ? "Up late" : hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
  const stat = (k, tip, v, d) => `<div class="hstat"><span class="k">${hint(k, tip)}</span><span class="v">${v}</span>${d ? `<span class="d">${d}</span>` : ""}</div>`;
  const of = r => `#${r}<small>/${n}</small>`;
  return `${warn}
  <section class="hero">
    <div class="hero-text">
      <div class="eyebrow" id="home-when">${esc(ov.league.name)} · ${ov.league.season}</div>
      <h1>${hello}, ${esc(me.manager)}</h1>
      <div class="hero-meta">${windowBadge(me.window, me.window_source)} <span>${me.wins}-${me.losses}${me.ties ? "-" + me.ties : ""}</span><span>${fmt(me.fpts)} points for</span><a href="#/team/${me.roster_id}">Your team →</a></div>
    </div>
    <div class="hero-stats">
      ${stat("Franchise", HELP.franchise, of(me.franchise_rank), `score ${me.franchise_score}`)}
      ${stat("Contend", HELP.contend, me.contend_score, "score")}
      ${stat("Win-now", HELP.winnow, of(rank("starter_redraft")), "starters")}
      ${stat("Dynasty", HELP.dynasty, of(rank("dynasty_total")), "players")}
      ${stat("Picks", HELP.picks, of(rank("pick_total")), "pick capital")}
      ${stat("Roster age", HELP.age, me.avg_age_weighted, "value-weighted")}
    </div>
  </section>
  <div class="home-grid">
    <section class="card todo-card" aria-labelledby="todo-h">
      <div class="card-head"><h2 id="todo-h">${hint("Do this next", HELP.todo)}</h2></div>
      <div id="todo" class="todo" aria-live="polite">${[1, 2, 3].map(() => `<div class="todo-item"><div class="todo-body"><div class="skel skel-line w40"></div><div class="skel skel-line w80"></div><div class="skel skel-line"></div></div></div>`).join("")}</div>
    </section>
    <div class="home-side">
      <section class="card" id="home-mu" aria-label="Matchup"><div class="card-head"><h2>Matchup</h2></div><div class="skel skel-line"></div><div class="skel skel-line w70"></div></section>
      <section class="card" id="home-season" aria-label="Your season"><div class="card-head"><h2>Your season</h2></div><div class="skel skel-line"></div><div class="skel skel-line w70"></div></section>
      <section class="card" id="home-cal" aria-label="Coming up"><div class="card-head"><h2>Coming up</h2></div><div class="skel skel-line"></div><div class="skel skel-line w70"></div></section>
    </div>
  </div>
  <div class="card" id="dash-feed"><h2>Since your last visit</h2><p class="muted">Checking for changes…</p></div>
  <div class="grid g2">
    <div class="card"><div class="card-head"><h2>${hint("Sell candidates", HELP.sell)}</h2><a class="small" href="#/deadline">Deadline sell list →</a></div>
      <p class="muted small">Aging, or producing above their dynasty price.</p>
      ${sells.length ? sells.map(a => assetLine(a, { notes: true })).join("") : `<p class="muted">None flagged.</p>`}</div>
    <div class="card"><div class="card-head"><h2>${hint("Positional outlook", HELP.outlook)}</h2><a class="small" href="#/partners">Find trades →</a></div>
      ${posTable(meT)}
      <p class="muted small">Now = starters' win-now value vs. the league. Future = dynasty value of your top players at each position. <a href="#/future">Your rebuild timeline →</a></p></div>
  </div>
  <div class="card" id="dash-opp"><h2>Free agents &amp; breakout targets</h2><p class="muted">Loading…</p></div>
  ${landscapeCard(ov)}`;
}

function landscapeCard(ov, open = false) {
  return `<details class="card fold"${open ? " open" : ""}><summary><span class="fold-title">League landscape</span>
      <span class="muted small">Every team's window, strength, picks, needs and trade habits</span></summary>
    <div class="scroll"><table>
      <thead><tr><th>Team</th><th>${hint("Window", HELP.window)}</th><th class="num">${hint("Contend", HELP.contend)}</th>
        <th class="num">${hint("Franchise", HELP.franchise)}</th><th>Record</th>
        <th class="num">${hint("Win-now", HELP.winnowTotal)}</th><th class="num">${hint("Dynasty", HELP.dynastyTotal)}</th>
        <th class="num">${hint("Picks", HELP.pickTotal)}</th><th class="num">${hint("Age", HELP.age)}</th>
        <th>${hint("Needs", HELP.needs)}</th><th>${hint("Trade tendencies", HELP.tendencies)}</th></tr></thead>
      <tbody>${ov.teams.map(t => `<tr class="click ${t.is_me ? "me" : ""}" onclick="location.hash='#/team/${t.roster_id}'">
        <td><a href="#/team/${t.roster_id}"><b>${esc(t.manager)}</b></a><div class="muted small">${esc(t.team_name)}</div></td>
        <td data-sort="${t.contend_score}">${windowBadge(t.window, t.window_source)}</td>
        <td class="num">${t.contend_score}</td>
        <td class="num">${t.franchise_score}</td>
        <td data-sort="${t.wins + 0.5 * t.ties - t.losses / 100}">${t.wins}-${t.losses}</td>
        <td class="num">${fmt(t.starter_redraft)}</td>
        <td class="num">${fmt(t.dynasty_total)}</td>
        <td class="num">${fmt(t.pick_total)}</td>
        <td class="num">${t.avg_age_weighted}</td>
        <td>${t.needs.map(p => `<span class="pos pos-${p}">${p}</span>`).join(" ") || '<span class="muted">–</span>'}</td>
        <td>${tags(t.tags)}</td></tr>`).join("")}</tbody>
    </table></div>
    <p class="muted small">Contend score blends starting-lineup strength (win-now values), record and points scored, plus trade behavior. Values are on a 0–10,000 blended scale. <a href="#/rankings">Standings →</a></p>
  </details>`;
}

// "Do this next": each source is optional; whatever loads gets ranked by how soon it matters.
// Using an item's button, or ticking its circle, checks it off: it drops to a Done list and stays
// checked on every device (the server keeps the ticks). An item's id carries its week or date and
// the players in it, so a tick lasts until the advice itself changes.
const todo = { done: {}, server: true, items: [], feedId: null };
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const todoLocalKey = () => `todo:${state.ov?.config?.league_id || ""}`;
const strHash = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7).toString(36);
async function todoLoadMarks() {
  try {
    todo.done = (await api("/api/todo")).done || {}; todo.server = true;
    // Ticks kept in this browser while the server was older move to the server once.
    let local = {};
    try { local = JSON.parse(localStorage.getItem(todoLocalKey()) || "{}"); localStorage.removeItem(todoLocalKey()); } catch { /* private mode */ }
    Object.keys(local).filter(id => !todo.done[id]).forEach(id => todoMark(id, true));
  }
  catch {  // a server started before this feature existed: keep the ticks in this browser instead
    todo.server = false;
    try { todo.done = JSON.parse(localStorage.getItem(todoLocalKey()) || "{}"); } catch { todo.done = {}; }
  }
}
function todoMark(id, on) {
  if (!id) return;
  if (on) todo.done[id] = localToday(); else delete todo.done[id];
  if (todo.server) api("/api/todo", { method: "POST", body: { id, done: on } }).catch(() => toast("Couldn't save that check mark. Is the server running?"));
  else try { localStorage.setItem(todoLocalKey(), JSON.stringify(todo.done)); } catch { /* private mode: lasts until reload */ }
}
const todoOpen = i => !i.done && !(i.id && todo.done[i.id]);

async function homeTodo(me, feedP) {
  const safe = p => Promise.resolve(p).then(x => x, () => null);
  const [L, C, D, W, F, , PL] = await Promise.all([safe(api("/api/lineup")), safe(cachedApi("calendar", "/api/calendar")),
    safe(cachedApi("deadline", "/api/deadline")), safe(pickupsData()), safe(feedP), todoLoadMarks(), safe(planStore(true))]);
  const inSeason = !!(L && L.week);
  const O = inSeason ? null : await safe(cachedApi("offseason", "/api/offseason"));
  const host = $("#todo");
  if (!host) return;
  const when = $("#home-when");
  if (when && C) when.textContent = `${state.ov.league.name} · ${C.week && inSeason ? `Week ${C.week}` : "Offseason"} · ${state.ov.league.season}`;
  const items = [];
  todo.feedId = null;
  const wk = inSeason ? `${state.ov.league.season}w${L.week}` : `d${Math.floor((Date.now() / 864e5 + 3) / 7)}`;
  const names = xs => xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
  const dot = s => (s && !/[.!?]$/.test(s) ? s + "." : s || "");

  if (D && D.deadline && D.deadline.open && (D.deadline.dates || []).length) {
    const d = D.deadline.dates[0], days = daysUntil(d);
    if (days >= 0 && days <= 28) {
      const top = D.players[0], buyer = top && (top.buyers || [])[0], ask = buyer && (buyer.asks || [])[0];
      items.push({ id: `deadline:${d}:${days <= 7 ? "final" : "soon"}:${top ? top.id : "-"}`, pri: days <= 7 ? 100 : 70, tone: days <= 7 ? "urgent" : "warn",
        kicker: `Trade deadline · ${shortDate(d)} · ${whenTxt(d)}`,
        title: top ? `Sell ${top.name}${buyer ? ` to ${buyer.manager}` : ""} before the deadline` : "The trade deadline is coming up",
        text: top ? `${ask ? `Ask for ${names(ask.get.map(a => a.name))}: ${pct(ask.gain_pct, 0)} for you, about ${ask.acceptance}% they accept. ` : ""}${dot((top.reasons || [])[0])} Your sell list has ${D.players.length} player${D.players.length === 1 ? "" : "s"}${D.players.length > 1 ? `, also ${names(D.players.slice(1, 3).map(p => p.name))}` : ""}.`
          : "Nobody on your roster is flagged to sell, so it's a good week to buy from rebuilders.",
        href: "#/deadline", cta: top ? "See the sell list" : "Deadline",
        alt: ask ? { label: "Open the deal", title: "Load this trade into the evaluator",
          run: () => openInEvaluator({ b: buyer.roster_id, aGives: [{ kind: "player", id: top.id }], bGives: ask.get.map(a => ({ kind: a.kind, id: a.id })) }) } : null });
    }
  }
  if (L && L.week && L.is_me) {
    const X = L.changes;
    if (X && X.start.length) {
      items.push({ id: `lineup:${wk}:${X.start.map(p => p.id).sort().join(",")}`, pri: 90, tone: L.flags.length ? "urgent" : "warn", kicker: `Lineup · week ${L.week}`,
        title: `Make ${X.start.length} lineup change${X.start.length === 1 ? "" : "s"} in Sleeper`,
        text: `Start ${names(X.start.map(p => p.name))}; bench ${names(X.sit.map(p => p.name))}. Projected ${L.proj_current.toFixed(1)} → ${L.proj_recommended.toFixed(1)}${L.win_current != null && L.win_current !== L.win_recommended ? `, win chance ${L.win_current}% → ${L.win_recommended}%` : ""}.`,
        href: "#/lineup", cta: "Set lineup" });
    } else if (L.flags.length) {
      items.push({ id: `flags:${wk}:${strHash(L.flags.join("|"))}`, pri: 85, tone: "urgent", kicker: `Lineup · week ${L.week}`, title: "Check your starters", text: dot(L.flags.join(". ")), href: "#/lineup", cta: "Lineup" });
    } else {
      items.push({ pri: 4, done: true, kicker: `Lineup · week ${L.week}`, title: "Your lineup is already the best one for this week", href: "#/lineup", cta: "Lineup" });
    }
  }
  if (F && !F.baseline && F.items.length) {
    const count = k => F.items.filter(x => x.kind === k).length;
    const inj = count("injury");  // the feed only reports injuries on your own roster
    const parts = [["injury", "injury update", "injury updates"], ["value", "value move", "value moves"], ["trade", "trade", "trades"],
      ["available", "newly available player", "newly available players"], ["breakout", "new breakout flag", "new breakout flags"], ["move", "notable add", "notable adds"]]
      .map(([k, one, many]) => [count(k), one, many]).filter(([c]) => c).map(([c, one, many]) => `${c} ${c === 1 ? one : many}`);
    todo.feedId = `feed:${F.since}:${F.items.length}`;
    items.push({ id: todo.feedId, pri: inj ? 80 : 40, tone: inj ? "warn" : "info", kicker: "Since your last visit",
      title: inj ? `${inj} injury update${inj === 1 ? "" : "s"} on your roster` : `${F.items.length} change${F.items.length === 1 ? "" : "s"} around your team and the league`,
      text: dot(parts.join(", ")), scroll: "#dash-feed", cta: "Review" });
  }
  const H = W && W.hot;
  if (H && H.fresh) {
    const big = H.players.filter(p => p.big);
    if (big.length) {
      const p = big[0];
      items.push({ id: `hot:${H.season}:${H.week}:${p.id}`, pri: 66, tone: "warn", kicker: `Free agents · week ${H.week}`,
        title: `${p.name} scored ${(+p.pts).toFixed(1)} and is still a free agent`,
        text: `${p.pos}${p.rank} in week ${H.week}${p.proj != null ? ` (projected ${(+p.proj).toFixed(1)})` : ""}: ${p.line}. Bid about $${p.bid.mid} ($${p.bid.lo}–$${p.bid.hi}).${big.length > 1 ? ` ${big.length - 1} more free agent${big.length === 2 ? "" : "s"} had a starter-level week.` : ""}`,
        href: "#/pickups", cta: "Free agents" });
    }
  }
  if (W && (W.suggestions || []).length) {
    const s = W.suggestions[0], a = s.asset;
    items.push({ id: `fa:${wk}:${a.id}`, pri: 60, tone: "info", kicker: "Free agents",
      title: `Add ${a.name}${s.drop ? `, drop ${s.drop.asset.name}` : ""}`,
      text: `${dot((s.why || [])[0])} Bid about $${s.bid.mid} ($${s.bid.lo}–$${s.bid.hi}).${W.suggestions.length > 1 ? ` ${W.suggestions.length - 1} more suggested add${W.suggestions.length === 2 ? "" : "s"}.` : ""}`,
      href: "#/pickups", cta: "Free agents" });
    const r = (W.rising || []).find(x => x.asset.id !== a.id);
    if (r) items.push({ id: `rising:${wk}:${r.asset.id}`, pri: 45, tone: "info", kicker: "Rising on waivers", title: `${r.asset.name} is rising`,
      text: `${dot((r.rising_why || [])[0])} Bid about $${r.bid.mid}.`, href: "#/pickups", cta: "Free agents" });
  }
  if (O && (O.phases || []).length) {
    const key = `offseason:${state.ov?.config?.league_id || ""}:${O.season}`;
    let done = {};
    try { done = JSON.parse(localStorage.getItem(key) || "{}"); } catch { /* private mode */ }
    O.phases.flatMap(p => p.items.map(i => ({ ...i, phase: p }))).filter(i => !done[i.id]).slice(0, 2).forEach((i, k) =>
      items.push({ id: `off:${O.season}:${i.id}`, pri: 78 - k, tone: k ? "info" : "warn", kicker: `Offseason · ${i.phase.title}`, title: i.title, text: i.text, href: i.link || "#/offseason", cta: "Open" }));
  }
  if (C && C.events) {
    const e = C.events.find(e => daysUntil(e.date) >= 0 && daysUntil(e.date) <= 21 && !/^Trade deadline/.test(e.title));
    if (e) items.push({ id: `cal:${e.date}:${strHash(e.title)}`, pri: 30, tone: "info", kicker: `Coming up · ${e.approx ? "around " : ""}${shortDate(e.date)}`, title: e.title, text: e.what, href: e.link || "#/calendar", cta: "Open" });
  }
  // The trade plan: its next step (it checks itself off when it happens), or what needs a look.
  const steps = PL ? PL.trades.filter(t => t.status === "todo") : [];
  const stale = steps.findIndex(t => t.stale && t.stale.length);
  if (stale >= 0) items.push({ id: `plan:stale:${strHash(JSON.stringify(steps[stale].stale))}`, pri: 72, tone: "warn", kicker: "Trade plan",
    title: "Your trade plan needs a look", text: `Trade ${stale + 1}: ${steps[stale].stale.join(" ")}`, href: "#/plan", cta: "Plan" });
  else if (steps.length) {
    // The first trade that's due now; if every one waits for a better time, the next of those.
    const due = steps.findIndex(t => !t.when || t.when.type === "now");
    const k = due >= 0 ? due : 0, t = steps[k], w = t.when;
    const offer = `${t.manager || mgrName(t.b) || "them"} ${planNames(t, t.aGives)} for ${planNames(t, t.bGives)}`;
    if (due >= 0) items.push({ id: `plan:next:${strHash(JSON.stringify([t.b, t.aGives, t.bGives]))}`, pri: w && /deadline/.test(w.when || "") ? 60 : 40, tone: "info",
      kicker: `Trade plan · next step${steps.length > 1 ? ` (trade ${k + 1} of ${steps.length})` : ""}`,
      title: `Offer ${offer}`,
      text: `${w && /deadline/.test(w.when || "") ? "Now: the deadline is close. " : ""}${t.acc ? `About ${Math.round(t.acc)}% they'd accept, when you planned it. ` : ""}It checks itself off when the trade goes through.`, href: "#/plan", cta: "Plan" });
    else items.push({ id: `plan:wait:${strHash(JSON.stringify([t.b, t.aGives, t.bGives]))}:${w.type}`, pri: 20, tone: "info",
      kicker: `Trade plan · ${w.label.toLowerCase()}`, title: `Next trade: ${w.label.toLowerCase()} (${w.when})`,
      text: `Trade ${k + 1}: offer ${offer}. ${(w.notes || [])[0] || ""}`, href: "#/plan", cta: "Plan" });
  }
  if (!items.some(i => !i.done)) items.push({ id: `trade:${wk}`, pri: 10, tone: "info", kicker: "Trade", title: "Look for a trade",
    text: "Teams whose needs fit yours, with packages to offer each.", href: "#/partners", cta: "Find trades" });

  items.sort((a, b) => b.pri - a.pri);
  todo.items = items;
  todoRender();
  host.removeAttribute("aria-live");  // announced once on load; ticks are announced by the focused button instead
}

function todoRender(focusId) {
  const host = $("#todo");
  if (!host) return;
  const items = todo.items, open = items.filter(todoOpen), closed = items.filter(i => !todoOpen(i));
  const k = i => items.indexOf(i);
  const tick = (i, on) => i.id
    ? `<button type="button" class="todo-check${on ? " on" : ""}" data-check="${esc(i.id)}" aria-pressed="${on}" aria-label="Done: ${esc(i.title)}" title="${on ? "Not done yet? Put it back" : "Done: check it off"}">${TICK}</button>`
    : `<span class="todo-check on static" title="Nothing to do here">${TICK}</span>`;
  const go = (i, cls) => i.scroll ? `<button type="button" class="${cls}" data-scroll="${k(i)}">${esc(i.cta)}</button>`
    : `<a class="${cls}" href="${i.href}" data-go="${k(i)}">${esc(i.cta)}</a>`;
  host.innerHTML = (open.length ? open.map((i, n) => `<article class="todo-item tone-${i.tone}">${tick(i, false)}
      <div class="todo-main"><div class="todo-body"><div class="kicker">${esc(i.kicker)}</div><div class="todo-title">${esc(i.title)}</div>${i.text ? `<div class="todo-text">${esc(i.text)}</div>` : ""}</div>
        <div class="todo-actions">${i.alt ? `<button type="button" data-alt="${k(i)}" title="${esc(i.alt.title || "")}">${esc(i.alt.label)}</button>` : ""}${go(i, n === 0 ? "btn primary" : "btn")}</div></div>
    </article>`).join("")
    : `<div class="todo-clear">${TICK}<div><b>All caught up</b><div class="muted small">New items show up here as news breaks and the week goes on. Meanwhile: <a href="#/partners">look for a trade</a>.</div></div></div>`)
    + (closed.length ? `<div class="todo-done-h">Done <span>${closed.length}</span></div>${closed.map(i => `<article class="todo-item is-done${i.id ? " ticked" : ""}">${tick(i, true)}
      <div class="todo-main"><div class="todo-body"><div class="kicker">${esc(i.kicker)}</div><div class="todo-title">${esc(i.title)}</div></div>${go(i, "todo-again")}</div>
    </article>`).join("")}` : "");
  if (focusId) { const b = [...host.querySelectorAll("[data-check]")].find(b => b.dataset.check === focusId); if (b) b.focus({ preventScroll: true }); }
  host.onclick = e => {
    const c = e.target.closest("[data-check]");
    if (c) {
      const id = c.dataset.check, on = !todo.done[id];
      todoMark(id, on);
      // From the keyboard, focus lands on the next open item's circle (or this one, back in the list).
      const nextOpen = on && open[open.findIndex(i => i.id === id) + 1];
      const focus = e.detail === 0 ? (nextOpen && nextOpen.id) || id : null;
      const art = c.closest(".todo-item");
      if (on && art && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        c.classList.add("on"); art.classList.add("leaving");
        setTimeout(() => todoRender(focus), 260);
      } else todoRender(focus);
      return;
    }
    const g = e.target.closest("[data-go]");
    if (g) { todoMark(items[+g.dataset.go].id, true); return; }  // the link goes on to its page
    const s = e.target.closest("[data-scroll]");
    if (s) {
      const i = items[+s.dataset.scroll];
      if (todoOpen(i)) { todoMark(i.id, true); todoRender(); }
      const t = $(i.scroll);
      if (t) t.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      return;
    }
    const a = e.target.closest("[data-alt]");
    if (a) { const i = items[+a.dataset.alt]; todoMark(i.id, true); i.alt.run(); }
  };
}

// The side cards: matchup, season, coming up.
async function homeSide(me) {
  const safe = p => Promise.resolve(p).then(x => x, () => null);
  const [M, S, C] = await Promise.all([safe(api("/api/matchup")), safe(seasonData()), safe(cachedApi("calendar", "/api/calendar"))]);
  const mu = $("#home-mu");
  if (mu) {
    if (M && M.week && M.me) {
      const A = M.me, B = M.opp, win = M.win_pct;
      const side = (T, who) => `<div class="mm-side ${who}"><span class="mm-name"><span class="mu-dot ${who}"></span> ${esc(T.manager)}</span>
        <span class="mm-pts">${T.points.toFixed(1)}</span><span class="mm-proj">${T.to_play ? `proj ${T.final.toFixed(1)}` : "final"}</span></div>`;
      mu.innerHTML = `<div class="card-head"><h2>Week ${M.week} matchup</h2>${M.games_on ? '<span class="live-pill">Live</span>' : ""}</div>
        <div class="mu-mini">${side(A, "me")}${B ? side(B, "opp") : ""}</div>
        ${B && win != null ? `<div class="probbar" role="img" aria-label="Win chance ${Math.round(win)}%"><i style="flex:${win}"></i><i style="flex:${100 - win}"></i></div>
          <div class="small muted" style="margin-top:4px">${hint("Win chance", HELP.muWin)} ${Math.round(win)}%</div>` : ""}
        <a class="card-link" href="#/matchup">Live matchup →</a>`;
    } else mu.innerHTML = `<div class="card-head"><h2>Matchup</h2></div><p class="muted small">No game for you this week.</p><a class="card-link" href="#/matchup">Matchup →</a>`;
  }
  const se = $("#home-season");
  if (se) {
    const T = S && S.teams.find(t => t.roster_id === me.roster_id);
    const rows = [];
    if (T) {
      rows.push(["Record", `${T.wins}-${T.losses}${T.ties ? "-" + T.ties : ""}`, S.weeks_left && S.weeks_left.length ? `${T.proj_wins.toFixed(1)} projected wins` : ""]);
      rows.push([hint("Playoff odds", "From simulating the rest of the season with weekly projections."), `${Math.round(T.playoff_pct)}%`, T.title_pct >= 0.5 ? `title ${Math.round(T.title_pct)}%` : ""]);
      if (S.draft_season && T.avg_slot) rows.push([`${S.draft_season} draft slot`, ord(Math.round(T.avg_slot)), "projected pick"]);
    }
    rows.push([hint("Rookie drafting", HELP.draftGrade), `<span id="home-grade">…</span>`, ""]);
    se.innerHTML = `<div class="card-head"><h2>Your season</h2><a class="small" href="#/season">Odds →</a></div>
      <dl class="kv">${rows.map(([k, v, d]) => `<dt>${k}</dt><dd><b>${v}</b>${d ? ` <span class="muted small">${d}</span>` : ""}</dd>`).join("")}</dl>`;
    draftsData().then(D => {
      const g = $("#home-grade"), r = (D.drafters.rookie || []).find(x => x.user_id === me.owner_id);
      if (g) g.innerHTML = r && r.grade ? `<a href="#/drafts/${me.roster_id}">${gradeBadge(r.grade)}</a> <span class="muted small">#${r.rank} of ${(D.drafters.rookie || []).filter(x => x.rank).length}</span>` : '<span class="muted small">not enough picks yet</span>';
    }).catch(() => { const g = $("#home-grade"); if (g) g.textContent = "–"; });
  }
  const ca = $("#home-cal");
  if (ca) {
    const up = C ? C.events.filter(e => daysUntil(e.date) >= 0).slice(0, 4) : [];
    ca.innerHTML = `<div class="card-head"><h2>Coming up</h2><a class="small" href="#/calendar">Calendar →</a></div>
      ${up.length ? `<ul class="upcoming">${up.map(e => `<li><span class="up-date"><b>${shortDate(e.date)}</b><span>${e.approx ? "around" : whenTxt(e.date)}</span></span>
        <a href="${e.link || "#/calendar"}">${esc(e.title)}</a></li>`).join("")}</ul>` : '<p class="muted small">Nothing on the calendar.</p>'}`;
  }
}

// ---------------------------------------------------------------- managers
async function viewManagers() {
  const ov = await overview();
  setTimeout(() => draftsData().then(D => {
    for (const el of $$("[data-grade-owner]")) {
      const r = (D.drafters.rookie || []).find(x => x.user_id === el.dataset.gradeOwner);
      if (r && r.grade) el.innerHTML = `<span class="muted small">Drafting</span> ${gradeBadge(r.grade)}`;
    }
  }).catch(() => {}), 0);
  const teams = [...ov.teams].sort((a, b) => (b.is_me - a.is_me) || a.franchise_rank - b.franchise_rank);
  return `<div class="page-head"><h1>Managers</h1>
    <p class="lede">Every manager in the league, you first, then by franchise rank. Open one for their roster and needs, how they trade, how they draft and their pickups.</p></div>
  <div class="mgr-grid">${teams.map(t => `<a class="mgr-card${t.is_me ? " me" : ""}" href="#/team/${t.roster_id}">
      <div class="mgr-top">${avatar(t.manager)}<div class="mgr-id"><b>${esc(t.manager)}</b>${t.is_me ? ' <span class="badge tag">you</span>' : ""}<div class="muted small">${esc(t.team_name || "")}</div></div>${plainWindow(t.window)}</div>
      <div class="mgr-stats"><div><b>${t.wins}-${t.losses}${t.ties ? "-" + t.ties : ""}</b><span>record</span></div><div><b>#${t.franchise_rank}</b><span>franchise</span></div>
        <div><b>${t.contend_score}</b><span>contend</span></div><div><b>${t.n_trades}</b><span>trade${t.n_trades === 1 ? "" : "s"}</span></div></div>
      <div class="mgr-foot"><span>${t.needs.length ? `<span class="muted small">Needs</span> ${t.needs.map(p => `<span class="pos pos-${p}">${p}</span>`).join(" ")}` : '<span class="muted small">No pressing needs</span>'}</span>
        <span data-grade-owner="${esc(t.owner_id || "")}"></span></div>
      ${(t.tags || []).length ? `<div class="mgr-tags">${t.tags.slice(0, 4).map(x => `<span class="badge tag">${esc(x)}</span>`).join("")}</div>` : ""}
    </a>`).join("")}</div>`;
}

// One manager: a header with the tabs (overview, how they trade, drafting, pickups, trades).
const MGR_TABS = [["overview", "Overview"], ["trading", "How they trade"], ["drafting", "Drafting"], ["pickups", "Pickups"], ["trades", "Trades"]];
const mgrHref = (tab, rid) => ({ overview: `#/team/${rid}`, trading: `#/team/${rid}/trading`, drafting: `#/drafts/${rid}`, pickups: `#/waivers/${rid}`, trades: `#/team/${rid}/trades` })[tab];
function managerHead(ov, t, tab) {
  const rid = t.roster_id;
  state.crumb = tab === "overview" ? [t.manager] : [[t.manager, `#/team/${rid}`], MGR_TABS.find(x => x[0] === tab)[1]];
  setTimeout(() => {
    const sw = $("#team-switch");
    if (sw) sw.onchange = e => (location.hash = mgrHref(tab, e.target.value));
    draftsData().then(D => {
      const host = $("#team-dgrade"), r = (D.drafters.rookie || []).find(x => x.user_id === t.owner_id);
      if (host && r && r.grade) host.innerHTML = `<a class="small" href="#/drafts/${rid}" ${tipAttr(HELP.draftGrade)}>Rookie drafting ${gradeBadge(r.grade)} <span class="muted">#${r.rank} of ${(D.drafters.rookie || []).filter(x => x.rank).length}</span></a>`;
    }).catch(() => {});
  }, 0);
  return `<header class="mgr-head">
    <div class="mgr-headrow">
      ${avatar(t.manager, "lg")}
      <div class="mgr-title"><h1>${esc(t.manager)} ${windowBadge(t.window, t.window_source)}</h1>
        <div class="muted">${esc(t.team_name || "")}${t.team_name ? " · " : ""}${t.wins}-${t.losses}${t.ties ? "-" + t.ties : ""} · ${fmt(t.fpts)} pts · contend score ${t.contend_score} · franchise #${t.franchise_rank} of ${ov.teams.length}</div>
        <div class="mgr-tagrow">${tags(t.tags)} <span id="team-dgrade"></span></div></div>
      <div class="mgr-actions">
        ${t.is_me ? "" : `<button class="primary" onclick='openInEvaluator({b:${rid},aGives:[],bGives:[]})'>Trade with ${esc(t.manager)}</button>`}
        <label class="field">Manager<select id="team-switch">${ov.teams.map(x => `<option value="${x.roster_id}" ${x.roster_id === rid ? "selected" : ""}>${esc(x.manager)}${x.is_me ? " (you)" : ""}</option>`).join("")}</select></label>
      </div>
    </div>
    <nav class="tabs" aria-label="${esc(t.manager)}">${MGR_TABS.map(([k, label]) => `<a href="${mgrHref(k, rid)}" class="tab${k === tab ? " on" : ""}"${k === tab ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>
  </header>`;
}

const FEED_GROUPS = [["injury", "Injuries on your roster"], ["value", "Value moves on your roster"], ["trade", "Trades"],
  ["available", "Newly available"], ["breakout", "New breakout flags"], ["move", "Notable adds elsewhere"]];
async function dashFeed(pending) {
  const host = $("#dash-feed");
  let F;
  try { F = await (pending || api("/api/feed")); } catch (e) { if (host) host.innerHTML = `<h2>Since your last visit</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$("#dash-feed")) return;
  const head = `<div class="row spread"><h2>Since your last visit${F.since ? ` <span class="muted small">(${esc(F.since.replace("T", " "))})</span>` : ""}</h2>
    ${!F.baseline ? `<button id="feed-seen">Mark all as seen</button>` : ""}</div>`;
  let body;
  if (F.baseline) body = `<p class="muted">Saved a starting point. From now on, changes show up here: value moves and injuries on your roster, trades, newly available players and new breakout flags.</p>`;
  else if (!F.items.length) body = `<p class="muted">Nothing notable has changed.</p>`;
  else body = `<div class="grid g3">${FEED_GROUPS.map(([k, label]) => {
      const xs = F.items.filter(x => x.kind === k);
      if (!xs.length) return "";
      return `<div><h3>${label} <span class="muted small">${xs.length}</span></h3><ul class="feed">${xs.slice(0, 8).map(x => `<li class="${x.mine ? "mine" : ""}">
        ${x.pos ? posBadge(x.pos) + " " : ""}${x.name ? `<b>${pName(x)}</b> ` : ""}<span class="${x.delta > 0 ? "delta-pos" : x.delta < 0 ? "delta-neg" : "muted"}">${x.date ? esc(x.date) + " · " : ""}${esc(x.text)}</span></li>`).join("")}
        ${xs.length > 8 ? `<li class="muted">+${xs.length - 8} more</li>` : ""}</ul></div>`;
    }).join("")}</div>`;
  host.innerHTML = head + body;
  const btn = $("#feed-seen");
  if (btn) btn.onclick = async () => {
    btn.disabled = true;
    await api("/api/feed/seen", { method: "POST" });
    dashFeed(); toast("Marked as seen");
    if (todo.feedId && !todo.done[todo.feedId]) { todoMark(todo.feedId, true); todoRender(); }
  };
}

// Header: when the data was last rebuilt, and a prompt when the server has newer data.
(function watchUpdates() {
  if (STATIC) {  // a snapshot never changes: say when it was taken
    const d = new Date(STATIC.built), el = $("#updated");
    const when = isNaN(d) ? STATIC.built : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    const day = isNaN(d) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const label = day && when.startsWith(day) ? `${esc(day)}<span class="snap-yr">${esc(when.slice(day.length))}</span>` : esc(when);  // phones drop the year
    if (el) el.innerHTML = `<span class="chip snap-chip" ${tipAttr(`A read-only copy of Front Office from ${when}. Values, rosters, odds and stats are as of then; nothing here updates or saves.`)}>Snapshot · ${label}</span>`;
    return;
  }
  let seen = null, version = null;
  const ago = s => { const m = Math.round((Date.now() / 1000 - s) / 60); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
  async function tick() {
    try {
      const s = await api("/api/status");
      const el = $("#updated");
      if (!el || !s.built) return;
      if (seen === null) seen = s.built;
      if (version === null) version = s.version;
      if (s.restart_needed) {  // the server's own code changed after it started: only a restart picks it up
        el.innerHTML = `<span class="chip on" ${tipAttr("The app's server code was updated after the server started. Stop it and start it again (.\\run.ps1), then reload the page.")}>Restart the server to update</span>`;
        return;
      }
      if (s.version && version && s.version !== version) {  // the app itself was updated: this tab runs old code
        el.innerHTML = `<button class="chip on" id="new-version">New version · reload</button>`;
        $("#new-version").onclick = () => location.reload();
        return;
      }
      el.innerHTML = s.built > seen
        ? `<button class="chip on" id="new-data">New data · refresh</button>`
        : `Updated ${ago(s.built)}`;
      const b = $("#new-data");
      if (b) b.onclick = () => { seen = s.built; invalidate(); route(); tick(); };
    } catch {}
  }
  tick();
  setInterval(tick, 60000);
})();

function risingLine(r, short) {
  const a = r.asset, why = short ? r.rising_why.slice(0, 1) : r.rising_why;
  return `<div class="asset">${posBadge(a.pos)}<div class="name">${pName(a)} <span class="muted small">${assetMeta(a)}</span>
    <ul class="notes" style="margin:2px 0 0">${why.map(w => `<li>${esc(w)}</li>`).join("")}</ul></div>
    <span class="val small"><b>bid ~$${r.bid.mid}</b><br><span class="muted">$${r.bid.lo}–$${r.bid.hi}</span></span></div>`;
}

async function dashOpportunity(me) {
  const host = $("#dash-opp");
  let W, B;
  try { [W, B] = await Promise.all([pickupsData(), breakoutsData()]); }
  catch (e) { if (host) host.innerHTML = `<h2>Free agents &amp; breakout targets</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$("#dash-opp")) return;
  const targets = B.players.filter(r => r.owner_rid != null && r.owner_rid !== me && r.value < 4000).slice(0, 4);
  const line = (a, right) => `<div class="asset">${posBadge(a.pos)}<div class="name">${pName(a)} <span class="muted small">${assetMeta(a)}</span>
    <div>${sigChips(a)}</div></div><span class="val small">${right}</span></div>`;
  $("#dash-opp").innerHTML = `<div class="card-head"><h2>Free agents &amp; breakout targets</h2><a class="small" href="#/pickups">All free agents →</a></div><div class="grid g3">
    <div><h3>${hint("Rising on waivers", HELP.rising)}</h3>
      ${W.rising.slice(0, 4).map(r => risingLine(r, true)).join("") || '<p class="muted">Nobody rising right now.</p>'}</div>
    <div><h3>${hint("Best adds for you", HELP.pickupScore)}</h3>
      ${W.suggestions.slice(0, 4).map(s => line(s.asset, `${hint("score", HELP.pickupScore)} ${fmt(s.score)}<br><span class="muted">bid ~$${s.bid.mid}</span>`)).join("") || '<p class="muted">Nobody beats your weakest player right now.</p>'}</div>
    <div><h3>${hint("Buy before the breakout", "Players on other rosters (worth under 4,000) with the highest breakout scores.")}</h3>
      ${targets.map(r => line(r, `${hint("breakout", HELP.breakout)} ${r.breakout}<br><span class="muted">${esc(r.owner)}</span>`)).join("") || '<p class="muted">None flagged.</p>'}
      <p><a href="#/breakouts">All breakouts →</a></p></div>
  </div>`;
}

function posTable(t) {
  if (!t) return "";
  return `<table data-nosort><thead><tr><th>Pos</th><th>${hint("Now", HELP.now)}</th><th>${hint("Future", HELP.future)}</th><th>${hint("Depth", HELP.depth)}</th></tr></thead><tbody>
    ${["QB", "RB", "WR", "TE"].map(p => `<tr><td>${posBadge(p)}</td><td>${needCell(t.need_now[p])}</td><td>${needCell(t.need_future[p])}</td>
      <td>${t.depth_z[p] >= 0.8 ? '<span class="pos-good">Surplus</span>' : t.depth_z[p] <= -0.8 ? '<span class="pos-bad">Thin</span>' : '<span class="muted">Avg</span>'}</td></tr>`).join("")}
  </tbody></table>`;
}

function suggestionCard(s, partnerRid) {
  const me = s.eval.sides[0], them = s.eval.sides[1];
  return `<div class="sugg">
    <div class="sides">
      <div><div class="side-h">You give</div>${s.give.map(a => assetLine(a)).join("")}</div>
      <div><div class="side-h">You get</div>${s.get.map(a => assetLine(a)).join("")}</div>
    </div>
    <div class="row spread small" style="margin-top:6px">
      <span>${hint("Market", HELP.market)}: <b class="${signCls(s.eval.market.pct)}">${pct(s.eval.market.pct)}</b> for you</span>
      <span>${hint("Your team value", HELP.teamValue)}: <b class="${signCls(me.gain_pct)}">${pct(me.gain_pct)}</b></span>
      <span>Their acceptance: ${accBadge(them)}</span>
      <button onclick='openInEvaluator(${JSON.stringify({ b: partnerRid, aGives: s.give.map(a => ({ kind: a.kind, id: a.id })), bGives: s.get.map(a => ({ kind: a.kind, id: a.id })) })})'>Open in evaluator</button>
    </div>
    ${s.why.length || them.acceptance_reasons.length ? `<ul class="notes">${[...s.why, ...them.acceptance_reasons].map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
  </div>`;
}

// The partners ranked by fit down the side; the one you pick, with its packages, beside them.
state.ptSel = state.ptSel ?? null;
const partnerItem = (p, i) => {
  const on = p.roster_id === state.ptSel, n = p.suggestions.length;
  return `<button type="button" class="pt-item${on ? " on" : ""}" data-pt="${p.roster_id}" aria-pressed="${on}">
    <span class="pt-rank">${i + 1}</span>
    <span class="pt-name"><b>${esc(p.manager)}</b> <span class="badge w-${p.window}">${WINDOW_LABEL[p.window] || p.window}</span>
      <span class="pt-n muted small">${n ? `${n} package${n === 1 ? "" : "s"}` : "no packages"}</span></span>
    <span class="pt-fit"><span class="muted small">fit</span> <b>${p.fit}</b></span></button>`;
};
const partnerDetail = (p, i) => `<div class="row spread">
    <div><h2>${i + 1}. <a href="#/team/${p.roster_id}">${esc(p.manager)}</a> ${windowBadge(p.window)} <span class="muted small">contend ${p.contend_score}</span></h2></div>
    <div class="stat"><div class="k">${hint("Partner fit", HELP.fit)}</div><div class="v">${p.fit}</div></div>
  </div>
  <ul class="notes">${p.reasons.map(r => `<li>${esc(r)}</li>`).join("")}</ul>
  ${p.suggestions.length ? p.suggestions.map(s => suggestionCard(s, p.roster_id)).join("") : `<p class="muted">No packages found that help you and that they'd plausibly accept.</p>`}`;
async function viewPartners() {
  const [ov, partners] = await Promise.all([overview(), api("/api/suggestions")]);
  const me = ov.teams.find(t => t.is_me);
  if (!partners.some(p => p.roster_id === state.ptSel)) state.ptSel = partners.length ? partners[0].roster_id : null;
  const i = partners.findIndex(p => p.roster_id === state.ptSel);
  setTimeout(() => wirePartners(partners), 0);
  return `<div class="card"><h1>Best trade partners</h1>
    <p class="muted">You're set as a <b>${WINDOW_LABEL[me.window]}</b>. Suggestions look for value arbitrage: assets worth more to them than to you
      (e.g. aging producers to contenders) for assets worth more to you (youth, picks). They're tuned by each manager's trade history.
      Acceptance is a model estimate, not a guarantee.</p></div>
    ${partners.length ? `<div class="pt-wrap">
      <div class="card pt-list" data-nofold><h2>${hint("Partners by fit", HELP.fit)}</h2>
        <div class="pt-items">${partners.map(partnerItem).join("")}</div></div>
      <div class="card" id="pt-detail" data-nofold aria-live="polite">${partnerDetail(partners[i], i)}</div>
    </div>` : `<div class="card"><p class="muted">No trade partners found.</p></div>`}`;
}
function wirePartners(partners) {
  $$("[data-pt]").forEach(b => b.onclick = () => {
    state.ptSel = +b.dataset.pt;
    const i = partners.findIndex(p => p.roster_id === state.ptSel), host = $("#pt-detail");
    if (i < 0 || !host) return;
    $$("[data-pt]").forEach(x => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
    host.innerHTML = partnerDetail(partners[i], i);
    const top = host.getBoundingClientRect().top;
    if (top < 0 || top > innerHeight * 0.6) host.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  });
}

// ---------------------------------------------------------------- evaluator
function openInEvaluator(x) {
  state.trade = { a: state.ov.me, b: x.b, aGives: x.aGives, bGives: x.bGives };
  location.hash = "#/trade";
}
window.openInEvaluator = openInEvaluator;

async function viewTrade() {
  const ov = await overview();
  const tr = state.trade;
  if (tr.a == null) tr.a = ov.me ?? ov.teams[0].roster_id;
  if (tr.b == null || tr.b === tr.a) tr.b = ov.teams.find(t => t.roster_id !== tr.a).roster_id;
  const [ta, tb] = await Promise.all([teamData(tr.a), teamData(tr.b)]);
  const opts = sel => ov.teams.map(t => `<option value="${t.roster_id}" ${t.roster_id === sel ? "selected" : ""}>${esc(t.manager)}${t.is_me ? " (you)" : ""}</option>`).join("");
  const picker = (t, side) => {
    const chosen = new Set(tr[side].map(x => x.kind + ":" + x.id));
    const all = [...t.players, ...t.picks];
    return `<input class="filter" data-side="${side}" placeholder="Filter…" style="width:100%;margin-bottom:6px">
      <div class="picker" data-side="${side}">${all.map(a => assetLine(a, { cls: chosen.has(a.kind + ":" + a.id) ? "sel" : "", nolink: true })).join("")}</div>`;
  };
  setTimeout(() => { wireTrade(); loadScout(ov, tb); }, 0);
  return `<div class="grid g2">
    <div class="card"><div class="row spread"><h2>Team A gives</h2><select id="team-a">${opts(tr.a)}</select></div>${picker(ta, "aGives")}</div>
    <div class="card"><div class="row spread"><h2>Team B gives</h2><select id="team-b">${opts(tr.b)}</select></div>${picker(tb, "bGives")}</div>
  </div>
  <div class="card" id="scout"><h2>Scouting ${esc(tb.manager)}</h2><p class="muted small">Loading…</p></div>
  <div class="row" style="margin-bottom:12px">
    <button id="clear-trade">Clear</button>
    <button id="suggest-b" class="primary" ${tr.a !== ov.me ? "disabled title='Suggestions are generated for your team as Team A'" : ""}>Suggest trades with Team B</button>
  </div>
  <div id="trade-result"></div><div id="trade-sugg"></div>`;
}

function wireTrade() {
  const tr = state.trade;
  $("#team-a").onchange = e => { tr.a = +e.target.value; tr.aGives = []; if (tr.a === tr.b) tr.b = null; route(); };
  $("#team-b").onchange = e => { tr.b = +e.target.value; tr.bGives = []; if (tr.a === tr.b) tr.a = null; route(); };
  $("#clear-trade").onclick = () => { tr.aGives = []; tr.bGives = []; route(); };
  $$(".filter").forEach(inp => inp.oninput = () => {
    const q = inp.value.toLowerCase();
    $$(`.picker[data-side="${inp.dataset.side}"] .asset`).forEach(el => el.hidden = q && !el.textContent.toLowerCase().includes(q));
  });
  $$(".picker").forEach(p => p.onclick = e => {
    const el = e.target.closest(".asset"); if (!el) return;
    const list = tr[p.dataset.side];
    const i = list.findIndex(x => x.kind === el.dataset.kind && x.id === el.dataset.id);
    if (i >= 0) list.splice(i, 1); else list.push({ kind: el.dataset.kind, id: el.dataset.id });
    el.classList.toggle("sel", i < 0);
    runEval();
  });
  const sb = $("#suggest-b");
  if (sb) sb.onclick = async () => {
    $("#trade-sugg").innerHTML = `<p class="muted">Generating…</p>`;
    const list = await api(`/api/suggestions?partner=${tr.b}&limit=6`);
    $("#trade-sugg").innerHTML = `<div class="card"><h2>Suggested packages</h2>${list.length ? list.map(s => suggestionCard(s, tr.b)).join("") : '<p class="muted">Nothing found.</p>'}</div>`;
  };
  runEval();
}

// Team B at a glance: what they need, how they trade, and which calculator to build the offer on.
const CALC_NAME = { ktc: "KeepTradeCut", dynastyprocess: "DynastyProcess", fantasycalc: "FantasyCalc" };
const WINDOW_PLAY = {
  contend: "Contending: pays for players who help now. Sell them producing veterans; ask for picks and young players.",
  rebuild: "Rebuilding: wants youth and picks. Sell them young players and picks; ask for their veterans.",
  middle: "In the middle: could go either way, so lead with whatever fills a need.",
};
async function loadScout(ov, t) {
  let S = null;
  try { S = await api(`/api/scout?b=${t.roster_id}&a=${state.trade.a}`); } catch (e) { /* the card works without it */ }
  const host = $("#scout");
  if (!host || state.trade.b !== t.roster_id) return;
  const rank = k => `${1 + ov.teams.filter(x => x[k] > t[k]).length}/${ov.teams.length}`;
  const need = d => Object.entries(d || {}).filter(([, v]) => v >= 0.5).sort((x, y) => y[1] - x[1]).map(([p]) => posBadge(p)).join(" ");
  const td = t.tendencies || {}, C = S && S.calc, G = S && S.gaps, O = S && S.odds;
  const res = v => v == null ? "–" : `<span class="${signCls(v)}">${pct(v, 0)}</span>`;
  const calc = C && C.lean
    ? `<p>Trades by <b>${CALC_NAME[C.lean]}</b> <span class="badge ${C.strength >= 0.5 ? "acc-Likely" : "acc-Possible"}" ${tipAttr(HELP.calcLean)}>${C.strength >= 0.5 ? "clear" : "likely"} lean</span></p>
       <p class="small">Over ${C.n} trades their side averaged ${res(C.avg_gain.ktc)} on KTC and ${res(C.avg_gain.dynastyprocess)} on DP. Build offers that look fair on ${CALC_NAME[C.lean]}.
         ${C.lean === "dynastyprocess" ? "DP values stars more steeply than KTC, so they'll pay up for one stud over several pieces." : "KTC values depth closer to stars than DP, so several good pieces can buy a stud."}</p>
       ${G && G.offer.length ? `<p class="small"><b>Offer:</b> ${SRC[C.lean]} rates these of yours above the consensus: ${G.offer.map(x => `${pName(x)} <span class="delta-pos">+${x.pct}%</span>`).join(", ")}.</p>` : ""}
       ${G && G.ask.length ? `<p class="small"><b>Ask for:</b> it rates these of theirs below: ${G.ask.map(x => `${pName(x)} <span class="delta-neg">${x.pct}%</span>`).join(", ")}.</p>` : ""}`
    : C && C.n ? `<p class="small">${C.n < S.min_trades ? `Only ${C.n} trade${C.n === 1 ? "" : "s"}, too few to tell.` : `No clear lean over ${C.n} trades.`}
        Their side averaged ${res(C.avg_gain.ktc)} on KTC and ${res(C.avg_gain.dynastyprocess)} on DP.</p>`
    : `<p class="small muted">${S && S.calc_error ? "KTC history unavailable." : "No trades to judge by yet."}</p>`;
  host.innerHTML = `<div class="row spread"><h2>Scouting ${esc(t.manager)} ${windowBadge(t.window, t.window_source)}</h2><a class="small" href="#/team/${t.roster_id}">Full profile →</a></div>
    <div class="muted small">${t.wins}-${t.losses}${t.ties ? "-" + t.ties : ""} · contend score ${t.contend_score} · win-now ${rank("starter_redraft")} · dynasty ${rank("dynasty_total")} · picks ${rank("pick_total")}
      ${O ? ` · playoff odds ${Math.round(O.playoff_pct)}% · title ${Math.round(O.title_pct)}%` : ""}</div>
    <div class="grid g3" style="margin-top:10px">
      <div><h3>${hint("Needs", HELP.needs)}</h3>
        <p class="small">${WINDOW_PLAY[t.window] || ""}</p>
        <p class="small">Now: ${need(t.need_now) || '<span class="muted">nothing pressing</span>'}<br>Later: ${need(t.need_future) || '<span class="muted">nothing pressing</span>'}
          ${t.surplus && t.surplus.length ? `<br>Deep at: ${t.surplus.map(posBadge).join(" ")} <span class="muted">(ask for one)</span>` : ""}</p></div>
      <div><h3>${hint("How they trade", HELP.tendencies)}</h3>
        ${td.tags && td.tags.length ? `<div>${tags(td.tags)}</div>` : ""}
        ${(td.notes || []).length ? `<ul class="notes">${td.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : '<p class="small muted">No trade history yet.</p>'}
        ${t.manager_note ? `<p class="small"><b>Your note:</b> ${esc(t.manager_note)}</p>` : ""}
        ${S && S.offers && S.offers.length ? `<p class="small"><b>Offers logged</b> (<a href="#/offers">log</a>):</p><ul class="notes">${S.offers.slice(0, 4).map(o =>
          `<li>${esc(o.date)}: ${o.sent_by === "them" ? `they offered ${o.get.map(a => esc(a.name)).join(" + ")} for your ${o.give.map(a => esc(a.name)).join(" + ")}` : `you offered ${o.give.map(a => esc(a.name)).join(" + ")} for ${o.get.map(a => esc(a.name)).join(" + ")}`}
            (<span class="${signCls(o.then.pct)}">${pct(o.then.pct, 0)}</span> for you then) · ${esc(o.outcome_label.toLowerCase())}</li>`).join("")}</ul>` : ""}</div>
      <div><h3>${hint("Calculator", HELP.calcLean)}</h3>${calc}
        <p class="muted small">From their past trades (and offers you've logged), valued on each calculator on that date. FantasyCalc keeps no history, so it can't be checked.</p></div>
    </div>`;
  // Mark the over- and underrated assets in the pickers too.
  if (G) for (const [side, xs, cls] of [["aGives", G.offer, "delta-pos"], ["bGives", G.ask, "delta-neg"]])
    for (const x of xs) {
      const el = $(`.picker[data-side="${side}"] .asset[data-kind="${x.kind}"][data-id="${CSS.escape(x.id)}"] .name`);
      if (el) el.insertAdjacentHTML("beforeend", ` <span class="small ${cls}" ${tipAttr(`${CALC_NAME[G.source]}, which ${t.manager} seems to trade by, rates ${x.kind === "pick" ? "this pick" : "him"} ${x.pct > 0 ? "+" : ""}${x.pct}% vs. the consensus.`)}>${SRC[G.source]} ${x.pct > 0 ? "+" : ""}${x.pct}%</span>`);
    }
}

async function runEval() {
  const tr = state.trade, out = $("#trade-result");
  if (!out) return;
  if (!tr.aGives.length && !tr.bGives.length) { out.innerHTML = `<p class="muted">Click players or picks on either side to build a trade.</p>`; return; }
  const tok = state.evalTok = (state.evalTok || 0) + 1;  // later async cards check they're still for this trade
  let r;
  try { [r] = await Promise.all([api("/api/evaluate", { method: "POST", body: { a_rid: tr.a, a_gives: tr.aGives, b_rid: tr.b, b_gives: tr.bGives } }), planStore().catch(() => null)]); }
  catch (e) { out.innerHTML = `<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (tok !== state.evalTok) return;
  const [A, B] = r.sides;
  const side = (s, gets) => `<div class="card">
    <div class="row spread"><h2>${esc(s.manager)} ${windowBadge(s.window)}</h2>${accBadge(s)}</div>
    <div class="muted small">Receives</div>${gets.map(a => assetLine(a, { notes: true })).join("") || '<p class="muted">Nothing</p>'}
    <table style="margin-top:8px"><tbody>
      <tr><td>Value to this team (team context)</td><td class="num">${fmt(s.gets_value)} vs ${fmt(s.gives_value)}</td><td class="num ${signCls(s.gain_pct)}">${pct(s.gain_pct)}</td></tr>
      <tr><td>Starting lineup (win-now)</td><td class="num">${fmt(s.impact.lineup_before)} → ${fmt(s.impact.lineup_after)}</td><td class="num ${signCls(s.impact.lineup_delta_pct)}">${pct(s.impact.lineup_delta_pct)}</td></tr>
      <tr><td>Roster age (value-weighted)</td><td class="num">${s.impact.age_before} → ${s.impact.age_after}</td><td></td></tr>
      <tr><td>Pick capital change</td><td></td><td class="num ${signCls(s.impact.pick_value_delta)}">${s.impact.pick_value_delta > 0 ? "+" : ""}${fmt(s.impact.pick_value_delta)}</td></tr>
    </tbody></table>
    <div class="small" style="margin-top:6px"><b>${esc(s.verdict)}</b></div>
    ${s.acceptance_reasons.length ? `<ul class="notes">${s.acceptance_reasons.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
  </div>`;
  out.innerHTML = `<div class="card">
      <div class="row spread">
        <div><div class="muted small">Market verdict (blended values, consolidation-adjusted)</div>
          <div class="verdict">${esc(r.market.verdict)}</div>
          <div class="muted">${esc(A.manager)} gets ${fmt(r.market.a_gets)} · ${esc(B.manager)} gets ${fmt(r.market.b_gets)} · <span class="${signCls(r.market.pct)}">${pct(r.market.pct)}</span> for ${esc(A.manager)}</div></div>
        <div style="min-width:320px">
          ${Object.entries(r.by_source).map(([k, v]) => `<div class="row" style="gap:8px;margin:3px 0"><span style="width:36px" class="small">${SRC[k]}</span>
            <div style="flex:1">${centerBar(v.pct)}</div><span class="small ${signCls(v.pct)}" style="width:52px;text-align:right">${pct(v.pct, 0)}</span></div>`).join("")}
          <div class="muted small">Per-source result for ${esc(A.manager)}</div>
        </div>
      </div>
      ${r.notes.length ? `<ul class="notes">${r.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    </div>
    ${tr.a === state.ov.me && (tr.aGives.length || tr.bGives.length) ? `<div class="row" style="margin:0 0 12px"><button id="plan-add">Add to trade plan</button>
      ${tr.aGives.length && tr.bGives.length ? `<button id="offer-log">Log as an offer</button>` : ""}
      <span class="muted small">Line up several trades and see what they do together on <a href="#/plan">Plan</a>${loadPlan().length ? ` (${loadPlan().length} in your plan)` : ""}. Got this offer, or sent it? Log it for their profile.</span></div>
      ${tr.aGives.length && tr.bGives.length ? offerFormHTML() : ""}` : ""}
    <div class="grid g2">${side(A, r.b_gives)}${side(B, r.a_gives)}</div>
    ${tr.aGives.length && tr.bGives.length ? `<div class="card"><div class="row spread"><div><h2>Counter-offer</h2>
      <p class="muted small">The smallest changes that make this work for both sides: ${esc(A.manager)} gains at least 3% in team-context value, and ${esc(B.manager)} would accept about 45%+ of the time.</p></div>
      <button id="counter-btn" class="primary">Make it work for both sides</button></div><div id="counter-out"></div></div>` : ""}
    <div class="card" id="impact-out"><h2>Season impact</h2><p class="muted small">Simulating the rest of the season with and without the trade…</p></div>
    ${tr.aGives.length && tr.bGives.length ? `<div class="card"><div class="row spread"><div><h2>Message to send</h2>
      <p class="muted small">A short note for ${esc(B.manager)} on why the deal helps them: their needs, lineup and playoff odds, and the calculator that has them ahead. Only points in their favor; nothing about your gain.</p></div>
      <button id="pitch-btn">Write a message</button></div><div id="pitch-out"></div></div>` : ""}`;
  const cb = $("#counter-btn");
  if (cb) cb.onclick = runCounter;
  const pb = $("#pitch-btn");
  if (pb) pb.onclick = runPitch;
  wireOfferForm(tr);
  const pa = $("#plan-add");
  if (pa) pa.onclick = async () => {
    try { await planStore(); } catch (e) { toast(`Couldn't load your plan: ${e.message}`); return; }
    const plan = loadPlan();
    plan.push(planEntry(tr.b, r.a_gives, r.b_gives, { acc: B.acceptance, manager: B.manager }));
    await savePlan(plan);
    toast(`Added to your trade plan (${plan.length} trade${plan.length === 1 ? "" : "s"})`);
    runEval();
  };
  loadImpact(tok);
}

// ---------------------------------------------------------------- team
async function viewTeam(rid, sub) {
  const ov = await overview();
  rid = rid ? +rid : ov.me ?? ov.teams[0].roster_id;
  const t = await teamData(rid);
  const tab = sub === "trading" || sub === "trades" ? sub : "overview";
  setTimeout(() => wireTeam(t, tab), 0);
  const body = tab === "trading" ? teamTrading(t) : tab === "trades" ? teamTrades(t) : teamOverview(t);
  return managerHead(ov, t, tab) + body;
}

// A player's model notes, folded under a count so long tables stay scannable.
const noteFold = notes => notes && notes.length ? `<details class="note-fold"><summary>${notes.length} note${notes.length === 1 ? "" : "s"}</summary><ul class="notes">${notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul></details>` : "";

function teamOverview(t) {
  const td = t.tendencies || {};
  return `<div class="grid g2">
    <div class="card"><div class="card-head"><h2>Roster</h2><span class="muted small">${t.players.length} players · ${fmt(t.players.reduce((s, a) => s + (a.value || 0), 0))} total value</span></div>
    <div class="scroll"><table>
      <thead><tr><th></th><th>Player</th><th class="num">Value</th><th class="num">Win-now</th><th class="num">FC</th><th class="num">KTC</th><th class="num">DP</th></tr></thead>
      <tbody>${t.players.map(a => `<tr>
        <td>${posBadge(a.pos)}</td>
        <td><b>${playerLink(a.id, a.name)}</b> ${a.starter ? '<span class="badge tag">starter</span>' : ""}${t.sell_candidates.includes(a.id) ? ' <span class="badge w-rebuild">sell?</span>' : ""}${a.breakout >= 35 ? ` <span class="badge tag" ${tipAttr(HELP.breakout)}>breakout ${a.breakout}</span>` : ""}
          <div class="muted small">${assetMeta(a)}</div>
          ${a.user_note ? `<ul class="notes"><li><b>You:</b> ${esc(a.user_note)}</li></ul>` : ""}
          ${noteFold(a.notes)}</td>
        <td class="num"><b>${fmt(a.value)}</b></td><td class="num">${fmt(a.redraft)}</td>
        <td class="num">${fmt(a.sources.fantasycalc)}</td><td class="num">${fmt(a.sources.ktc)}</td><td class="num">${fmt(a.sources.dynastyprocess)}</td></tr>`).join("")}</tbody>
    </table></div>
    <h3>Draft picks</h3>${t.picks.map(a => assetLine(a)).join("") || '<p class="muted">None</p>'}
    </div>
    <div>
      <div class="card"><div class="card-head"><h2>Needs</h2></div>
        <p class="small">${WINDOW_PLAY[t.window] || ""}</p>
        ${posTable(t)}
        ${t.surplus && t.surplus.length ? `<p class="small">Deep at ${t.surplus.map(posBadge).join(" ")}: ${t.is_me ? "trade from strength" : "ask for one"}.</p>` : ""}
        <label class="field live-only" style="margin-top:10px">${hint("Window", HELP.window)}
          <select id="window-set">
            <option value="">Auto (${t.window_source === "auto" ? WINDOW_LABEL[t.window] : "model"})</option>
            ${["contend", "middle", "rebuild"].map(w => `<option value="${w}" ${t.window_source === "you" && t.window === w ? "selected" : ""}>${WINDOW_LABEL[w]}</option>`).join("")}
          </select></label></div>
      <div class="card"><div class="card-head"><h2>How they trade</h2><a class="small" href="#/team/${t.roster_id}/trading">More →</a></div>
        ${(td.notes || []).length ? `<ul class="notes" style="color:var(--text);font-size:13px">${td.notes.slice(0, 4).map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : '<p class="muted small">No trades to judge by yet.</p>'}
        ${t.manager_note ? `<p class="small"><b>Your note:</b> ${esc(t.manager_note)}</p>` : ""}</div>
      <div class="card"><div class="card-head"><h2>Recent trades</h2><a class="small" href="#/team/${t.roster_id}/trades">All ${t.trades.length} →</a></div>
        ${t.trades.length ? t.trades.slice(-2).reverse().map(tradeBlock).join("") : '<p class="muted">No trades.</p>'}</div>
    </div>
  </div>`;
}

function teamTrading(t) {
  const td = t.tendencies || {};
  const aff = (label, v, hint) => `<tr><td>${label}</td><td style="width:45%">${centerBar(v * 100, 100)}</td><td class="num small">${v > 0 ? "+" : ""}${(v ?? 0).toFixed(2)}</td><td class="muted small">${hint}</td></tr>`;
  return `<div class="grid g2">
    <div>
      <div class="card"><h2>${hint("Manager profile", HELP.tendencies)}</h2>
        <ul class="notes" style="color:var(--text);font-size:13px">${(td.notes || []).map(n => `<li>${esc(n)}</li>`).join("") || '<li class="muted">No trades to judge by yet.</li>'}</ul>
        ${td.n_trades ? `<table data-nosort style="margin-top:8px"><tbody>
          ${aff("Consolidation", td.consolidation, "+ gets fewer, better pieces")}
          ${aff("Pick appetite", td.pick_affinity, "+ buys picks")}
          ${aff("Youth appetite", td.youth_affinity, "+ gets younger")}
          ${["QB", "RB", "WR", "TE"].map(p => aff(`${p} appetite`, td.pos_affinity[p], `+ adds ${p} value`)).join("")}
          ${aff("Trade edge", Math.max(-1, Math.min(1, td.value_edge * 4)), "+ wins trades (total return)")}
        </tbody></table>
        <p class="muted small">Confidence ${Math.round(td.confidence * 100)}%, based on ${td.n_trades} trade(s). The trade edge is by ${hint("total return", HELP.totalReturn)}: points scored plus value kept or cashed out, so it includes hindsight.</p>` : ""}
      </div>
      <div class="card live-only"><h2>Your notes on ${t.is_me ? "yourself" : esc(t.manager)}</h2>
        <textarea id="mgr-note" placeholder="e.g. Loves Bills players, slow to respond, always counters…">${esc(t.manager_note)}</textarea>
        <button id="save-mgr-note" style="margin-top:6px">Save note</button></div>
    </div>
    <div id="mgr-scout" class="card"><h2>Calculator and offers</h2><div class="skel skel-line"></div><div class="skel skel-line w70"></div></div>
  </div>`;
}

// Which calculator their trades lean toward, and the offers you've logged with them.
async function loadMgrScout(t) {
  let S = null;
  try { S = await api(`/api/scout?b=${t.roster_id}${!STATIC && state.ov && state.ov.me != null ? `&a=${state.ov.me}` : ""}`); } catch (e) { /* shown below */ }
  const host = $("#mgr-scout");
  if (!host) return;
  if (!S) { host.innerHTML = `<h2>Calculator and offers</h2><p class="muted small">Couldn't load this right now.</p>`; return; }
  const C = S.calc, G = S.gaps, O = S.odds;
  const res = v => v == null ? "–" : `<span class="${signCls(v)}">${pct(v, 0)}</span>`;
  const calc = C && C.lean
    ? `<p>Trades by <b>${CALC_NAME[C.lean]}</b> <span class="badge ${C.strength >= 0.5 ? "acc-Likely" : "acc-Possible"}" ${tipAttr(HELP.calcLean)}>${C.strength >= 0.5 ? "clear" : "likely"} lean</span></p>
       <p class="small">Over ${C.n} trades their side averaged ${res(C.avg_gain.ktc)} on KTC and ${res(C.avg_gain.dynastyprocess)} on DP. Build offers that look fair on ${CALC_NAME[C.lean]}.</p>
       ${!t.is_me && G && G.offer.length ? `<p class="small"><b>Offer:</b> ${SRC[C.lean]} rates these of yours above the consensus: ${G.offer.map(x => `${pName(x)} <span class="delta-pos">+${x.pct}%</span>`).join(", ")}.</p>` : ""}
       ${!t.is_me && G && G.ask.length ? `<p class="small"><b>Ask for:</b> it rates these of theirs below: ${G.ask.map(x => `${pName(x)} <span class="delta-neg">${x.pct}%</span>`).join(", ")}.</p>` : ""}`
    : C && C.n ? `<p class="small">${C.n < S.min_trades ? `Only ${C.n} trade${C.n === 1 ? "" : "s"}, too few to tell.` : `No clear lean over ${C.n} trades.`}
        Their side averaged ${res(C.avg_gain.ktc)} on KTC and ${res(C.avg_gain.dynastyprocess)} on DP.</p>`
    : `<p class="small muted">${S.calc_error ? "KTC history unavailable." : "No trades to judge by yet."}</p>`;
  const offers = (S.offers || []).map(o => `<li>${esc(o.date)}: ${o.sent_by === "them" ? `they offered ${o.get.map(a => esc(a.name)).join(" + ")} for your ${o.give.map(a => esc(a.name)).join(" + ")}` : `you offered ${o.give.map(a => esc(a.name)).join(" + ")} for ${o.get.map(a => esc(a.name)).join(" + ")}`}
      (<span class="${signCls(o.then.pct)}">${pct(o.then.pct, 0)}</span> for you then) · ${esc(o.outcome_label.toLowerCase())}</li>`).join("");
  host.innerHTML = `<h2>${hint("Calculator", HELP.calcLean)}</h2>${calc}
    <p class="muted small">From their past trades (and offers you've logged), valued on each calculator on that date. FantasyCalc keeps no history, so it can't be checked.</p>
    ${O ? `<h3>This season</h3><p class="small">Playoff odds <b>${Math.round(O.playoff_pct)}%</b> · title <b>${Math.round(O.title_pct)}%</b></p>` : ""}
    ${t.is_me ? "" : `<div class="live-only"><h3>Offers you've logged</h3>${offers ? `<ul class="notes" style="color:var(--text)">${offers}</ul>` : '<p class="muted small">None yet.</p>'}
    <p class="small"><a href="#/offers">Offer log →</a></p></div>`}`;
}

function teamTrades(t) {
  return `<div class="card"><div class="card-head"><h2>Trades</h2><span class="muted small">${t.trades.length} trade${t.trades.length === 1 ? "" : "s"}, newest first, graded by ${hint("total return", HELP.totalReturn)}</span></div>
    ${t.trades.length ? t.trades.slice().reverse().map(tradeBlock).join("") : '<p class="muted">No trades.</p>'}
    <p class="small"><a href="#/history">Every trade in the league →</a></p></div>`;
}

function wireTeam(t, tab) {
  const w = $("#window-set");
  if (w) w.onchange = async e => {
    await api("/api/window", { method: "POST", body: { user_id: t.owner_id, window: e.target.value || null } });
    invalidate(); toast("Window updated"); route();
  };
  const save = $("#save-mgr-note");
  if (save) save.onclick = async () => {
    await api("/api/notes", { method: "POST", body: { kind: "manager", key: t.owner_id, text: $("#mgr-note").value } });
    invalidate(); toast("Note saved");
  };
  if (tab === "trading") loadMgrScout(t);
}

function tradeBlock(tx) {
  return `<div class="sugg">
    <div class="row spread small"><b>${esc(tx.date)}</b><span class="muted">${tx.season} wk ${tx.week ?? "?"}${tx.undone ? " · <span class=\"badge res-even\">Undone</span>"
      : tx.winner ? ` · won on ${hint("total return", HELP.totalReturn)}: <b>${esc(tx.winner)}</b>${tx.edge_pct != null ? ` (+${Math.round(tx.edge_pct)}%)` : ""}` : " · even on total return"} · <a href="#/tree/${esc(tx.id)}">tree</a></span></div>
    <div class="sides" style="grid-template-columns:repeat(${tx.sides.length},1fr)">
      ${tx.sides.map(s => `<div><div class="side-h">${esc(s.manager)} gets · ${fmt(s.recv_value)}</div>
        ${s.received.map(a => `<div class="asset">${posBadge(a.pos)}<div class="name">${pName(a)}${a.age ? ` <span class="muted small">${a.age.toFixed(1)}y then</span>` : ""}</div><span class="val">${fmt(a.value)}</span></div>`).join("") || '<span class="muted">–</span>'}
        ${s.faab ? `<div class="small muted">+ $${s.faab} FAAB</div>` : ""}</div>`).join("")}
    </div></div>`;
}

// ---------------------------------------------------------------- players
async function viewPlayers() {
  const rows = await api("/api/players");
  state.players = rows;
  setTimeout(wirePlayers, 0);
  return `<div class="card">
    <div class="row spread"><h1>Rostered players</h1>
      <div class="row"><input id="p-q" placeholder="Search name / team / owner"><select id="p-pos"><option value="">All positions</option>${["QB", "RB", "WR", "TE"].map(p => `<option>${p}</option>`).join("")}</select>
      <label class="small"><input type="checkbox" id="p-disagree"> Sources disagree</label></div></div>
    <p class="muted small">Values are blended FantasyCalc / KeepTradeCut / DynastyProcess on a common 0–10,000 curve.<span class="live-only"> Set an override to use your own value everywhere (trade evaluation, suggestions). Clear the field to remove it.</span></p>
    <div class="scroll"><table id="p-table"><thead><tr><th></th><th>Player</th><th>Owner</th><th class="num">Value</th><th class="num">Win-now</th><th class="num">FC</th><th class="num">KTC</th><th class="num">DP</th><th class="num">30d</th><th class="num">${hint("Breakout", HELP.breakout)}</th><th>${hint("Age outlook", HELP.ageOutlook)}</th><th class="live-only">Your override</th><th class="live-only">Your note</th></tr></thead><tbody></tbody></table></div>
  </div>`;
}
function wirePlayers() {
  const draw = () => {
    const q = $("#p-q").value.toLowerCase(), pos = $("#p-pos").value, dis = $("#p-disagree").checked;
    const rows = state.players.filter(a => (!pos || a.pos === pos)
      && (!q || `${a.name} ${a.nfl_team} ${a.owner}`.toLowerCase().includes(q))
      && (!dis || a.notes.some(n => n.startsWith("Sources disagree")))).slice(0, 400);
    $("#p-table tbody").innerHTML = rows.map(a => `<tr>
      <td>${posBadge(a.pos)}</td>
      <td><b>${playerLink(a.id, a.name)}</b> <span class="muted small">${assetMeta(a)}</span>${noteFold(a.notes)}</td>
      <td><a href="#/team/${a.owner_rid}">${esc(a.owner)}</a></td>
      <td class="num"><b>${fmt(a.value)}</b>${a.override != null ? `<div class="muted small">mkt ${fmt(a.market)}</div>` : ""}</td>
      <td class="num">${fmt(a.redraft)}</td>
      <td class="num">${fmt(a.sources.fantasycalc)}</td><td class="num">${fmt(a.sources.ktc)}</td><td class="num">${fmt(a.sources.dynastyprocess)}</td>
      <td class="num ${signCls(a.trend)}">${a.trend ? (a.trend > 0 ? "+" : "") + fmt(a.trend) : ""}</td>
      <td class="num" data-sort="${a.breakout ?? 0}">${a.breakout ? `<span class="${a.breakout >= 40 ? "bo-hi" : ""}">${a.breakout}</span>` : '<span class="muted">0</span>'}</td>
      <td data-sort="${a.age_outlook ? a.age_outlook.y1_pct : ""}">${a.age_outlook ? `${verdictBadge(a.age_outlook)} <span class="small muted">${a.age_outlook.y1_pct > 0 ? "+" : ""}${a.age_outlook.y1_pct.toFixed(0)}%</span>` : ""}</td>
      <td class="live-only"><input type="number" class="ov" data-id="${a.id}" value="${a.override ?? ""}" placeholder="${Math.round(a.market)}"></td>
      <td class="live-only"><input class="pn" data-id="${a.id}" value="${esc(a.user_note)}" placeholder="Add note…" style="width:200px"></td></tr>`).join("");
    $$(".ov").forEach(inp => inp.onchange = async () => {
      await api("/api/override", { method: "POST", body: { kind: "player", key: inp.dataset.id, value: inp.value === "" ? null : +inp.value } });
      invalidate(); toast("Override saved"); state.players = await api("/api/players"); draw();
    });
    $$(".pn").forEach(inp => inp.onchange = async () => {
      await api("/api/notes", { method: "POST", body: { kind: "player", key: inp.dataset.id, text: inp.value } });
      invalidate(); toast("Note saved");
      const p = state.players.find(x => x.id === inp.dataset.id); if (p) p.user_note = inp.value;
    });
    makeSortable($("#p-table").parentElement);  // re-apply the remembered sort after filtering
  };
  ["#p-q", "#p-pos", "#p-disagree"].forEach(s => $(s).addEventListener("input", draw));
  draw();
}

// ---------------------------------------------------------------- trade review
Object.assign(HELP, {
  atTime: "Value gap on the day of the trade: what each side received minus what it sent, both valued as packages (with the stud premium) at the weekly snapshot on or before the trade date.",
  peakGap: "The most lopsided this trade has been at any weekly snapshot since it was made, and who was ahead then.",
  peakFleece: "Trades ranked by their peak gap: the most lopsided each has been at any weekly snapshot since it was made (value received minus value sent, as packages with the stud premium). A trade that looked like a robbery for a season still counts even if values have since evened out. Each player shows his value at the time → at the peak → today.",
  today: "Value gap at the latest weekly snapshot: what each side received minus what it sent, valued today.",
  totalReturn: "Who got more out of the deal, like an investment: for everything a side received, the fantasy points it scored in their starting lineup (converted to value at the going rate) plus its value when they let it go (traded or dropped) or today if they still hold it. A retired player keeps the points he scored instead of dragging the side to zero, and selling at the right time counts. This decides who won: a trade is even when the gap is under 250 or under 8% of the bigger side.",
  pointRate: "The going rate for a fantasy point: what a typical player at that position loses in value over a year, divided by a season of his points, from this league's rosters this season. A fairly priced player breaks even: his production makes up for his decline.",
  netTotal: "Sum of this manager's total-return gaps across all their trades: production plus value kept or cashed out, minus the same for what they gave up.",
  netThen: "Sum of this manager's value gaps on trade day, across all their trades. Positive = they usually got more value at the time.",
  netNow: "Sum of this manager's value gaps today, across all their trades. Positive = what they traded for is worth more now than what they gave up.",
  ptsGained: "Fantasy points the players they traded for scored in their starting lineup while they held them. Picks count once the player drafted with them plays for that team.",
  ptsGiven: "Fantasy points the players they traded away scored in the other team's starting lineup.",
  record: "Trades won, lost and even, judged by total return.",
});
state.tr = { season: "all", mgr: "", all: false };
function setTr(k, v) { state.tr[k] = v; if (k !== "all") state.tr.all = false; route(); }
window.setTr = setTr;
async function reviewData() {
  if (!state.reviewData) state.reviewData = await api("/api/trade-review");
  return state.reviewData;
}
const gapTxt = m => m.leader ? `<b>${esc(m.leader)}</b> +${fmt(m.gap)} <span class="muted small">(${m.pct.toFixed(0)}%)</span>` : `<span class="muted">Even</span> <span class="muted small">(${fmt(Math.abs(m.gap))} gap)</span>`;
const resBadge = r => `<span class="badge res-${r}">${{ won: "Won", lost: "Lost", even: "Even" }[r]}</span>`;
const signed = n => `<span class="${signCls(n)}">${n > 0 ? "+" : ""}${fmt(n)}</span>`;

const TR_CHEV = '<svg class="ico tr-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
function tradeRow(t, me) {
  const mine = t.sides.some(s => s.user_id === me);
  const got = s => {
    const xs = s.received.map(a => esc(a.name || ""));
    if (s.faab) xs.push(`$${s.faab} FAAB`);
    return xs.length > 3 ? `${xs.slice(0, 3).join(", ")} <span class="muted">+${xs.length - 3} more</span>` : xs.join(", ") || '<span class="muted">nothing</span>';
  };
  const verdict = t.undone ? `<span class="badge res-even">Undone</span>`
    : t.total.leader ? `<b>${esc(t.total.leader)}</b> won <span class="delta-pos">+${fmt(t.total.gap)}</span>` : `<span class="muted">Even so far</span>`;
  return `<details class="tr-row${mine ? " mine" : ""}"><summary>${TR_CHEV}
      <span class="tr-date"><b>${esc(t.date)}</b> <span class="muted small">${t.season}${t.week ? ` wk ${t.week}` : ""}</span></span>
      <span class="tr-sides">${t.sides.map(s => `<span><b>${esc(s.manager)}</b> <span class="muted">got</span> ${got(s)}</span>`).join("")}</span>
      <span class="tr-verdict">${verdict}</span></summary>
    <div class="tr-body">${reviewBody(t, me)}</div></details>`;
}
function reviewBody(t, me) {
  const foot = x => `${hint("Total return", HELP.totalReturn)}: ${fmt(x.ret.points)} pts (≈${fmt(x.ret.production)}) + ${fmt(x.ret.exited)} cashed out + ${fmt(x.ret.held)} still held = <b>${fmt(x.ret.total)}</b> · net ${signed(x.ret.net)}
    <div class="muted">Value gap: ${signed(x.net_then)} then → ${signed(x.net_now)} now</div>`;
  return `${t.before_history || t.undone ? `<p class="small" style="margin:0 0 8px">${t.before_history ? `<span class="badge res-even" ${tipAttr("Made before value history starts, so 'at the time' uses the first available snapshot.")}>early</span> ` : ""}${t.undone
      ? `<span class="badge res-even" ${tipAttr("Everything in it went straight back soon after, so it isn't counted in records or anyone's results.")}>Undone</span> <span class="muted">reversed ${esc(t.undone)}</span>` : ""}</p>` : ""}
    ${tradeGraphic(retroTrade(t, me, true), null, { foot })}
    <div class="moments">
      <div><div class="k">${hint("At the time", HELP.atTime)}</div><div class="v">${gapTxt(t.then)}</div></div>
      <div><div class="k">${hint("Peak gap", HELP.peakGap)} · ${esc(t.peak.date)}</div><div class="v">${gapTxt(t.peak)}</div></div>
      <div><div class="k">${hint("Today", HELP.today)}</div><div class="v">${gapTxt(t.now)}</div></div>
    </div>
    <div class="row spread" style="align-items:center"><details class="tableview" data-trade="${esc(t.id)}" style="flex:1"><summary>Value over time</summary><div class="tr-chart"></div></details>
      <a class="small" href="#/tree/${esc(t.id)}">Trade tree →</a></div>`;
}

// Where a received asset ended up, for total return: still held, or traded/dropped (and its value then).
const retStatus = r => !r ? "" : r.status === "held" ? `still held · ${fmt(r.terminal)}` : `${r.status} ${esc(r.exit)} at ${fmt(r.terminal)}`;

async function viewHistory() {
  const R = await reviewData();
  const tr = state.tr, me = R.me;
  const seasons = [...new Set(R.trades.map(t => String(t.season)))].sort();
  const shown = R.trades.filter(t => (tr.season === "all" || String(t.season) === tr.season) && (!tr.mgr || t.sides.some(s => s.user_id === tr.mgr)));
  const real = shown.filter(t => !t.undone);
  const decided = real.filter(t => t.total.leader).length;
  const biggest = [...real].sort((a, b) => b.total.gap - a.total.gap)[0];
  const flipped = real.filter(t => t.then.leader && t.total.leader && t.then.leader !== t.total.leader).length;
  const rates = Object.entries(R.point_rates || {}).map(([p, v]) => `${p} ${v}`).join(" · ");
  setTimeout(() => drawReview(R, shown), 0);
  const limit = tr.all ? shown.length : 40;
  return `<div class="card"><h1>Trade history</h1>
    <p class="muted">Who won each trade, by ${hint("total return", HELP.totalReturn)}: the points what they got scored for them plus its value when they let it go or today if they still have it. Also the value gap ${hint("at the time", HELP.atTime)}, the ${hint("peak gap", HELP.peakGap)} since, and the gap ${hint("today", HELP.today)}.
      ${rates ? `A point is worth ${hint(rates, HELP.pointRate)} in value.` : ""}
      Values come from ${esc(R.source)}, so then and now are on one scale (they can differ a little from the blended values elsewhere). Rookie picks count at today's generic value for their round until used, then as the player drafted.
      Points are what the acquired players scored in that team's starting lineup.</p>
    <div class="tiles">
      <div class="tile"><div class="k">Trades</div><div class="v">${real.length}</div><div class="d muted">${decided} decided · ${real.length - decided} even so far${shown.length > real.length ? ` · ${shown.length - real.length} undone` : ""}</div></div>
      <div class="tile"><div class="k">Flipped since</div><div class="v">${flipped}</div><div class="d muted">the side ahead at the time lost on total return</div></div>
      ${biggest ? `<div class="tile"><div class="k">Biggest win</div><div class="v">+${fmt(biggest.total.gap)}</div><div class="d muted">${esc(biggest.total.leader || "–")} · ${esc(biggest.date)} · total return</div></div>` : ""}
    </div></div>
  <div class="filters">
    <div><span class="flabel">Season</span><span class="seg">${[["all", "All"], ...seasons.map(s => [s, s])].map(([v, l]) =>
      `<button class="${tr.season === v ? "on" : ""}" onclick='setTr("season", ${JSON.stringify(v)})'>${l}</button>`).join("")}</span></div>
    <div><span class="flabel">Manager</span><select onchange="setTr('mgr', this.value)"><option value="">Everyone</option>
      ${R.managers.map(m => `<option value="${esc(m.user_id || "")}" ${tr.mgr === m.user_id ? "selected" : ""}>${esc(m.manager)}</option>`).join("")}</select></div>
  </div>
  <div class="grid g2">
    <div class="card"><h2>Who wins trades</h2><div class="scroll"><table>
      <thead><tr><th>Manager</th><th class="num">Trades</th><th>${hint("Record", HELP.record)}</th><th class="num">${hint("Total return", HELP.netTotal)}</th><th class="num">${hint("Gap then", HELP.netThen)}</th>
        <th class="num">${hint("Gap today", HELP.netNow)}</th><th class="num">${hint("Pts gained", HELP.ptsGained)}</th><th class="num">${hint("Pts given", HELP.ptsGiven)}</th></tr></thead>
      <tbody>${R.managers.map(m => `<tr class="click ${m.user_id === me ? "me" : ""}" onclick='setTr("mgr", ${JSON.stringify(m.user_id || "")})'>
        <td><b>${esc(m.manager)}</b></td><td class="num">${m.trades}</td><td data-sort="${m.won - m.lost}">${m.won}–${m.lost}–${m.even}</td>
        <td class="num" data-sort="${m.net_total}"><b>${signed(m.net_total)}</b></td>
        <td class="num" data-sort="${m.net_then}">${signed(m.net_then)}</td><td class="num" data-sort="${m.net_now}">${signed(m.net_now)}</td>
        <td class="num">${fmt(m.points)}</td><td class="num">${fmt(m.points_sent)}</td></tr>`).join("")}</tbody>
    </table></div><p class="muted small">All seasons. Click a manager to see only their trades. Gaps are summed across trades.</p></div>
    <div class="card"><h2>Won at the time vs. won in hindsight</h2>
      ${legendHTML([{ label: "You", color: "var(--series-1)" }, { label: "Other managers", color: "var(--series-2)" }])}
      <div id="tr-map"></div>
      <p class="muted small">Each manager's summed value gap on trade day (across) against their summed total return (up). Right of the line = they usually got more at the time; above it = they got more out of their trades in the end.</p>
      <details class="tableview"><summary>View as table</summary><table data-nosort><thead><tr><th>Manager</th><th class="num">Then</th><th class="num">Total return</th></tr></thead>
        <tbody>${R.managers.map(m => `<tr><td>${esc(m.manager)}</td><td class="num">${fmt(m.net_then)}</td><td class="num">${fmt(m.net_total)}</td></tr>`).join("")}</tbody></table></details>
    </div>
  </div>
  <div class="card" data-nofold><div class="row spread"><h2>${tr.mgr ? `${esc((R.managers.find(m => m.user_id === tr.mgr) || {}).manager || "")}'s trades` : "Trades"} <span class="muted small">${shown.length}${tr.season !== "all" ? ` in ${tr.season}` : ""}</span></h2>
      <span class="muted small">Newest first · open one for the full breakdown</span></div>
    ${shown.length ? `<div class="tr-rows">${shown.slice(0, limit).map(t => tradeRow(t, me)).join("")}</div>` : '<p class="muted">No trades match.</p>'}
    ${shown.length > limit ? `<p><button onclick='setTr("all", true)'>Show all ${shown.length} trades</button></p>` : ""}
  </div>`;
}

function drawReview(R, shown) {
  const host = $("#tr-map");
  if (!host) return;
  const pts = R.managers.map(m => ({ id: m.user_id, label: m.manager, x: m.net_then, y: m.net_total, highlight: m.user_id === R.me,
    color: m.user_id === R.me ? "var(--series-1)" : "var(--series-2)",
    tip: [["Gap at the time", fmt(m.net_then)], ["Total return", fmt(m.net_total)], ["Gap today", fmt(m.net_now)], ["Record", `${m.won}–${m.lost}–${m.even}`], ["Trades", String(m.trades)]] }));
  const draw = () => scatter(host, { points: pts, refX: 0, refY: 0, xLabel: "Value gap at the time →", yLabel: "Total return →",
    quadrants: { tr: "Won then and now", tl: "Lost then, won in hindsight", br: "Won then, faded", bl: "Lost then and now" }, title: "Trade results by manager", height: 360 });
  draw();
  onResize(draw);
  $$("details[data-trade]").forEach(d => d.addEventListener("toggle", () => {
    if (!d.open || d.dataset.drawn) return;
    d.dataset.drawn = "1";
    const t = shown.find(x => x.id === d.dataset.trade);
    const dates = R.dates.slice(t.start);
    lineChart($(".tr-chart", d), {
      dates, format: compact, height: 240, title: "Value received by each side",
      markers: [{ date: dates[0], label: "Trade" }],
      series: t.sides.map((s, i) => ({ id: s.roster_id, label: s.manager, values: s.recv_series.slice(t.start), highlight: true, color: `var(--series-${i + 1})` })),
    });
  }));
}

// ---------------------------------------------------------------- settings
async function viewSettings() {
  const ov = await overview(true);
  const c = ov.config;
  const [ovr, L] = await Promise.all([api("/api/overrides"), api("/api/leagues")]);
  setTimeout(wireSettings, 0);
  setTimeout(wireAppearance, 0);
  return `<div class="page-head"><h1>Settings</h1><p class="lede">Your leagues, how players are valued, the app's look, and the health of its data.</p></div>
  <div class="grid g2">
    <div class="card"><h2>League</h2>
      <p style="margin-top:0"><b>${esc(ov.league.name)}</b> <span class="muted">· ${ov.league.season} · viewing as</span> <b>${esc(c.username)}</b>
        ${ov.me == null ? ' <span class="delta-neg small">(no team found: pick yours below)</span>' : ""}</p>
      <div class="row" style="align-items:flex-end;flex-wrap:wrap">
        <label class="field">Switch league<select id="s-switch">${L.leagues.map(p => `<option value="${esc(p.league_id)}" ${p.league_id === L.active ? "selected" : ""}>${esc(p.name || p.league_id)}${p.username ? ` · ${esc(p.username)}` : ""}</option>`).join("")}</select></label>
        <button id="s-open" disabled>Open</button><button id="s-forget" disabled title="Remove from this list. Its notes and offer log are kept.">Forget</button>
        <button class="primary" id="s-add-toggle" aria-expanded="false">+ Add a league</button>
      </div>
      <div id="s-add" class="sugg" hidden style="margin-top:10px"><h3 style="margin-top:0">Add a league</h3>
        <div class="row" style="align-items:flex-end"><label class="field">Sleeper league ID<input id="s-new-id" inputmode="numeric" placeholder="e.g. 1327705946058686464" style="width:240px"></label>
          <button id="s-lookup">Look up</button></div>
        <p class="muted small">In Sleeper: open the league, then Settings → General, or copy the long number from the league's web address. Your other leagues aren't touched.</p>
        <div id="s-new"></div></div>
      <h3>This league</h3>
      <div class="row" style="flex-wrap:wrap">
        <label class="field">Your team<select id="s-team">${ov.me == null ? '<option value="" selected>Pick your team…</option>' : ""}${[...ov.teams].sort((a, b) => a.manager.localeCompare(b.manager)).map(t =>
          `<option value="${esc(t.manager)}" ${t.is_me ? "selected" : ""}>${esc(t.manager)}${t.team_name && t.team_name !== t.manager ? ` · ${esc(t.team_name)}` : ""}</option>`).join("")}</select></label>
        <label class="field">Your strategy<select id="s-strat">${["auto", "rebuild", "contend"].map(s => `<option ${c.my_strategy === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      </div>
      <label class="field" style="margin-top:8px">Linked older league IDs (optional)
        <input id="s-linked" value="${esc((c.linked_league_ids || []).join(", "))}" placeholder="e.g. 1389739787392385024" style="width:100%"></label>
      <p class="muted small">If your league was restarted (for example, to add teams) and Sleeper doesn't connect the seasons, add the old league's ID here.
        Its seasons become history: trades, drafts and pickups follow each manager to their current team, and old-league activity after the new league started is ignored.</p>
      <p class="muted small">History: ${(ov.league.history || []).map(h => `${h.season} ${esc(h.name)} (${h.teams})${h.linked ? " · linked" : ""}`).join(" ← ")}</p>
      <p class="muted small">${esc(ov.league.name)} · ${ov.league.season} · ${ov.league.teams} teams · ${ov.league.superflex ? "Superflex" : "1QB"} · ${ov.league.ppr} PPR · starters: ${ov.league.slots.join(", ")}</p>
      <div class="row"><button class="primary" id="s-save-league">Save this league</button><button id="s-refresh">Refresh all data from Sleeper & value sources</button></div>
      <div id="s-league-status" class="small" role="status" aria-live="polite"></div>
      <p class="muted small">Data is cached: rosters 15 min, values 12 h, player DB 24 h. Last build: ${new Date(ov.built * 1000).toLocaleString()}.</p>
    </div>
    <div class="card"><h2>Valuation</h2>
      <h3>Source weights</h3>
      ${Object.entries(c.source_weights).map(([k, v]) => `<div class="row" style="margin:4px 0"><span style="width:130px">${esc(ov.sources[k]?.label || k)}</span>
        <input type="range" min="0" max="2" step="0.1" value="${v}" class="s-w" data-k="${k}" style="flex:1"><span class="small" style="width:30px">${v}</span>
        <span class="muted small" style="width:140px">${ov.sources[k] ? ov.sources[k].players + " players" : '<span class="delta-neg">unavailable</span>'}</span></div>`).join("")}
      <div class="row" style="margin-top:10px">
        <label class="field">Stud premium (consolidation exponent)<input type="number" step="0.05" min="1" max="2" id="s-exp" value="${c.consolidation_exponent}"></label>
        <label class="field">Min asset value for suggestions<input type="number" step="100" id="s-min" value="${c.suggestion_min_value}"></label>
      </div>
      <p class="muted small">Package value = (Σ value^p)^(1/p). At p = 1 values simply add; higher p means two good players are worth less than one great one.</p>
      <h3>Rookie pick multipliers</h3>
      <div class="row">${[1, 2, 3].map(r => `<label class="field">Round ${r}<input type="number" step="0.05" class="s-pm" data-k="${r}" value="${ovr.pick_multipliers[r] ?? ""}" placeholder="1.00"></label>`).join("")}</div>
      <p class="muted small">Scale all pick values in a round to match how your league values picks (e.g. 1.2 = 20% higher than market).</p>
      <button class="primary" id="s-save-val">Save valuation settings</button>
    </div>
    <div class="card" id="s-phone"><h2>Open on your phone</h2><p class="muted small">Checking…</p></div>
    <div class="card"><h2>Appearance</h2>
      <div class="seg" role="group" aria-label="Color theme" id="s-theme">${[["", "Match my device"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) =>
        `<button type="button" data-theme-set="${v}" aria-pressed="false">${l}</button>`).join("")}</div>
      <p class="muted small">Saved in this browser. The moon and sun button at the top switches too.</p>
      <h3>Keyboard shortcuts</h3>
      <table data-nosort class="keys"><tbody>
        <tr><td><kbd>/</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd></td><td>Search players, managers and pages from anywhere</td></tr>
        <tr><td><kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd></td><td>Move through search results and open one</td></tr>
        <tr><td><kbd>Esc</kbd></td><td>Close search or a tooltip</td></tr>
        <tr><td><kbd>←</kbd> <kbd>→</kbd> <kbd>Space</kbd></td><td>In a Wrapped recap: back, next, pause</td></tr>
      </tbody></table></div>
    <div class="card" id="s-health"><h2>Data health</h2><p class="muted small">Checking…</p></div>
  </div>`;
}
async function loadPhone() {
  const host = $("#s-phone");
  const p = await api("/api/phone").catch(() => null);
  if (!host) return;
  const body = !p || !p.url
    ? `<p class="muted small">This computer doesn't seem to be on a network right now.</p>`
    : !p.reachable
      ? `<p class="small">The server is only listening on this computer. Restart it with <code>.\\run.ps1</code> (without <code>-LocalOnly</code>) to open it from a phone on the same Wi-Fi.</p>`
      : `<div class="row" style="align-items:center;gap:16px"><div class="qr">${p.svg}</div>
          <div><p>Scan with your phone's camera, or type<br><b><a href="${esc(p.url)}">${esc(p.url)}</a></b></p>
          <p class="muted small">Your phone needs to be on the same Wi-Fi, and this computer needs to be awake with the app running.
            The address can change when your router hands out a new one; this card always shows the current one.</p></div></div>`;
  host.innerHTML = `<h2>Open on your phone</h2>${body}`;
}

async function loadHealth() {
  const host = $("#s-health");
  let H;
  try { H = await api("/api/health"); } catch (e) { if (host) host.innerHTML = `<h2>Data health</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$("#s-health")) return;
  const ago = t => t ? shortAgo(t) : "–";
  host.innerHTML = `<div class="row spread"><h2>Data health</h2><span class="badge ${H.ok === H.total ? "acc-Likely" : "acc-Possible"}">${H.ok} of ${H.total} OK</span></div>
    <p class="muted small">Every data source the app uses. Extras that fail don't stop the app, but the pages they power lose those features until the next refresh.</p>
    <div class="scroll"><table data-nosort><thead><tr><th>Source</th><th>Status</th><th>Loaded</th><th>Details</th></tr></thead><tbody>
      ${H.rows.map(r => `<tr><td><b>${esc(r.name)}</b><div class="muted small">${esc(r.powers)}</div></td>
        <td><span class="badge ${r.ok ? "acc-Likely" : "acc-Unlikely"}">${r.ok ? "OK" : "Problem"}</span></td>
        <td class="small">${ago(r.loaded)}</td><td class="small">${esc(r.detail || "")}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted small">League last built ${ago(H.built)}. <b>Refresh</b> above re-downloads everything.</p>`;
}
const shortAgo = t => {
  const m = Math.round((Date.now() / 1000 - t) / 60);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

function wireAppearance() {
  const sync = () => {
    let cur = "";
    try { cur = localStorage.getItem("theme") || ""; } catch { /* private mode */ }
    $$("[data-theme-set]").forEach(b => { const on = b.dataset.themeSet === cur; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  };
  $$("[data-theme-set]").forEach(b => b.onclick = () => { setTheme(b.dataset.themeSet || null); sync(); });
  sync();
}

function wireSettings() {
  loadPhone();
  loadHealth();
  $$(".s-w").forEach(r => r.oninput = () => (r.nextElementSibling.textContent = r.value));
  // Leagues: switching, adding and forgetting never change another league's settings.
  const status = $("#s-league-status");
  const say = (text, cls = "small muted") => { const s = $("#s-league-status"); if (s) { s.className = cls; s.textContent = text; } };
  const SLOW = "Loading the league… A league you haven't opened before can take a few minutes while every past season downloads.";
  const opened = async (r, verb) => {
    invalidate();
    await route();
    toast(r.warning ? `${verb}, with a warning` : verb);
    say(r.warning ? `✓ Now showing ${r.league} (${r.season}). ${r.warning}` : `✓ Now showing ${r.league} (${r.season}, ${r.teams} teams).`, r.warning ? "small delta-neg" : "small delta-pos");
  };
  const busy = (btn, on, label) => { btn.disabled = on; if (label) btn.textContent = label; };
  const sw = $("#s-switch"), openBtn = $("#s-open"), forgetBtn = $("#s-forget");
  const syncSwitch = () => { const other = sw.value !== String(state.ov.config.league_id); openBtn.disabled = !other; forgetBtn.disabled = !other; };
  sw.onchange = syncSwitch;
  syncSwitch();
  openBtn.onclick = async () => {
    busy(openBtn, true, "Opening…"); say(SLOW);
    try { await opened(await api(`/api/leagues/${encodeURIComponent(sw.value)}/open`, { method: "POST" }), "Switched league"); }
    catch (err) { busy(openBtn, false, "Open"); say(err.message, "small delta-neg"); }
  };
  forgetBtn.onclick = async () => {
    const name = sw.options[sw.selectedIndex].text;
    if (!confirm(`Forget ${name}? It leaves this list; its notes and offer log are kept, so adding it again brings them back.`)) return;
    try { await api(`/api/leagues/${encodeURIComponent(sw.value)}`, { method: "DELETE" }); invalidate(); toast("League forgotten"); route(); }
    catch (err) { say(err.message, "small delta-neg"); }
  };
  const addBox = $("#s-add"), addToggle = $("#s-add-toggle");
  addToggle.onclick = () => { addBox.hidden = !addBox.hidden; addToggle.setAttribute("aria-expanded", !addBox.hidden); if (!addBox.hidden) $("#s-new-id").focus(); };
  const lookup = async () => {
    const id = $("#s-new-id").value.trim(), host = $("#s-new");
    if (!id) return;
    host.innerHTML = '<p class="muted small">Looking it up…</p>';
    let N;
    try { N = await api(`/api/leagues/lookup?league_id=${encodeURIComponent(id)}`); }
    catch (err) { host.innerHTML = `<p class="small delta-neg">${esc(err.message)}</p>`; return; }
    host.innerHTML = `<p><b>${esc(N.name || "Unnamed league")}</b> <span class="muted">· ${esc(N.season || "")} · ${N.teams.length} teams${N.status ? ` · ${esc(N.status.replace("_", " "))}` : ""}</span>
        ${N.saved ? '<br><span class="small muted">Already saved: adding it again keeps its notes and offer log and just updates the team and settings.</span>' : ""}</p>
      <div class="row" style="flex-wrap:wrap;align-items:flex-end">
        <label class="field">Which team is yours?<select id="s-new-team"><option value="">Pick a team…</option>${N.teams.map(t =>
          `<option value="${esc(t.username)}" ${t.username === N.saved_username ? "selected" : ""}>${esc(t.username)}${t.team_name ? ` · ${esc(t.team_name)}` : ""}</option>`).join("")}</select></label>
        <label class="field">Your strategy<select id="s-new-strat">${["auto", "rebuild", "contend"].map(s => `<option>${s}</option>`).join("")}</select></label>
      </div>
      <label class="field" style="margin-top:6px">Linked older league IDs (optional)<input id="s-new-linked" placeholder="Only if the league was restarted and Sleeper doesn't link the seasons" style="width:100%"></label>
      <div class="row" style="margin-top:8px"><button class="primary" id="s-new-add">Add and open</button></div>`;
    $("#s-new-add").onclick = async () => {
      const team = $("#s-new-team").value;
      if (!team) { say("Pick which team is yours first.", "small delta-neg"); return; }
      const btn = $("#s-new-add");
      busy(btn, true, "Adding…"); say(SLOW);
      try {
        await opened(await api("/api/leagues", { method: "POST", body: { league_id: N.league_id, username: team, my_strategy: $("#s-new-strat").value,
          linked_league_ids: $("#s-new-linked").value.split(/[\s,]+/).filter(Boolean) } }), `Added ${N.name || "league"}`);
      } catch (err) { busy(btn, false, "Add and open"); say(err.message, "small delta-neg"); }
    };
  };
  $("#s-lookup").onclick = lookup;
  $("#s-new-id").onkeydown = e => { if (e.key === "Enter") lookup(); };
  $("#s-save-league").onclick = async e => {
    const btn = e.target;
    const team = $("#s-team").value;
    if (!team) { say("Pick your team first.", "small delta-neg"); return; }
    const linked = $("#s-linked").value.split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
    busy(btn, true, "Saving…"); say("Saving…");
    try {
      await opened(await api("/api/config", { method: "POST", body: { username: team, my_strategy: $("#s-strat").value, linked_league_ids: linked } }), "Saved");
    } catch (err) { busy(btn, false, "Save this league"); say(err.message, "small delta-neg"); }
  };
  $("#s-refresh").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Refreshing…";
    try { await api("/api/refresh", { method: "POST" }); toast("Data refreshed"); } catch (err) { toast("Refresh failed: " + err.message); }
    invalidate(); route();
  };
  $("#s-save-val").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Saving…";
    const w = {}; $$(".s-w").forEach(r => (w[r.dataset.k] = +r.value));
    await api("/api/config", { method: "POST", body: { source_weights: w, consolidation_exponent: +$("#s-exp").value, suggestion_min_value: +$("#s-min").value } });
    for (const inp of $$(".s-pm")) await api("/api/override", { method: "POST", body: { kind: "pick", key: inp.dataset.k, value: inp.value === "" ? null : +inp.value } });
    invalidate(); toast("Valuation settings saved"); route();
  };
}

// ---------------------------------------------------------------- drafts
const SRC_KEYS = ["startup", "rookie", "trade", "waiver"];
const SRC_LABELS = { startup: "Startup draft", rookie: "Rookie draft", trade: "Trade", waiver: "Waivers / FA" };
const MAX_HL = 4;
state.dr = { draft: "all", measure: "series", hl: null, slots: {} };

async function draftsData() {
  if (!state.draftsData) state.draftsData = await api("/api/drafts");
  return state.draftsData;
}
// Color follows the team: a highlighted team keeps its slot until un-highlighted.
function slotOf(rid) {
  const dr = state.dr;
  if (!dr.slots[rid]) {
    const used = new Set(dr.hl.filter(r => r !== rid).map(r => dr.slots[r]));
    dr.slots[rid] = [1, 2, 3, 4].find(s => !used.has(s));
  }
  return dr.slots[rid];
}
function toggleHL(rid) {
  const dr = state.dr;
  if (dr.hl.includes(rid)) { dr.hl = dr.hl.filter(r => r !== rid); delete dr.slots[rid]; }
  else if (dr.hl.length >= MAX_HL) { toast(`Highlight up to ${MAX_HL} teams at a time`); return; }
  else { dr.hl.push(rid); slotOf(rid); }
  route();
}
window.toggleHL = toggleHL;
function setDr(k, v) { state.dr[k] = v; route(); }
window.setDr = setDr;

const segCtl = (label, key, options) => `<div><span class="flabel">${label}</span><span class="seg">${options.map(([v, l]) =>
  `<button class="${state.dr[key] === v ? "on" : ""}" onclick='setDr("${key}", ${JSON.stringify(v)})'>${esc(l)}</button>`).join("")}</span></div>`;
// Pick within its round, e.g. 3.07 (works for snake and linear drafts).
const pickLabel = (p, n) => `${p.round}.${String(p.pick_no - (p.round - 1) * n).padStart(2, "0")}`;
const pctTxt = n => `<span class="${signCls(n)}">${pct(n)}</span>`;
const measureFmt = () => state.dr.measure === "index" ? (v => v == null ? "–" : Math.round(v).toString()) : compact;

// Trim leading dates where no series has data (e.g. rookie-draft-only view).
function trimDates(dates, seriesList) {
  let first = dates.findIndex((_, i) => seriesList.some(v => v[i] != null));
  if (first < 0) first = 0;
  first = Math.max(0, first - 1);
  return { dates: dates.slice(first), cut: arr => arr.slice(first) };
}
function median(nums) {
  const a = nums.filter(v => v != null).sort((x, y) => x - y);
  if (!a.length) return null;
  const k = Math.floor(a.length / 2);
  return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
}
function draftMarkers(D) {
  return D.drafts.filter(d => state.dr.draft === "all" || d.id === state.dr.draft)
    .map(d => ({ date: d.start, label: d.kind === "startup" ? "Startup draft" : `${d.season} rookie draft` }));
}

// A team's picks with value and production: draft day, points for them, points anywhere, now, total return.
Object.assign(HELP, {
  draftPts: "Fantasy points he scored in the drafting team's starting lineup, until they traded or dropped him.",
  draftPtsAll: "Fantasy points he scored in any team's starting lineup in this league since the draft.",
  draftTR: "Total return for the drafting team, as in Trade history: their points from him (converted to value at the going rate) plus his value now if they still have him, or his value when they traded or dropped him. Compared with his value on draft day.",
});
function draftPicksTable(picks, teams, opts = {}) {
  if (!picks.length) return '<p class="muted">No picks.</p>';
  if (opts.compact) return `<table data-nosort class="small"><thead><tr><th>Player</th><th class="num">Draft → now</th><th class="num">${hint("Return", HELP.draftTR)}</th></tr></thead>
    <tbody>${picks.map(p => `<tr class="${p.on_roster ? "" : "muted-row"}"><td>${posBadge(p.pos)} ${pName(p)}<div class="muted">${p.round ? pickLabel(p, teams) : ""} · #${p.pick_no}${p.on_roster ? "" : " · gone"}</div></td>
      <td class="num">${fmt(p.draft_value)} →<div><b>${fmt(p.now_value)}</b></div></td>
      <td class="num">${fmt(p.total_return)} <span class="${signCls(p.tr_change)}">${p.tr_change > 0 ? "+" : ""}${fmt(p.tr_change)}</span><div class="muted">${fmt(p.points)} pts</div></td></tr>`).join("")}</tbody></table>`;
  return `<div class="scroll"><table>
    <thead><tr><th>Pick</th><th>Player</th>${opts.manager ? "<th>Drafted by</th>" : ""}<th class="num">Draft day</th>
      <th class="num">${hint("Pts for them", HELP.draftPts)}</th><th class="num">${hint("Pts total", HELP.draftPtsAll)}</th>
      <th class="num">Value now</th><th class="num">${hint("Total return", HELP.draftTR)}</th><th class="num">${hint("Vs. league", HELP.vsLeague)}</th><th>Status</th></tr></thead>
    <tbody>${picks.map(p => `<tr class="${p.on_roster ? "" : "muted-row"}">
      <td class="num" data-sort="${p.pick_no}">${p.round ? `${pickLabel(p, teams)}<div class="muted small">#${p.pick_no}${opts.draft && p.draft ? ` · ${esc(p.draft.replace(" draft", ""))}` : ""}</div>` : `#${p.pick_no}`}</td>
      <td>${posBadge(p.pos)} <b>${pName(p)}</b></td>${opts.manager ? `<td><a href="#/drafts/${p.roster_id}">${esc(p.manager)}</a></td>` : ""}
      <td class="num" data-sort="${p.draft_value}">${fmt(p.draft_value)}</td>
      <td class="num" data-sort="${p.points}">${p.points ? fmt(p.points) : '<span class="muted">0</span>'}</td>
      <td class="num" data-sort="${p.points_all}">${p.points_all ? fmt(p.points_all) : '<span class="muted">0</span>'}</td>
      <td class="num" data-sort="${p.now_value}">${fmt(p.now_value)}</td>
      <td class="num" data-sort="${p.tr_change}">${fmt(p.total_return)} <span class="small ${signCls(p.tr_change)}">${p.tr_change > 0 ? "+" : ""}${fmt(p.tr_change)}</span></td>
      <td class="num" data-sort="${p.vs_league}"><span class="${signCls(p.vs_league)}">${p.vs_league > 0 ? "+" : ""}${fmt(p.vs_league)}</span></td>
      <td class="small">${p.on_roster ? '<span class="badge w-contend">On roster</span>' : esc(p.status || "")}</td></tr>`).join("")}</tbody></table></div>`;
}

Object.assign(HELP, {
  vsLeague: "Return vs. the league: each pick's total return minus what the league's picks in the same draft and round returned for the same draft-day value, as a % of draft capital. Market swings that hit every team (a class aging, the market moving) cancel out, so drafts and drafters compare fairly. Positive = got more out of their picks than the league did.",
  drafterRank: "Drafters ranked by return vs. the league, scaled by picks ÷ (picks + 20) so a short record counts less (20 picks counts half). Rookie and startup drafts are ranked separately: a startup draft is a different exercise, so a drafter's grade comes from rookie drafts only. Credited to whoever made each pick, so a manager who took over a team doesn't inherit its old drafts. Fewer than 3 picks: listed, not ranked.",
  draftGrade: "Rookie drafting grade, from return vs. the league on rookie picks after the short-record adjustment: A +7 or better, B +3, C within 3 either way, D −3 to −7, F below. A short record drifts toward a C, so a couple of lucky picks don't earn an A. Startup drafts don't count toward it.",
  hitRate: "Picks that returned at least their draft-day value (total return ≥ value on draft day).",
  bustRate: "Picks that returned less than half their draft-day value.",
});
state.dr.kind = state.dr.kind === "startup" ? "startup" : "rookie";
const DR_KINDS = [["rookie", "Rookie drafts"], ["startup", "Startup drafts"]];
const gradeBadge = g => g ? `<span class="grade grade-${g}">${g}</span>` : '<span class="muted small" title="Fewer than 3 picks">–</span>';
const pctSigned = v => `<span class="${signCls(v)}">${v > 0 ? "+" : ""}${(+v).toFixed(1)}%</span>`;
function drafterTable(D, kind) {
  const rows = D.drafters[kind] || [];
  const rosterOf = Object.fromEntries(Object.entries(D.owners || {}).map(([rid, uid]) => [uid, +rid]));
  if (!rows.length) return '<p class="muted">No picks of this kind.</p>';
  return `<div class="scroll"><table>
    <thead><tr><th class="num">${hint("Rank", HELP.drafterRank)}</th>${kind === "rookie" ? `<th>${hint("Grade", HELP.draftGrade)}</th>` : ""}<th>Drafter</th><th class="num">Drafts</th><th class="num">Picks</th><th class="num">Capital</th>
      <th class="num">${hint("Total return", HELP.draftTR)}</th><th class="num">${hint("Vs. league", HELP.vsLeague)}</th>
      <th class="num">Beat league</th><th class="num">${hint("Hit", HELP.hitRate)}</th><th class="num">${hint("Bust", HELP.bustRate)}</th><th>Best pick</th></tr></thead>
    <tbody>${rows.map(r => { const rid = rosterOf[r.user_id];
      return `<tr class="${rid != null ? "click" : ""} ${r.user_id === D.me_user ? "me" : ""}" ${rid != null ? `onclick="location.hash='#/drafts/${rid}'"` : ""}>
      <td class="num" data-sort="${r.rank ?? 999}">${r.rank ?? '<span class="muted small">–</span>'}</td>${kind === "rookie" ? `<td data-sort="${r.score ?? -99}">${gradeBadge(r.grade)}</td>` : ""}
      <td><b>${esc(r.manager)}</b>${r.current ? "" : ' <span class="badge res-even">former</span>'}</td>
      <td class="num">${r.drafts}</td><td class="num">${r.n}</td><td class="num">${fmt(r.capital)}</td>
      <td class="num" data-sort="${r.return_pct}">${pctSigned(r.return_pct)}</td>
      <td class="num" data-sort="${r.vs_league_pct}"><b>${pctSigned(r.vs_league_pct)}</b></td>
      <td class="num">${r.beat_rate}%</td><td class="num">${r.hit_rate}%</td><td class="num">${r.bust_rate}%</td>
      <td class="small">${r.best[0] ? `${posBadge(r.best[0].pos)} ${pName(r.best[0])} <span class="delta-pos">+${fmt(r.best[0].vs_league)}</span>` : ""}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function drafterProfile(D, uid) {
  const block = (kind, rows) => {
    const r = rows.find(x => x.user_id === uid);
    if (!r) return null;
    const ranked = rows.filter(x => x.rank).length;
    const roundName = x => x.kind === "rookie" ? `Round ${x.round}` : `Rounds ${x.round}`;
    const pickList = xs => xs.map(p => `<div class="asset">${posBadge(p.pos)}<div class="name">${pName(p)} <span class="muted small">${esc(p.draft)} · #${p.pick_no}</span></div>
      <span class="val ${signCls(p.vs_league)}">${p.vs_league > 0 ? "+" : ""}${fmt(p.vs_league)}</span></div>`).join("");
    return { r, html: `<div class="tiles" style="margin:6px 0 10px">
        ${kind === "rookie" ? `<div class="tile"><div class="k">${hint("Rookie drafting grade", HELP.draftGrade)}</div><div class="v">${gradeBadge(r.grade)}</div><div class="d muted">${r.grade ? `#${r.rank} of ${ranked} in the league` : "fewer than 3 rookie picks"}</div></div>`
          : `<div class="tile"><div class="k">${hint("Startup rank", HELP.drafterRank)}</div><div class="v">${r.rank ? `#${r.rank}` : "–"}<span class="muted small"> of ${ranked}</span></div><div class="d muted">${r.n} picks</div></div>`}
        <div class="tile"><div class="k">${hint("Vs. league", HELP.vsLeague)}</div><div class="v">${pctSigned(r.vs_league_pct)}</div><div class="d muted">${r.drafts} draft${r.drafts === 1 ? "" : "s"} · ${r.n} picks · total return ${pctSigned(r.return_pct)}</div></div>
        <div class="tile"><div class="k">Beat the league</div><div class="v">${r.beat_rate}%</div><div class="d muted">of picks</div></div>
        <div class="tile"><div class="k">${hint("Hits / busts", HELP.hitRate + " " + HELP.bustRate)}</div><div class="v">${r.hit_rate}% / ${r.bust_rate}%</div><div class="d muted">${fmt(r.points)} points for them</div></div>
      </div>
      ${r.notes.length ? `<ul class="notes">${r.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      <div class="grid g2" style="margin-top:8px">
        <div><h3>By position</h3><table data-nosort><thead><tr><th>Pos</th><th class="num">Picks</th><th class="num">Share of capital</th><th class="num">Vs. league</th></tr></thead>
          <tbody>${Object.entries(r.by_pos).map(([p, x]) => `<tr><td>${posBadge(p)}</td><td class="num">${x.n}</td><td class="num">${x.share}%</td><td class="num">${pctSigned(x.vs_league_pct)}</td></tr>`).join("")}</tbody></table></div>
        <div><h3>By round</h3><table data-nosort><thead><tr><th>Round</th><th class="num">Picks</th><th class="num">Hit</th><th class="num">Vs. league</th></tr></thead>
          <tbody>${r.by_round.map(x => `<tr><td>${roundName(x)}</td><td class="num">${x.n}</td><td class="num">${x.hit_rate}%</td><td class="num">${pctSigned(x.vs_league_pct)}</td></tr>`).join("")}</tbody></table></div>
        <div><h3>Best picks</h3>${pickList(r.best)}</div>
        <div><h3>Worst picks</h3>${pickList(r.worst)}</div>
      </div>` };
  };
  const rookie = block("rookie", D.drafters.rookie || []), startup = block("startup", D.drafters.startup || []);
  if (!rookie && !startup) return `<p class="muted">This manager hasn't made a pick in the league's drafts yet.</p>`;
  return `<h3>Rookie drafts</h3>${rookie ? rookie.html : '<p class="muted">No rookie picks yet.</p>'}
    ${startup ? `<details class="tableview" style="margin-top:12px"><summary>Startup draft (graded separately)</summary>${startup.html}</details>` : ""}`;
}

async function viewDrafts() {
  const D = await draftsData();
  const dr = state.dr;
  if (!dr.hl) { dr.hl = D.me ? [D.me] : []; dr.hl.forEach(slotOf); }
  const key = dr.draft;
  const teams = D.teams.filter(t => t.drafts[key]);
  const picks = D.picks.filter(p => key === "all" || p.draft_id === key);
  const byChange = [...picks].sort((a, b) => b.change - a.change);
  setTimeout(() => {
    drawDraftsCharts(D); drawTeamPicks(D, key);
    $$("[data-drkind]").forEach(b => b.onclick = () => {
      state.dr.kind = b.dataset.drkind;
      $$("[data-drkind]").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
      $("#dr-rank").innerHTML = drafterTable(D, state.dr.kind);
      makeSortable($("#dr-rank"));
    });
  }, 0);
  const rows = [...teams].sort((a, b) => (b.drafts[key].vs_league_pct ?? b.drafts[key].change_pct) - (a.drafts[key].vs_league_pct ?? a.drafts[key].change_pct));
  const pickHead = `<thead><tr><th></th><th>Player</th><th>Drafted by</th><th class="num">Draft day</th><th class="num">Now</th><th class="num">Change</th><th>Trend</th></tr></thead>`;
  const pickLine = p => `<tr><td>${posBadge(p.pos)}</td><td><b>${pName(p)}</b><div class="muted small">${esc(p.draft)} · ${pickLabel(p, D.teams.length)} (#${p.pick_no})</div></td>
    <td><a href="#/drafts/${p.roster_id}">${esc(p.manager)}</a></td><td class="num">${fmt(p.draft_value)}</td><td class="num">${fmt(p.now_value)}</td>
    <td class="num ${signCls(p.change)}">${p.change > 0 ? "+" : ""}${fmt(p.change)}</td><td>${sparkline(p.history)}</td></tr>`;
  return `<div class="card"><h1>Past drafts</h1>
    <p class="muted">Every pick from the startup and rookie drafts, credited to the team that made it, valued on the day it was made and every week since.
      History comes from ${esc(D.source)} (the only free source with weekly history), so "now" can differ slightly from the blended values elsewhere in the app.
      Slow drafts: each pick's date is estimated from its position between the draft's first and last pick.</p>
    ${D.early_drafts && D.early_drafts.length ? `<div class="warnbox">Value history starts ${esc(D.history_start)}. For ${esc(D.early_drafts.join(", "))},
      "draft day" values are really values as of ${esc(D.history_start)}, so changes for those drafts cover only the period since then.</div>` : ""}</div>
  <div class="filters">
    ${segCtl("Draft", "draft", [["all", "All drafts"], ...D.drafts.map(d => [d.id, d.label])])}
    ${segCtl("Measure", "measure", [["series", "Total value"], ["index", "Index (draft day = 100)"]])}
  </div>
  <div class="card">
    <div class="row spread"><h2>Draft class value over time</h2></div>
    <div class="row" style="gap:6px;margin-bottom:6px"><span class="flabel">Highlight (up to ${MAX_HL})</span>
      ${D.teams.map(t => { const on = dr.hl.includes(t.roster_id);
        return `<button class="chip ${on ? "on" : ""}" onclick="toggleHL(${t.roster_id})" aria-pressed="${on}"><i class="lk" style="background:${on ? `var(--series-${slotOf(t.roster_id)})` : "var(--context-line)"}"></i>${esc(t.manager)}</button>`; }).join("")}
    </div>
    <div id="dr-legend"></div>
    <div id="dr-line"></div>
    <p class="muted small">${dr.measure === "index" ? "Index = current value of the players drafted so far ÷ their value on draft day × 100. Above 100 means the class has gained value." : "Sum of the value of every player the team drafted (whether or not they still roster him)."} Lines step up while a draft is in progress as picks are added. Hover or focus the chart and use ← → to read values.</p>
    <details class="tableview"><summary>View as table</summary><div class="scroll"><table>
      <thead><tr><th>Team</th><th class="num">Draft day</th><th class="num">Peak</th><th class="num">Now</th><th class="num">Change</th></tr></thead>
      <tbody>${rows.map(t => { const d = t.drafts[key]; const s = d.series.filter(v => v != null);
        return `<tr><td>${esc(t.manager)}</td><td class="num">${fmt(d.draft_value)}</td><td class="num">${fmt(Math.max(...s))}</td><td class="num">${fmt(d.now_value)}</td><td class="num">${pctTxt(d.change_pct)}</td></tr>`; }).join("")}</tbody>
    </table></div></details>
  </div>
  <div class="card"><h2>Draft scorecard</h2><div class="scroll"><table>
    <thead><tr><th>Team</th><th class="num">Picks</th><th class="num">Draft-day value</th><th class="num">Value now</th><th class="num">Change</th>
      <th class="num">${hint("Total return", HELP.draftTR)}</th><th class="num">${hint("Vs. league", HELP.vsLeague)}</th><th class="num">${hint("Pts for them", HELP.draftPts)}</th>
      <th class="num">Still on roster</th><th class="num">Still in league</th><th class="num">Value still on roster</th><th>Best riser</th><th>Biggest faller</th></tr></thead>
    <tbody>${rows.map(t => { const d = t.drafts[key];
      return `<tr class="click ${t.roster_id === D.me ? "me" : ""}" onclick="location.hash='#/drafts/${t.roster_id}'">
        <td><b>${esc(t.manager)}</b></td><td class="num">${d.n}</td><td class="num">${fmt(d.draft_value)}</td><td class="num">${fmt(d.now_value)}</td>
        <td class="num">${pctTxt(d.change_pct)}</td><td class="num" data-sort="${d.tr_change_pct}">${pctTxt(d.tr_change_pct)}</td>
        <td class="num" data-sort="${d.vs_league_pct}"><b>${pctSigned(d.vs_league_pct)}</b></td><td class="num">${fmt(d.points)}</td>
        <td class="num">${d.retained_pct}% <span class="muted small">(${d.retained}/${d.n})</span></td>
        <td class="num">${Math.round(d.in_league / d.n * 100)}%</td><td class="num">${fmt(d.retained_value)}</td>
        <td>${posBadge(d.best.pos)} ${pName(d.best)} <span class="delta-pos small">+${fmt(d.best.change)}</span></td>
        <td>${posBadge(d.worst.pos)} ${pName(d.worst)} <span class="delta-neg small">${fmt(d.worst.change)}</span></td></tr>`; }).join("")}</tbody>
  </table></div>
  <p class="muted small">Still on roster = drafted players the drafting team still owns. Still in league = rostered by anyone.</p></div>
  <div class="card"><div class="row spread"><h2>${hint("Drafter rankings", HELP.drafterRank)}</h2>
      <span class="seg" role="group" aria-label="Drafts">${DR_KINDS.map(([k, l]) => `<button class="${state.dr.kind === k ? "on" : ""}" data-drkind="${k}" aria-pressed="${state.dr.kind === k}">${l}</button>`).join("")}</span></div>
    <p class="muted small">Who gets the most out of their picks: total return (points for them plus value kept or cashed out) against what the league's picks in the same draft and rounds returned. Rookie and startup drafts are ranked separately, and the drafting grade comes from rookie drafts. Click a drafter for their profile.</p>
    <div id="dr-rank">${drafterTable(D, state.dr.kind)}</div></div>
  <div class="card"><div class="row spread"><h2>Draft picks by team</h2>
      <label class="field">Team <select id="dr-team">${[...D.teams].sort((a, b) => a.manager.localeCompare(b.manager)).map(t =>
        `<option value="${t.roster_id}" ${t.roster_id === (state.dr.team ?? D.me ?? D.teams[0].roster_id) ? "selected" : ""}>${esc(t.manager)}</option>`).join("")}</select></label></div>
    <p class="muted small">Every player the team drafted${key === "all" ? "" : " in this draft"}, with his value on draft day, the points he's scored (for them, and in anyone's lineup since), his value now, and the total return for them. Click a column to sort. <a id="dr-team-link" href="#/drafts/${state.dr.team ?? D.me ?? D.teams[0].roster_id}">Full draft report →</a></p>
    <div id="dr-team-table"></div></div>
  <div class="grid g2">
    <div class="card"><h2>Biggest risers</h2><table>${pickHead}<tbody>${byChange.slice(0, 10).map(pickLine).join("")}</tbody></table></div>
    <div class="card"><h2>Biggest fallers</h2><table>${pickHead}<tbody>${byChange.slice(-10).reverse().map(pickLine).join("")}</tbody></table></div>
  </div>
  <div class="card"><h2>Roster construction</h2>
    <p class="muted small">How each team's <b>current</b> roster was acquired, as a share of current roster value (blended values). Each player counts under his most recent move onto that team. Not affected by the draft filter.</p>
    ${legendHTML(SRC_KEYS.map((k, i) => ({ label: SRC_LABELS[k], color: `var(--series-${i + 1})`, rect: true })))}
    <div id="dr-cons"></div>
    <details class="tableview"><summary>View as table</summary><div class="scroll"><table>
      <thead><tr><th>Team</th>${SRC_KEYS.map(k => `<th class="num">${SRC_LABELS[k]}</th>`).join("")}</tr></thead>
      <tbody>${D.construction.map(c => `<tr><td>${esc(c.manager)}</td>${SRC_KEYS.map(k => `<td class="num">${c.value_pct[k]}% <span class="muted small">(${c.counts[k]} pl.)</span></td>`).join("")}</tr>`).join("")}</tbody>
    </table></div></details>
  </div>`;
}

function drawTeamPicks(D, key) {
  const sel = $("#dr-team"), host = $("#dr-team-table");
  if (!sel || !host) return;
  const draw = () => {
    const rid = +sel.value;
    state.dr.team = rid;
    $("#dr-team-link").href = `#/drafts/${rid}`;
    const picks = D.picks.filter(p => p.roster_id === rid && (key === "all" || p.draft_id === key))
      .sort((a, b) => a.draft.localeCompare(b.draft) || a.pick_no - b.pick_no);
    host.innerHTML = draftPicksTable(picks, D.teams.length, { draft: key === "all" });
    makeSortable(host);
  };
  sel.onchange = draw;
  draw();
}

function drawDraftsCharts(D) {
  const dr = state.dr, key = dr.draft;
  const host = $("#dr-line");
  if (!host) return;
  const raw = D.teams.map(t => ({ t, v: t.drafts[key] ? t.drafts[key][dr.measure] : D.dates.map(() => null) }));
  const { dates, cut } = trimDates(D.dates, raw.map(r => r.v));
  const series = raw.map(({ t, v }) => {
    const hl = dr.hl.includes(t.roster_id);
    return { id: t.roster_id, label: t.manager, values: cut(v), highlight: hl, color: hl ? `var(--series-${slotOf(t.roster_id)})` : null };
  });
  $("#dr-legend").innerHTML = legendHTML([
    ...dr.hl.map(rid => ({ label: D.teams.find(t => t.roster_id === rid).manager, color: `var(--series-${slotOf(rid)})` })),
    { label: "Other teams", color: "var(--context-line)" },
  ]);
  const draw = () => lineChart(host, { dates, series, format: measureFmt(), markers: draftMarkers(D), title: "Draft class value over time" });
  draw();
  onResize(draw, () => drawCons(D));
  drawCons(D);
}
function drawCons(D, only) {
  const host = $("#dr-cons");
  if (!host) return;
  const rows = D.construction.filter(c => !only || c.roster_id === only)
    .sort((a, b) => b.value_pct.startup - a.value_pct.startup)
    .map(c => ({ label: c.manager, parts: c.value_pct,
      tip: Object.fromEntries(SRC_KEYS.map(k => [k, `${c.counts[k]} players · ${fmt(c.values[k])} value`])) }));
  stackedBars(host, { rows, keys: SRC_KEYS, labels: SRC_LABELS, max: 100, title: "Roster construction by acquisition source" });
}
let _resize, _resizeT;
function onResize(...fns) {
  window.removeEventListener("resize", _resize);
  clearTimeout(_resizeT);  // a redraw the last page left pending mustn't draw into this one
  _resize = () => { clearTimeout(_resizeT); _resizeT = setTimeout(() => fns.forEach(f => f()), 150); };
  window.addEventListener("resize", _resize);
}

async function viewDraftTeam(rid) {
  const [D, ov] = await Promise.all([draftsData(), overview()]);
  rid = +rid;
  const team = D.teams.find(t => t.roster_id === rid);
  if (!team) return `<div class="warnbox">No such team.</div>`;
  const key = team.drafts[state.dr.draft] ? state.dr.draft : "all";
  const d = team.drafts[key];
  const picks = D.picks.filter(p => p.roster_id === rid && (key === "all" || p.draft_id === key)).sort((a, b) => a.pick_no - b.pick_no || a.draft.localeCompare(b.draft));
  const rank = [...D.teams.filter(t => t.drafts[key])].sort((a, b) => (b.drafts[key].vs_league_pct ?? 0) - (a.drafts[key].vs_league_pct ?? 0)).findIndex(t => t.roster_id === rid) + 1;
  const owner = (D.owners || {})[rid];
  const cons = D.construction.find(c => c.roster_id === rid);
  setTimeout(() => drawDraftTeam(D, team, key), 0);
  const draftTiles = D.drafts.filter(x => team.drafts[x.id]).map(x => { const s = team.drafts[x.id];
    return `<div class="tile"><div class="k">${esc(x.label)}</div><div class="v">${compact(s.now_value)}</div>
      <div class="d">from ${compact(s.draft_value)} on draft day · ${pctTxt(s.change_pct)}</div></div>`; }).join("");
  const mt = ov.teams.find(x => x.roster_id === rid);
  return `${mt ? managerHead(ov, mt, "drafting") : ""}
  <div class="filters">
    ${segCtl("Draft", "draft", [["all", "All drafts"], ...D.drafts.filter(x => team.drafts[x.id]).map(x => [x.id, x.label])])}
    ${segCtl("Measure", "measure", [["series", "Total value"], ["index", "Index (draft day = 100)"]])}
  </div>
  <div class="card"><div class="tiles">
    ${draftTiles}
    <div class="tile"><div class="k">Still on roster</div><div class="v">${d.retained_pct}%</div><div class="d muted">${d.retained} of ${d.n} picks · ${Math.round(d.in_league / d.n * 100)}% still in the league</div></div>
    <div class="tile"><div class="k">Value still on roster</div><div class="v">${compact(d.retained_value)}</div><div class="d muted">of ${compact(d.now_value)} drafted value</div></div>
    <div class="tile"><div class="k">${hint("Class rank (vs. league)", HELP.vsLeague)}</div><div class="v">${rank} of ${D.teams.filter(t => t.drafts[key]).length}</div><div class="d muted">${esc(key === "all" ? "all drafts" : D.drafts.find(x => x.id === key).label)}</div></div>
  </div></div>
  <div class="card"><h2>${hint(`Drafter profile: ${esc(team.manager)}`, HELP.drafterRank)}</h2>
    <p class="muted small">Every pick ${esc(team.manager)} has made in this league (including for teams they ran before), graded against the league's picks in the same draft and rounds. The grade comes from rookie drafts; the startup draft is shown separately.</p>
    ${drafterProfile(D, owner)}</div>
  <div class="card"><h2>Draft class value over time</h2>
    <div id="dt-legend"></div><div id="dt-line"></div>
    <p class="muted small">${state.dr.measure === "index" ? "Index = current value of the players drafted so far ÷ their draft-day value × 100." : "Sum of the value of every player this team drafted, whether or not still rostered."} The league median is the middle team at each date.</p>
  </div>
  <div class="card"><h2>Picks</h2><div class="scroll"><table>
    <thead><tr><th>Pick</th><th></th><th>Player</th><th>Drafted</th><th class="num">Draft-day value</th><th class="num">${hint("Pts for them", HELP.draftPts)}</th><th class="num">${hint("Pts total", HELP.draftPtsAll)}</th>
      <th class="num">Now</th><th class="num">Change</th><th class="num">${hint("Total return", HELP.draftTR)}</th><th>Value over time</th><th>Status</th></tr></thead>
    <tbody>${picks.map(p => `<tr>
      <td class="num">${pickLabel(p, D.teams.length)}<div class="muted small">#${p.pick_no}${key === "all" ? " · " + (p.kind === "startup" ? "SU" : p.draft.slice(0, 4)) : ""}</div></td>
      <td>${posBadge(p.pos)}</td><td><b>${pName(p)}</b></td><td class="small">${p.date}</td>
      <td class="num">${fmt(p.draft_value)}</td><td class="num">${fmt(p.points)}</td><td class="num">${fmt(p.points_all)}</td><td class="num">${fmt(p.now_value)}</td>
      <td class="num ${signCls(p.change)}">${p.change > 0 ? "+" : ""}${fmt(p.change)}</td>
      <td class="num" data-sort="${p.tr_change}">${fmt(p.total_return)} <span class="small ${signCls(p.tr_change)}">${p.tr_change > 0 ? "+" : ""}${fmt(p.tr_change)}</span></td>
      <td>${sparkline(p.history)}</td>
      <td class="small">${p.on_roster ? '<span class="badge w-contend">On roster</span>' : esc(p.status)}</td></tr>`).join("")}</tbody>
  </table></div></div>
  <div class="card"><h2>Roster construction</h2>
    <p class="muted small">How the current roster was acquired (share of current roster value). Not affected by the draft filter.</p>
    ${legendHTML(SRC_KEYS.map((k, i) => ({ label: SRC_LABELS[k], color: `var(--series-${i + 1})`, rect: true })))}
    <div id="dr-cons"></div>
    <div class="grid g2" style="margin-top:10px">${SRC_KEYS.map(k => { const ps = cons.players.filter(p => p.source === k);
      return `<div><h3>${SRC_LABELS[k]} · ${ps.length} players · ${cons.value_pct[k]}% of value</h3>${ps.map(p =>
        `<div class="asset">${posBadge(p.pos)}<div class="name">${pName(p)} <span class="muted small">${p.date || ""}</span></div><span class="val">${fmt(p.value)}</span></div>`).join("") || '<p class="muted small">None</p>'}</div>`; }).join("")}</div>
  </div>`;
}

function drawDraftTeam(D, team, key) {
  const host = $("#dt-line");
  if (!host) return;
  const m = state.dr.measure;
  const mine = team.drafts[key][m];
  const med = D.dates.map((_, i) => median(D.teams.filter(t => t.drafts[key]).map(t => t.drafts[key][m][i])));
  const { dates, cut } = trimDates(D.dates, [mine]);
  const series = [
    { id: "median", label: "League median", values: cut(med), highlight: true, color: "var(--chart-muted)" },
    { id: team.roster_id, label: team.manager, values: cut(mine), highlight: true, color: "var(--series-1)" },
  ];
  $("#dt-legend").innerHTML = legendHTML([{ label: team.manager, color: "var(--series-1)" }, { label: "League median", color: "var(--chart-muted)" }]);
  const draw = () => lineChart(host, { dates, series, format: measureFmt(), markers: draftMarkers(D), title: `${team.manager} draft class value` });
  draw();
  onResize(draw, () => drawCons(D, team.roster_id));
  drawCons(D, team.roster_id);
}

// ---------------------------------------------------------------- waivers
state.wv = { season: "all" };
async function waiversData() {
  if (!state.waiversData) state.waiversData = await api("/api/waivers");
  return state.waiversData;
}
function setWv(k, v) { state.wv[k] = v; route(); }
window.setWv = setWv;
const wvSeg = (W, teamPage) => `<div><span class="flabel">Season</span><span class="seg">${[["all", "All seasons"], ...W.seasons.map(s => [String(s), String(s)])].map(([v, l]) =>
  `<button class="${state.wv.season === v ? "on" : ""}" onclick='setWv("season", ${JSON.stringify(v)})'>${l}</button>`).join("")}</span></div>`;
const howCell = p => p.type === "claim" ? `Claim${p.bid ? ` · $${p.bid}` : ""}` : "Free agent";
const outcomeCell = p => p.on_roster ? '<span class="badge w-contend">On roster</span>' : esc(p.outcome);

async function viewWaivers() {
  const W = await waiversData();
  const dr = state.dr;
  if (!dr.hl) { dr.hl = W.me ? [W.me] : []; dr.hl.forEach(slotOf); }
  const key = state.wv.season;
  const ps = W.pickups.filter(p => key === "all" || String(p.season) === key);
  const rows = [...W.teams].sort((a, b) => b.stats[key].captured - a.stats[key].captured);
  const pkHead = (metric) => `<thead><tr><th></th><th>Player</th><th>Picked up by</th><th class="num">${hint("At pickup", HELP.atPickup)}</th><th class="num">${metric}</th><th>Trend</th></tr></thead>`;
  const pkRow = (p, field) => `<tr><td>${posBadge(p.pos)}</td><td><b>${pName(p)}</b><div class="muted small">${p.date} · ${howCell(p)} · ${esc(p.outcome)}</div></td>
    <td><a href="#/waivers/${p.roster_id}">${esc(p.manager)}</a></td><td class="num">${fmt(p.value_at_pickup)}</td>
    <td class="num"><b>${field === "start_points" ? p.start_points.toFixed(1) : fmt(p[field])}</b>${field === "start_points" ? `<div class="muted small">${p.starts} starts</div>` : ""}</td><td>${sparkline(p.history)}</td></tr>`;
  setTimeout(() => drawWaivers(W), 0);
  const best = b => b ? `${posBadge(b.pos)} ${pName(b)}` : '<span class="muted">–</span>';
  return `<div class="card"><h1>Pickup history</h1>
    <p class="muted">Every player added from waivers or free agency, held until that team dropped or traded him. Two ways to judge a pickup:
      <b>${hint("value captured", HELP.captured)}</b> (what he's worth to the team today, in dynasty value) and
      <b>${hint("start points", HELP.startPts)}</b> (fantasy points he scored in their starting lineup). Values come from ${esc(W.source)}.</p></div>
  <div class="filters">${wvSeg(W)}</div>
  <div class="card"><h2>Who picks up the most players</h2>
    ${legendHTML([{ label: "Waiver claims", color: "var(--series-1)", rect: true }, { label: "Free-agent adds", color: "var(--series-2)", rect: true }])}
    <div id="wv-count"></div>
    <details class="tableview"><summary>View as table</summary><table>
      <thead><tr><th>Team</th><th class="num">Claims</th><th class="num">Free agents</th><th class="num">Total</th><th class="num">FAAB spent</th></tr></thead>
      <tbody>${[...W.teams].sort((a, b) => b.stats[key].n - a.stats[key].n).map(t => { const s = t.stats[key];
        return `<tr><td>${esc(t.manager)}</td><td class="num">${s.claims}</td><td class="num">${s.fa}</td><td class="num">${s.n}</td><td class="num">$${s.faab}</td></tr>`; }).join("")}</tbody>
    </table></details>
  </div>
  <div class="card"><h2>Value of pickups on roster over time</h2>
    <div class="row" style="gap:6px;margin-bottom:6px"><span class="flabel">Highlight (up to ${MAX_HL})</span>
      ${W.teams.map(t => { const on = dr.hl.includes(t.roster_id);
        return `<button class="chip ${on ? "on" : ""}" onclick="toggleHL(${t.roster_id})" aria-pressed="${on}"><i class="lk" style="background:${on ? `var(--series-${slotOf(t.roster_id)})` : "var(--context-line)"}"></i>${esc(t.manager)}</button>`; }).join("")}
    </div>
    <div id="wv-legend"></div><div id="wv-line"></div>
    <p class="muted small">Total dynasty value of the waiver/FA pickups each team was holding at each date. Falls when a team drops or trades a pickup. Hover or focus the chart and use ← → to read values.</p>
  </div>
  <div class="card"><h2>Waiver scorecard</h2><div class="scroll"><table>
    <thead><tr><th>Team</th><th class="num">${hint("Pickups", HELP.pickups)}</th><th class="num">${hint("FAAB", HELP.faab)}</th>
      <th class="num">${hint("Still rostered", HELP.stillRostered)}</th><th class="num">${hint("Hits", HELP.hits)}</th>
      <th class="num">${hint("Value at pickup", HELP.atPickup)}</th><th class="num">${hint("Value captured", HELP.captured)}</th>
      <th class="num">${hint("Start points", HELP.startPts)}</th><th>Best pickup (value)</th><th>Best pickup (points)</th></tr></thead>
    <tbody>${rows.map(t => { const s = t.stats[key];
      return `<tr class="click ${t.roster_id === W.me ? "me" : ""}" onclick="location.hash='#/waivers/${t.roster_id}'">
        <td><b>${esc(t.manager)}</b></td><td class="num">${s.n}</td><td class="num">$${s.faab}</td><td class="num">${s.on_roster}</td><td class="num">${s.hits}</td>
        <td class="num">${fmt(s.value_at_pickup)}</td><td class="num"><b>${fmt(s.captured)}</b></td>
        <td class="num">${s.start_points.toFixed(1)} <span class="muted small">(${s.starts})</span></td>
        <td>${best(s.best_value)}${s.best_value ? ` <span class="small muted">${fmt(s.best_value.value)}</span>` : ""}</td>
        <td>${best(s.best_points)}${s.best_points ? ` <span class="small muted">${s.best_points.value.toFixed(1)} pts</span>` : ""}</td></tr>`; }).join("")}</tbody>
  </table></div>
  <p class="muted small">Sorted by value captured. Start points show the number of starts in parentheses.</p></div>
  <div class="grid g2">
    <div class="card"><h2>Best pickups by value captured</h2><table>${pkHead(hint("Captured", HELP.captured))}<tbody>${[...ps].sort((a, b) => b.captured - a.captured).slice(0, 10).map(p => pkRow(p, "captured")).join("")}</tbody></table></div>
    <div class="card"><h2>Best pickups by start points</h2><table>${pkHead(hint("Start pts", HELP.startPts))}<tbody>${[...ps].sort((a, b) => b.start_points - a.start_points).slice(0, 10).map(p => pkRow(p, "start_points")).join("")}</tbody></table></div>
  </div>`;
}

function drawWaivers(W) {
  const key = state.wv.season, dr = state.dr;
  const countHost = $("#wv-count");
  if (!countHost) return;
  const sorted = [...W.teams].sort((a, b) => b.stats[key].n - a.stats[key].n);
  const max = Math.max(1, ...sorted.map(t => t.stats[key].n));
  const drawCount = () => stackedBars(countHost, {
    rows: sorted.map(t => ({ label: t.manager, parts: { claim: t.stats[key].claims, fa: t.stats[key].fa },
      tip: { claim: `$${t.stats[key].faab} FAAB spent`, fa: "no FAAB cost" } })),
    keys: ["claim", "fa"], labels: { claim: "Waiver claims", fa: "Free-agent adds" }, max, text: v => String(v),
    title: "Pickups per team",
  });
  const raw = W.teams.map(t => ({ t, v: t.stats[key].series }));
  const { dates, cut } = trimDates(W.dates, raw.map(r => r.v));
  const series = raw.map(({ t, v }) => {
    const hl = dr.hl.includes(t.roster_id);
    return { id: t.roster_id, label: t.manager, values: cut(v), highlight: hl, color: hl ? `var(--series-${slotOf(t.roster_id)})` : null };
  });
  $("#wv-legend").innerHTML = legendHTML([
    ...dr.hl.map(rid => ({ label: W.teams.find(t => t.roster_id === rid).manager, color: `var(--series-${slotOf(rid)})` })),
    { label: "Other teams", color: "var(--context-line)" },
  ]);
  const drawLine = () => lineChart($("#wv-line"), { dates, series, format: compact, title: "Value of pickups on roster" });
  drawCount(); drawLine();
  onResize(drawCount, drawLine);
}

async function viewWaiverTeam(rid) {
  const [W, ov] = await Promise.all([waiversData(), overview()]);
  rid = +rid;
  const team = W.teams.find(t => t.roster_id === rid);
  if (!team) return `<div class="warnbox">No such team.</div>`;
  const key = state.wv.season, s = team.stats[key];
  const rank = f => [...W.teams].sort((a, b) => b.stats[key][f] - a.stats[key][f]).findIndex(t => t.roster_id === rid) + 1;
  const ps = W.pickups.filter(p => p.roster_id === rid && (key === "all" || String(p.season) === key)).sort((a, b) => b.date.localeCompare(a.date));
  setTimeout(() => drawWaiverTeam(W, team), 0);
  const n = W.teams.length;
  const mt = ov.teams.find(x => x.roster_id === rid);
  return `${mt ? managerHead(ov, mt, "pickups") : ""}
  <div class="filters">${wvSeg(W)}</div>
  <div class="card"><div class="tiles">
    <div class="tile"><div class="k">${hint("Pickups", HELP.pickups)}</div><div class="v">${s.n}</div><div class="d muted">${s.claims} claims · ${s.fa} free agents · #${rank("n")} of ${n}</div></div>
    <div class="tile"><div class="k">${hint("FAAB spent", HELP.faab)}</div><div class="v">$${s.faab}</div><div class="d muted">${s.claims ? `$${(s.faab / s.claims).toFixed(0)} per claim` : "–"}</div></div>
    <div class="tile"><div class="k">${hint("Hits", HELP.hits)}</div><div class="v">${s.hits}</div><div class="d muted">${s.n ? Math.round(s.hits / s.n * 100) : 0}% of pickups · ${s.on_roster} still rostered</div></div>
    <div class="tile"><div class="k">${hint("Value captured", HELP.captured)}</div><div class="v">${compact(s.captured)}</div><div class="d muted">#${rank("captured")} of ${n} · from ${compact(s.value_at_pickup)} at pickup</div></div>
    <div class="tile"><div class="k">${hint("Start points", HELP.startPts)}</div><div class="v">${s.start_points.toFixed(0)}</div><div class="d muted">#${rank("start_points")} of ${n} · ${s.starts} starts</div></div>
  </div></div>
  <div class="card"><h2>Value of pickups on roster over time</h2><div id="wt-legend"></div><div id="wt-line"></div>
    <p class="muted small">Total dynasty value of the pickups this team was holding at each date, vs. the league median.</p></div>
  <div class="card"><h2>All pickups</h2><div class="scroll"><table>
    <thead><tr><th>Date</th><th></th><th>Player</th><th>How</th><th class="num">${hint("At pickup", HELP.atPickup)}</th><th class="num">${hint("Peak held", HELP.peak)}</th>
      <th class="num">Now</th><th class="num">${hint("Captured", HELP.captured)}</th><th class="num">${hint("Start pts", HELP.startPts)}</th><th>Value since pickup</th><th>Outcome</th></tr></thead>
    <tbody>${ps.map(p => `<tr><td class="small">${p.date}<div class="muted">${p.week == null ? `${p.season} offseason` : `${p.season} wk ${p.week}`}</div></td><td>${posBadge(p.pos)}</td><td><b>${pName(p)}</b></td>
      <td class="small">${howCell(p)}</td><td class="num">${fmt(p.value_at_pickup)}</td><td class="num">${fmt(p.peak)}</td><td class="num">${fmt(p.now_value)}</td>
      <td class="num"><b>${fmt(p.captured)}</b></td><td class="num">${p.start_points.toFixed(1)}<div class="muted small">${p.starts} starts</div></td>
      <td>${sparkline(p.history)}</td><td class="small">${outcomeCell(p)}</td></tr>`).join("") || '<tr><td colspan="11" class="muted">No pickups.</td></tr>'}</tbody>
  </table></div></div>`;
}

function drawWaiverTeam(W, team) {
  const host = $("#wt-line");
  if (!host) return;
  const key = state.wv.season;
  const mine = team.stats[key].series;
  const med = W.dates.map((_, i) => median(W.teams.map(t => t.stats[key].series[i])));
  const { dates, cut } = trimDates(W.dates, [mine]);
  const series = [
    { id: "median", label: "League median", values: cut(med), highlight: true, color: "var(--chart-muted)" },
    { id: team.roster_id, label: team.manager, values: cut(mine), highlight: true, color: "var(--series-1)" },
  ];
  $("#wt-legend").innerHTML = legendHTML([{ label: team.manager, color: "var(--series-1)" }, { label: "League median", color: "var(--chart-muted)" }]);
  const draw = () => lineChart(host, { dates, series, format: compact, title: `${team.manager} pickup value` });
  draw();
  onResize(draw);
}

// ---------------------------------------------------------------- sortable tables
// Every table with a <thead> sorts by clicking a header (or Enter/Space on it). A cell's
// data-sort overrides its text. The last sort per page + table is remembered.
const sortMemory = {};
function sortKeyOf(td) {
  if (!td) return null;
  const raw = (td.dataset.sort ?? td.textContent).trim();
  if (raw === "" || raw === "–" || raw === "-") return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;  // ISO dates sort as text
  const m = raw.replace(/−/g, "-").match(/^[+-]?\$?\d[\d,]*(\.\d+)?/);
  return m ? parseFloat(m[0].replace(/[$,+]/g, "")) : raw.toLowerCase();
}
function sortTable(table, col, dir) {
  const body = table.tBodies[0];
  const keyed = [...body.rows].map((r, i) => ({ r, i, k: sortKeyOf(r.cells[col]) }));
  keyed.sort((a, b) => {
    if (a.k === null || b.k === null) return (a.k === null) - (b.k === null) || a.i - b.i;  // blanks last
    const c = typeof a.k === typeof b.k ? (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) : (typeof a.k === "number" ? -1 : 1);
    return (dir === "asc" ? c : -c) || a.i - b.i;
  });
  keyed.forEach(x => body.append(x.r));
  const hdr = table.tHead.rows[table.tHead.rows.length - 1];
  [...hdr.cells].forEach((th, i) => th.classList.contains("sort") && th.setAttribute("aria-sort", i === col ? (dir === "asc" ? "ascending" : "descending") : "none"));
}
function makeSortable(root) {
  $$("table", root).forEach((table, ti) => {
    if (table.hasAttribute("data-nosort") || !table.tHead || !table.tBodies[0]) return;
    const key = `${(location.hash || "#/").split("?")[0]}|${table.id || ti}`;
    const hdr = table.tHead.rows[table.tHead.rows.length - 1];
    [...hdr.cells].forEach((th, ci) => {
      if (!th.textContent.trim() || th.classList.contains("sort")) return;
      th.classList.add("sort"); th.tabIndex = 0; th.setAttribute("aria-sort", "none");
      const go = () => {
        const prev = sortMemory[key];
        const first = [...table.tBodies[0].rows].map(r => sortKeyOf(r.cells[ci])).find(k => k !== null);
        const dir = prev && prev.col === ci ? (prev.dir === "asc" ? "desc" : "asc") : (typeof first === "number" ? "desc" : "asc");
        sortMemory[key] = { col: ci, dir };
        sortTable(table, ci, dir);
      };
      th.addEventListener("click", e => { if (!e.target.closest("a,button,input,select")) go(); });
      th.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target === th) { e.preventDefault(); go(); } });
    });
    const mem = sortMemory[key];
    if (mem) sortTable(table, mem.col, mem.dir);
  });
}

// ---------------------------------------------------------------- rankings
const WINDOW_SLOT = { contend: 1, middle: 2, rebuild: 3 };
async function rankingsData() {
  if (!state.rankingsData) state.rankingsData = await api("/api/rankings");
  return state.rankingsData;
}
const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
function heatCell(team, pos, need, kind) {
  const s = -need;  // strength: + = above league average
  const bin = s >= 1.25 ? ["s3", "strong"] : s >= 0.75 ? ["s2", "mid"] : s >= 0.25 ? ["s1", "weak"] : s > -0.25 ? ["mid", "weak"]
    : s > -0.75 ? ["n1", "weak"] : s > -1.25 ? ["n2", "mid"] : ["n3", "strong"];
  const words = Math.abs(s) < 0.05 ? "right at the league average" : `${Math.abs(s).toFixed(2)} standard deviations ${s > 0 ? "above" : "below"} the league average`;
  return `<td class="hc" data-sort="${s.toFixed(2)}" style="background:var(--div-${bin[0]});color:var(--on-div-${bin[1]})"
    ${tipAttr(`${team} · ${pos} ${kind}: ${words}.`, false)}>${s > 0 ? "+" : ""}${s.toFixed(1)}</td>`;
}

async function viewRankings() {
  const R = await rankingsData();
  const dr = state.dr;
  if (!dr.hl) { dr.hl = R.me ? [R.me] : []; dr.hl.forEach(slotOf); }
  setTimeout(() => drawRankings(R), 0);
  const P = R.positions;
  return `<div class="card"><h1>Franchise rankings</h1>
    <p class="muted">${hint("Franchise score", HELP.franchise)} rates each team's overall state: everything it owns (rostered players plus rookie picks for the next 3 drafts),
      on one value scale, relative to the league average. 100 = average. It measures assets, not this season's strength; see the league map for both together.
      Click any column header to sort.</p></div>
  <div class="card"><h2>Rankings</h2><div class="scroll"><table id="rank-table">
    <thead><tr><th class="num">#</th><th>Team</th><th>${hint("Window", HELP.window)}</th><th class="num">${hint("Franchise score", HELP.franchise)}</th>
      <th class="num">${hint("Total value", HELP.franchiseValue)}</th><th class="num">${hint("Top-10 players", HELP.core)}</th><th class="num">${hint("Depth", HELP.depthValue)}</th>
      <th class="num">${hint("Picks", HELP.pickValue)}</th>${R.pick_seasons.map(s => `<th class="num">${s} picks</th>`).join("")}
      <th class="num">${hint("Win-now", HELP.winnowTotal)}</th><th class="num">${hint("Age", HELP.age)}</th><th>Top players</th></tr></thead>
    <tbody>${R.teams.map(t => `<tr class="click ${t.roster_id === R.me ? "me" : ""}" onclick="location.hash='#/team/${t.roster_id}'">
      <td class="num">${t.franchise_rank}</td><td><b>${esc(t.manager)}</b><div class="muted small">${esc(t.team_name)}</div></td>
      <td data-sort="${t.contend_score}">${windowBadge(t.window)}</td><td class="num"><b>${t.franchise_score}</b></td>
      <td class="num">${fmt(t.franchise_value)}</td><td class="num">${fmt(t.core)}</td><td class="num">${fmt(t.depth)}</td><td class="num">${fmt(t.pick_value)}</td>
      ${R.pick_seasons.map(s => `<td class="num">${fmt(t.pick_seasons[s])}</td>`).join("")}
      <td class="num">${fmt(t.win_now)}</td><td class="num">${t.age}</td>
      <td class="small nowrap">${t.top_players.map(p => `${posBadge(p.pos)} ${pName(p)}`).join("<br>")}</td></tr>`).join("")}</tbody>
  </table></div></div>
  <div class="grid g2">
    <div class="card"><h2>${hint("League map", HELP.leagueMap)}</h2>
      ${legendHTML([...Object.entries(WINDOW_SLOT).map(([w, s]) => ({ label: WINDOW_LABEL[w], color: `var(--series-${s})`, rect: true }))])}
      <div id="rk-map"></div>
      <p class="muted small">Circled = you. Hover or tab to a dot for details.</p>
      <details class="tableview"><summary>View as table</summary><table>
        <thead><tr><th>Team</th><th>Window</th><th class="num">Win-now</th><th class="num">Franchise value</th></tr></thead>
        <tbody>${R.teams.map(t => `<tr><td>${esc(t.manager)}</td><td>${WINDOW_LABEL[t.window]}</td><td class="num">${fmt(t.win_now)}</td><td class="num">${fmt(t.franchise_value)}</td></tr>`).join("")}</tbody>
      </table></details>
    </div>
    <div class="card"><h2>What each franchise is made of</h2>
      ${legendHTML([{ label: "Top-10 players", color: "var(--series-1)", rect: true }, { label: "Depth", color: "var(--series-2)", rect: true }, { label: "Draft picks", color: "var(--series-3)", rect: true }])}
      <div id="rk-comp"></div>
      <p class="muted small">Total franchise value split into the 10 most valuable players, the rest of the roster, and owned rookie picks.</p>
    </div>
  </div>
  <div class="card"><h2>Roster value over time</h2>
    <div class="row" style="gap:6px;margin-bottom:6px"><span class="flabel">Highlight (up to ${MAX_HL})</span>
      ${R.teams.map(t => { const on = dr.hl.includes(t.roster_id);
        return `<button class="chip ${on ? "on" : ""}" onclick="toggleHL(${t.roster_id})" aria-pressed="${on}"><i class="lk" style="background:${on ? `var(--series-${slotOf(t.roster_id)})` : "var(--context-line)"}"></i>${esc(t.manager)}</button>`; }).join("")}
    </div>
    <div id="rk-legend"></div><div id="rk-line"></div>
    <p class="muted small">Each team's roster at every weekly snapshot, rebuilt by replaying every draft pick, trade and waiver move, valued with DynastyProcess weekly values.
      Players only (there's no history of pick values). Climbs during the startup draft as rosters fill. Hover or focus and use ← → to read values.</p>
  </div>
  <div class="card"><h2>${hint("Positional strength heatmap", HELP.heat)}</h2>
    <div class="row spread"><span class="scale">Need ${["n3", "n2", "n1", "mid", "s1", "s2", "s3"].map(b => `<i style="background:var(--div-${b})"></i>`).join("")} Strength</span>
      <span class="muted small">Numbers = standard deviations from league average. Click a column to sort.</span></div>
    <div class="scroll"><table class="heat" id="rk-heat" style="margin-top:8px">
      <thead><tr><th></th><th class="grp" colspan="${P.length}">Now (starters)</th><th class="grp" colspan="${P.length}">Long-term (dynasty)</th></tr>
        <tr><th>Team</th>${P.map(p => `<th class="num">${p}</th>`).join("")}${P.map(p => `<th class="num">${p}</th>`).join("")}</tr></thead>
      <tbody>${R.teams.map(t => `<tr class="${t.roster_id === R.me ? "me" : ""}"><td><b>${esc(t.manager)}</b></td>
        ${P.map(p => heatCell(t.manager, p, t.need_now[p], "now")).join("")}${P.map(p => heatCell(t.manager, p, t.need_future[p], "long-term")).join("")}</tr>`).join("")}</tbody>
    </table></div>
  </div>
  <div class="card"><h2>Age structure</h2>
    ${legendHTML(R.age_buckets.map((b, i) => ({ label: b.label, color: `var(--age-${i + 1})`, rect: true })))}
    <div id="rk-age"></div>
    <p class="muted small">Share of each team's player value by age (youngest teams first). Rebuilders want value on the left; contenders' value tends to sit older.</p>
    <details class="tableview"><summary>View as table</summary><table>
      <thead><tr><th>Team</th>${R.age_buckets.map(b => `<th class="num">${b.label}</th>`).join("")}<th class="num">Avg age</th></tr></thead>
      <tbody>${R.teams.map(t => `<tr><td>${esc(t.manager)}</td>${R.age_buckets.map(b => `<td class="num">${fmt(t.age_value[b.key])}</td>`).join("")}<td class="num">${t.age}</td></tr>`).join("")}</tbody>
    </table></details>
  </div>`;
}

function drawRankings(R) {
  if (!$("#rk-map")) return;
  const dr = state.dr;
  const drawMap = () => scatter($("#rk-map"), {
    points: R.teams.map(t => ({ id: t.roster_id, label: t.manager, x: t.win_now, y: t.franchise_value, color: `var(--series-${WINDOW_SLOT[t.window]})`,
      highlight: t.roster_id === R.me,
      tip: [["Franchise value", fmt(t.franchise_value)], ["Win-now lineup", fmt(t.win_now)], ["Franchise score", String(t.franchise_score)], ["Window", WINDOW_LABEL[t.window]]] })),
    xLabel: "Win-now strength (starting lineup) →", yLabel: "Franchise value →", refX: mean(R.teams.map(t => t.win_now)), refY: mean(R.teams.map(t => t.franchise_value)),
    quadrants: { tr: "Loaded: strong now and later", tl: "Rebuilding with assets", br: "Win-now, thinner future", bl: "Weak now and later" },
    title: "League map", height: 400,
  });
  const byValue = [...R.teams].sort((a, b) => b.franchise_value - a.franchise_value);
  const drawComp = () => stackedBars($("#rk-comp"), {
    rows: byValue.map(t => ({ label: t.manager, parts: { core: t.core, depth: t.depth, picks: t.pick_value },
      tip: { core: `${fmt(t.core)} value`, depth: `${fmt(t.depth)} value`, picks: `${t.n_picks} picks · ${fmt(t.pick_value)} value` } })),
    keys: ["core", "depth", "picks"], labels: { core: "Top-10 players", depth: "Depth", picks: "Draft picks" },
    max: Math.max(...R.teams.map(t => t.franchise_value)), text: v => compact(v), title: "Franchise value composition",
  });
  const series = R.teams.map(t => {
    const hl = dr.hl.includes(t.roster_id);
    return { id: t.roster_id, label: t.manager, values: t.history, highlight: hl, color: hl ? `var(--series-${slotOf(t.roster_id)})` : null };
  });
  const { dates, cut } = trimDates(R.dates, series.map(s => s.values));
  series.forEach(s => (s.values = cut(s.values)));
  $("#rk-legend").innerHTML = legendHTML([
    ...dr.hl.map(rid => ({ label: R.teams.find(t => t.roster_id === rid).manager, color: `var(--series-${slotOf(rid)})` })),
    { label: "Other teams", color: "var(--context-line)" },
  ]);
  const drawLine = () => lineChart($("#rk-line"), { dates, series, format: compact, title: "Roster value over time" });
  const keys = R.age_buckets.map(b => b.key);
  const drawAge = () => stackedBars($("#rk-age"), {
    rows: [...R.teams].sort((a, b) => a.age - b.age).map(t => {
      const tot = keys.reduce((s, k) => s + t.age_value[k], 0) || 1;
      return { label: t.manager, parts: Object.fromEntries(keys.map(k => [k, t.age_value[k] / tot * 100])),
        tip: Object.fromEntries(keys.map(k => [k, `${fmt(t.age_value[k])} value`])) };
    }),
    keys, labels: Object.fromEntries(R.age_buckets.map(b => [b.key, b.label])), max: 100,
    colors: keys.map((_, i) => `var(--age-${i + 1})`), onColors: keys.map((_, i) => `var(--on-age-${i + 1})`), title: "Age structure",
  });
  drawMap(); drawComp(); drawLine(); drawAge();
  onResize(drawMap, drawComp, drawLine, drawAge);
}

// ---------------------------------------------------------------- opportunity: waiver wire + breakouts
const SIGNAL_LABEL = { rising: "Rising role", efficient: "Efficient", vacancy_now: "Opening now", vacancy_next: "Path opening", fa_move: "Contract-year backup", injured: "Injured stash" };
const SIGNAL_HELP = {
  rising: "His share of snaps, or of his team's opportunities at his position, is up over the last 3 games.",
  efficient: "Scores more fantasy points per opportunity (carries + 1.5× targets; dropbacks for QBs) than the median regular at his position, so a bigger role should pay off. The strongest signal in backtests: it predicted value gains in every season tested.",
  vacancy_now: "A player ahead of him on the depth chart is out right now. Full credit when that player is on IR or PUP, half for a likely short absence (Out, Doubtful, suspended). No credit if he's on IR himself, since the starter will probably be back first.",
  injured: "He's on IR or PUP himself. Any breakout case is about next season, not now. Injuries ahead of him don't count toward his score.",
  vacancy_next: "A player ahead of him may not be back next season: contract ending, or the team can cut him cheaply. Shown for context only, and not counted in the score: in backtests these players did worse than average every season, because teams usually bring in a replacement.",
  fa_move: "His contract ends this season while he's stuck behind a starter, so he may sign somewhere with a bigger role. This is the Isaiah Likely path. It predicted value gains in every season tested.",
};
Object.assign(HELP, {
  breakout: "0–100. How strongly usage, depth-chart and contract signals point to a bigger role ahead. It's discounted for players who already have a full role, who are already valued as stars, or who are past age 25. Hover a player's signal tags for the specifics.",
  oppScore: "0–100. His current role: share of his team's opportunities at his position (carries + 1.5× targets, or dropbacks for QBs), blended with snap share over the last 3 games.",
  pickupScore: "His value to your team (dynasty value adjusted for your window and positional needs, the same as in trades), plus a breakout allowance of up to 750 at a breakout score of 100. A projected starter no value source has priced yet (or a projected starting QB priced below that) is valued like the cheaper starters at his position projected about the same.",
  snaps: "Share of his team's offensive snaps over his last 3 games (whole season below).",
  share: "His share of his team's weighted opportunities at his position over the last 3 games: carries + 1.5× targets, or dropbacks for QBs.",
  eff: "Fantasy points per opportunity vs. the median regular at his position, pooling this season and half of last season. 1.00× = median.",
  depthChart: "His place on his NFL team's depth chart, ranked by opportunities per game (recent games weighted up), with Sleeper's depth chart as the tiebreaker.",
  contract: "Final season of his current contract (OverTheCap via nflverse) and its average annual value. Hover for whether he's likely to be back.",
  rising: "Free agents whose value is rising or about to: projected starters the market still prices as backups, a FantasyCalc value up 25%+ over 30 days, or a growing role (breakout score 40+). Best pickup score for your team first.",
  bid: "Suggested FAAB bid: the median winning bid on the 8 most similar-value claims in this league over the last two seasons, with the middle half of those bids as the range. Projected starting QBs (marked QB) are bid from past claims on QBs projected to start instead, since superflex managers pay for those whatever their value.",
  gain: "Pickup score of the player minus the pickup score of the player you'd drop.",
  drops: "Your lowest pickup scores among active (non-taxi, non-IR) players: the cheapest roster spots to open.",
  backtest: "The model run as it would have looked at the end of each past season (that season's usage, contracts in force then and values then), compared with values a year later. Players already worth 4,000+ are excluded. A hit gained 500+ value.",
  shakeup: "Starters who may not be on their team next season (contract ending, or cheap to cut) or who are out now, and the next players in line behind them.",
});
const pctCell = v => (v == null ? "–" : `${Math.round(v * 100)}%`);
const sigChips = a => ((a.opp || {}).notes || []).map(n => `<span class="badge tag sig" ${tipAttr(`${n.text}. ${SIGNAL_HELP[n.key]}`)}>${SIGNAL_LABEL[n.key]}</span>`).join(" ");
const boCell = a => `<td class="num" data-sort="${a.breakout}"><b class="${a.breakout >= 40 ? "bo-hi" : ""}">${a.breakout}</b></td>`;
function roleCells(a) {
  const r = (a.opp || {}).role;
  if (!r) return `<td class="num">–</td>`.repeat(4);
  return `<td class="num" data-sort="${r.snap_l3}">${pctCell(r.snap_l3)}<div class="muted small">${pctCell(r.snap)} season</div></td>
    <td class="num" data-sort="${r.share_l3}">${pctCell(r.share_l3)}</td><td class="num">${r.ppg.toFixed(1)}</td>
    <td class="num" data-sort="${r.eff ?? ""}">${r.eff == null ? "–" : r.eff.toFixed(2) + "×"}</td>`;
}
function depthCell(a) {
  const d = (a.opp || {}).depth;
  if (!d || !d.label) return `<td class="muted">–</td>`;
  const ahead = d.ahead.map(q => `${pName(q)}${q.injury ? ` <span class="delta-neg">${esc(q.injury)}</span>` : ""}`).join(", ");
  return `<td data-sort="${d.rank}">${esc(a.nfl_team)} ${esc(d.label)}${ahead ? `<div class="muted small">behind ${ahead}</div>` : ""}</td>`;
}
function contractCell(a, season) {
  const c = (a.opp || {}).contract;
  if (!c || c.end == null) return `<td class="muted" data-sort="">–</td>`;
  const tip = c.leave_why || `Under contract through ${c.end}.`;
  return `<td data-sort="${c.end}"><span class="has-tip ${c.end <= season ? "delta-neg" : ""}" ${tipAttr(tip)}>${c.end}</span>${c.apy ? `<div class="muted small">$${c.apy.toFixed(1)}M/yr</div>` : ""}</td>`;
}
const metaLine = a => `<div class="muted small">${assetMeta(a)}${a.years_exp != null ? ` · yr ${a.years_exp + 1}` : ""}</div>`;
const playerCell = a => `<td><b>${playerLink(a.id, a.name)}</b>${metaLine(a)}</td>`;
const usageNote = W => W.weeks ? `usage from weeks 1–${W.weeks} of ${W.role_season}` : "no usage data yet";

async function pickupsData() {
  if (!state.pickupsData) state.pickupsData = await api("/api/pickups");
  return state.pickupsData;
}
async function breakoutsData() {
  if (!state.breakoutsData) state.breakoutsData = await api("/api/breakouts");
  return state.breakoutsData;
}

state.wire = { pos: "", q: "" };
// Value cell; marks values estimated for projected starters no value source has priced yet.
const wireValCell = a => `<td class="num" data-sort="${a.value}">${fmt(a.value)}${a.est ? ` <span class="badge" ${tipAttr(`Estimated: ${a.est.market ? `his value sources still price him as a backup (${fmt(a.est.market)})` : "no value source has priced him yet"}. Projected to start in week ${a.proj.week} (${a.proj.pts} pts), so he's valued like the cheaper of the ${a.est.n} starting ${a.pos}s projected closest to him.`)}>est.</span>` : ""}</td>`;
const bidCell = b => `<td class="num" data-sort="${b.mid}"${b.basis === "qb_starters" ? ` ${tipAttr(`Starting QB: bid from this league's ${b.n} past winning claims on QBs projected to start, not from his value. Median $${b.mid}, middle half $${b.lo}–$${b.hi}. Highest: ${b.top.join(", ")}.`)}`
  : b.basis === "hot" ? ` ${tipAttr(`Coming off a starter-level week: bid from this league's ${b.n} claims this season on players right after one, not from his value (the value sources are slow to react). Median $${b.mid}, middle half $${b.lo}–$${b.hi}.`)}` : ""}><b>$${b.mid}</b><div class="muted small">$${b.lo}–$${b.hi}${b.basis === "qb_starters" ? " · QB" : b.basis === "hot" ? " · big week" : ""}</div></td>`;
// Last week's top scorers among free agents (and the ones claimed since).
state.hotPos = state.hotPos || "";
const HOT_HELP = "Every player's points last week in your league's scoring, for the players who are free agents right now, most first. A starter-level week (top 24 at RB/WR, top 12 at TE, QBs by your league's QB count) is marked; those players' bids come from what this league has paid this season for a player right after one. Proj is Sleeper's projection for that week, so a big gap means it came out of nowhere. Last 3: his points the three weeks before (– = didn't play). Claimed since: players from that week who've already been picked up.";
function hotCard(H, season) {
  if (!H || !H.fresh || !(H.players.length || H.claimed.length)) return "";
  const pos = state.hotPos, rows = H.players.filter(p => !pos || p.pos === pos);
  const rank = p => p.rank ? `<span class="badge ${p.big ? "acc-Likely" : "res-even"}" ${p.big ? tipAttr(`A starter-level week: top ${H.cuts[p.pos]} at ${p.pos}.`) : ""}>${esc(p.pos)}${p.rank}</span>` : "";
  const recent = p => p.recent.map(v => v == null ? "–" : (+v).toFixed(1)).join(" · ");
  const when = d => d ? shortDate(d) : "";
  return `<div class="card" id="fa-hot"><div class="row spread"><h2>${hint(`Last week's top scorers on waivers · week ${H.week}`, HOT_HELP)}</h2>
      <div class="row" role="group" aria-label="Position">${["", "QB", "RB", "WR", "TE"].map(k => `<button class="chip ${k === pos ? "on" : ""}" data-hot-pos="${k}" aria-pressed="${k === pos}">${k || "All"}</button>`).join("")}</div></div>
    ${rows.length ? `<div class="scroll"><table data-nosort><thead><tr><th>Player</th><th class="num">Points</th><th class="num">Finish</th><th class="num">Proj</th><th>His game</th>
        <th class="num">${hint("Snaps", HELP.snaps)}</th><th class="num">Last 3</th><th class="num">Value</th><th class="num">${hint("Bid", HELP.bid)}</th></tr></thead>
      <tbody>${rows.map(p => `<tr><td>${posBadge(p.pos)} ${pName(p)} <span class="muted small">${esc(p.team || "")}${p.opp ? ` vs ${esc(p.opp)}` : ""}</span></td>
        <td class="num"><b>${(+p.pts).toFixed(1)}</b></td><td class="num">${rank(p)}</td><td class="num muted">${p.proj != null ? (+p.proj).toFixed(1) : "–"}</td>
        <td class="small">${esc(p.line || "")}</td><td class="num">${p.snap_pct != null ? `${p.snap_pct}%` : "–"}</td>
        <td class="num small muted">${recent(p)}</td><td class="num">${fmt(p.value)}</td>${bidCell(p.bid)}</tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">No ${pos ? `${pos}s` : "free agents"} scored ${pos ? "much" : "5+ points"} in week ${H.week}.</p>`}
    ${H.claimed.length ? `<p class="small" style="margin-top:8px"><b>Claimed since:</b> ${H.claimed.map(c => `${posBadge(c.pos)} ${pName(c)} <span class="muted">(${(+c.pts).toFixed(1)}, ${esc(c.pos)}${c.rank})</span> by ${c.mine ? "<b>you</b>" : esc(c.manager)}${c.how === "claimed" && c.bid != null ? ` for $${c.bid}` : c.how === "added" ? " as a free agent" : ""}, ${when(c.on)}`).join(" · ")}</p>` : ""}
    ${H.hot_bid ? `<p class="muted small">Bids marked "big week" come from this season's ${H.hot_bid.n} claims on players right after a starter-level week: median $${H.hot_bid.mid}, middle half $${H.hot_bid.lo}–$${H.hot_bid.hi}. Points in your league's scoring.</p>` : `<p class="muted small">Points in your league's scoring.</p>`}
  </div>`;
}
function wireHot(H, season) {
  $$("[data-hot-pos]").forEach(b => b.onclick = () => {
    state.hotPos = b.dataset.hotPos;
    const host = $("#fa-hot");
    if (host) { host.outerHTML = hotCard(H, season); wireHot(H, season); }
  });
}
// Signal chips, led by a "Starts" chip for projected starters.
const wireSigs = a => (a.proj ? `<span class="badge tag sig" ${tipAttr(`Projected to start for ${a.nfl_team} in week ${a.proj.week}: ${a.proj.pts} pts (Sleeper's projection in your league's scoring).`)}>Starts wk ${a.proj.week}</span> ` : "") + sigChips(a);
async function viewPickups() {
  const [W, ov] = await Promise.all([pickupsData(), overview()]);
  const season = ov.league.season;
  setTimeout(() => { wirePickups(W, season); wireHot(W.hot, season); }, 0);
  const dropTxt = s => s.taxi_ok ? '<span class="pos-good">Taxi slot open</span>' : s.drop ? `${posBadge(s.drop.asset.pos)} ${esc(s.drop.asset.name)} <span class="muted small">${fmt(s.drop.score)}</span>` : '<span class="pos-good">Open roster spot</span>';
  return `${W.error ? `<div class="warnbox">Usage/contract data failed to load (${esc(W.error)}); suggestions use values only.</div>` : ""}
  <div class="card"><h1>Free agents</h1>
    <p class="muted">Every available QB/RB/WR/TE on an NFL roster, scored for your team. ${hint("Pickup score", HELP.pickupScore)} = what he's worth to you now
      plus a ${hint("breakout", HELP.breakout)} allowance for role growth (rising usage, efficiency, openings on his depth chart and contract situations).
      Based on ${usageNote(W)}, OverTheCap contracts, and your league's past claims for bids.</p>
    <div class="tiles">
      <div class="tile"><div class="k">Active roster</div><div class="v">${W.active}/${W.roster_limit}</div><div class="d muted">${W.open_spots ? `${W.open_spots} open spot(s)` : "Full: every add needs a drop"}</div></div>
      <div class="tile"><div class="k">Open taxi slots</div><div class="v">${W.open_taxi}</div><div class="d muted">for players in their first ${W.taxi_years} seasons</div></div>
      <div class="tile"><div class="k">${hint("FAAB left", HELP.faab)}</div><div class="v">$${W.faab_left}</div><div class="d muted">of $${W.budget}</div></div>
      <div class="tile"><div class="k">Past claims used for bids</div><div class="v">${W.n_claims}</div><div class="d muted">winning claims, last 2 seasons</div></div>
    </div></div>
  ${hotCard(W.hot, season)}
  <div class="card"><h2>Suggested adds for you</h2>
    <div class="scroll"><table id="wire-sugg">
      <thead><tr><th></th><th>Player</th><th class="num">Value</th><th class="num">${hint("Breakout", HELP.breakout)}</th><th class="num">${hint("Pickup score", HELP.pickupScore)}</th>
        <th>Why</th><th>${hint("Drop", HELP.drops)}</th><th class="num">${hint("Gain", HELP.gain)}</th><th class="num">${hint("Bid", HELP.bid)}</th></tr></thead>
      <tbody>${W.suggestions.map(s => { const a = s.asset;
        return `<tr><td>${posBadge(a.pos)}</td>${playerCell(a)}${wireValCell(a)}${boCell(a)}<td class="num"><b>${fmt(s.score)}</b></td>
          <td class="small">${s.why.length ? `<ul class="notes" style="margin:0">${s.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : '<span class="muted">Best value available</span>'}</td>
          <td class="small">${dropTxt(s)}</td><td class="num delta-pos">+${fmt(s.gain)}</td>
          ${bidCell(s.bid)}</tr>`; }).join("")
        || '<tr><td colspan="9" class="muted">Nobody available beats the weakest player on your roster right now.</td></tr>'}</tbody>
    </table></div>
    <p class="muted small">Only players who beat your weakest active player by 50+ points are shown. Bids assume he's on waivers; once he clears, he's free.</p>
  </div>
  ${W.rising.length ? `<div class="card"><h2>${hint("Rising on waivers", HELP.rising)}</h2>
    <div class="grid g2">${W.rising.map(r => risingLine(r)).join("")}</div></div>` : ""}
  <div class="grid g2">
    <div class="card"><h2>Available players: upside vs. value to you</h2>
      ${legendHTML([{ label: "Suggested adds", color: "var(--series-1)" }, { label: "Other available players", color: "var(--context-line)" }])}
      <div id="wire-map"></div>
      <p class="muted small">Top 120 available players by pickup score. The vertical line is a breakout score of 40; the horizontal line is your weakest active player. Hover or tab to a dot for details.</p>
    </div>
    <div class="card"><h2>${hint("Drop candidates", HELP.drops)}</h2><table>
      <thead><tr><th></th><th>Player</th><th class="num">Value</th><th class="num">${hint("Breakout", HELP.breakout)}</th><th class="num">${hint("Pickup score", HELP.pickupScore)}</th></tr></thead>
      <tbody>${W.drops.map(d => `<tr><td>${posBadge(d.asset.pos)}</td>${playerCell(d.asset)}<td class="num">${fmt(d.asset.value)}</td>${boCell(d.asset)}<td class="num"><b>${fmt(d.score)}</b></td></tr>`).join("")}</tbody>
    </table></div>
  </div>
  <div class="card"><div class="row spread"><h2>All available players</h2>
      <div class="row"><input id="w-q" placeholder="Search name / NFL team" value="${esc(state.wire.q)}">
        <select id="w-pos"><option value="">All positions</option>${["QB", "RB", "WR", "TE"].map(p => `<option ${state.wire.pos === p ? "selected" : ""}>${p}</option>`).join("")}</select></div></div>
    <div class="scroll"><table id="w-table"><thead><tr><th></th><th>Player</th><th class="num">Value</th><th class="num">Win-now</th>
      <th class="num">${hint("Breakout", HELP.breakout)}</th><th class="num">${hint("Opp.", HELP.oppScore)}</th><th class="num">${hint("Snaps", HELP.snaps)}</th>
      <th class="num">${hint("Share", HELP.share)}</th><th class="num">PPG</th><th class="num">${hint("Eff.", HELP.eff)}</th><th>${hint("Depth", HELP.depthChart)}</th>
      <th>${hint("Contract", HELP.contract)}</th><th>Signals</th><th class="num">${hint("Pickup score", HELP.pickupScore)}</th><th class="num">${hint("Bid", HELP.bid)}</th></tr></thead><tbody></tbody></table></div>
  </div>`;
}
function wirePickups(W, season) {
  if (!$("#w-table")) return;
  const draw = () => {
    state.wire.q = $("#w-q").value; state.wire.pos = $("#w-pos").value;
    const q = state.wire.q.toLowerCase(), pos = state.wire.pos;
    const rows = W.available.filter(r => (!pos || r.asset.pos === pos) && (!q || `${r.asset.name} ${r.asset.nfl_team}`.toLowerCase().includes(q))).slice(0, 200);
    $("#w-table tbody").innerHTML = rows.map(({ asset: a, score, bid }) => `<tr><td>${posBadge(a.pos)}</td>${playerCell(a)}
      ${wireValCell(a)}<td class="num">${fmt(a.redraft)}</td>${boCell(a)}<td class="num">${a.opp_score ?? "–"}</td>${roleCells(a)}
      ${depthCell(a)}${contractCell(a, season)}<td>${wireSigs(a)}</td><td class="num"><b>${fmt(score)}</b></td>${bidCell(bid)}</tr>`).join("")
      || '<tr><td colspan="15" class="muted">No matches.</td></tr>';
    makeSortable($("#w-table").parentElement);
  };
  ["#w-q", "#w-pos"].forEach(s => $(s).addEventListener("input", draw));
  draw();
  const sugg = new Set(W.suggestions.map(s => s.asset.id));
  const pts = W.available.slice(0, 120).map(r => ({
    id: r.asset.id, label: r.asset.name, x: r.asset.breakout, y: r.score, labeled: sugg.has(r.asset.id), highlight: false,
    color: sugg.has(r.asset.id) ? "var(--series-1)" : "var(--context-line)",
    tip: [["Pickup score", fmt(r.score)], ["Breakout", String(r.asset.breakout)], ["Value", fmt(r.asset.value)], ["Team", `${r.asset.pos} · ${r.asset.nfl_team}`]],
  }));
  if (!pts.length) return;
  const drawMap = () => scatter($("#wire-map"), {
    points: pts, xDomain: [0, 100], xLabel: "Breakout score →", yLabel: "Pickup score →", xFormat: v => String(Math.round(v)),
    refX: 40, refY: W.drops.length ? W.drops[0].score : null, hitRadius: 9, title: "Available players", height: 360,
  });
  drawMap();
  onResize(drawMap);
}

state.bo = { avail: "all", pos: "" };
function setBo(k, v) { state.bo[k] = v; route(); }
window.setBo = setBo;
const boSeg = (label, key, options) => `<div><span class="flabel">${label}</span><span class="seg">${options.map(([v, l]) =>
  `<button class="${state.bo[key] === v ? "on" : ""}" onclick='setBo("${key}", ${JSON.stringify(v)})'>${esc(l)}</button>`).join("")}</span></div>`;
const AVAIL = { mine: ["You", 1], other: ["Other teams", 2], fa: ["Free agents", 3] };
const availOf = (r, me) => r.owner_rid == null ? "fa" : r.owner_rid === me ? "mine" : "other";
function ownerCell(r, me) {
  if (r.owner_rid == null) return `<td data-sort="free agent"><a href="#/pickups">Free agent</a></td>`;
  if (r.owner_rid === me) return `<td data-sort="you"><b>You</b></td>`;
  return `<td><a href="#/team/${r.owner_rid}">${esc(r.owner)}</a>${r.owner_window ? `<div class="small">${windowBadge(r.owner_window)}</div>` : ""}</td>`;
}
const tradeBtn = (r, me) => r.owner_rid != null && r.owner_rid !== me
  ? `<button onclick='openInEvaluator(${JSON.stringify({ b: r.owner_rid, aGives: [], bGives: [{ kind: "player", id: r.id }] })})'>Trade for</button>` : "";

async function viewBreakouts() {
  const [B, ov] = await Promise.all([breakoutsData(), overview()]);
  const season = ov.league.season, me = B.me, bo = state.bo;
  const rows = B.players.filter(r => (bo.avail === "all" || availOf(r, me) === bo.avail) && (!bo.pos || r.pos === bo.pos));
  const faMovers = rows.filter(r => (r.opp?.signals?.fa_move || 0) > 0).slice(0, 25);
  setTimeout(() => { drawBreakouts(B, rows); loadBacktest(); }, 0);
  const nextTxt = n => `<b>${pName(n)}</b> <span class="small muted">${esc(n.depth || "")}${n.age ? ` · ${n.age}y` : ""} · ${fmt(n.value)} · breakout ${n.breakout} · ${n.owner_rid == null ? "free agent" : n.owner_rid === me ? "<b>yours</b>" : esc(n.owner)}</span>`;
  return `${B.error ? `<div class="warnbox">Usage/contract data failed to load (${esc(B.error)}).</div>` : ""}
  <div class="card"><h1>Breakout watch</h1>
    <p class="muted">Players whose role is likely to grow before the market prices it in: ${Object.keys(SIGNAL_LABEL).filter(k => k !== "injured").map(k => `<span class="badge tag" ${tipAttr(SIGNAL_HELP[k])}>${SIGNAL_LABEL[k]}</span>`).join(" ")}.
      Free agents are pickup targets; players on other teams are buy-low ${hint("trade targets", "In trade suggestions, rebuilding teams value breakout upside up to 15% more, and suggestions flag players to buy before a breakout.")}. Based on ${usageNote(B)} and OverTheCap contracts.</p>
    <div id="bo-bt-tiles"><p class="muted small">Running the backtest… The first time, this downloads several seasons of history and can take a minute.</p></div></div>
  <div class="filters">${boSeg("Show", "avail", [["all", "Everyone"], ["fa", "Free agents"], ["other", "Trade targets"], ["mine", "My roster"]])}
    ${boSeg("Position", "pos", [["", "All"], ["QB", "QB"], ["RB", "RB"], ["WR", "WR"], ["TE", "TE"]])}</div>
  <div class="card"><h2>Breakout score vs. dynasty value</h2>
    ${legendHTML(Object.values(AVAIL).map(([l, s]) => ({ label: l, color: `var(--series-${s})` })))}
    <div id="bo-map"></div>
    <p class="muted small">The ${Math.min(150, rows.length)} highest breakout scores in this view; the top 12 are labeled. Lower right = upside the market hasn't priced in yet. Hover or tab to a dot for details.</p>
  </div>
  <div class="card"><h2>Breakout board</h2><div class="scroll"><table id="bo-table">
    <thead><tr><th></th><th>Player</th><th>Owner</th><th class="num">Value</th><th class="num">30d</th><th class="num">${hint("Breakout", HELP.breakout)}</th>
      <th class="num">${hint("Opp.", HELP.oppScore)}</th><th class="num">${hint("Snaps", HELP.snaps)}</th><th class="num">${hint("Share", HELP.share)}</th><th class="num">PPG</th>
      <th class="num">${hint("Eff.", HELP.eff)}</th><th>${hint("Depth", HELP.depthChart)}</th><th>${hint("Contract", HELP.contract)}</th><th>Signals</th><th></th></tr></thead>
    <tbody>${rows.slice(0, 150).map(r => `<tr class="${r.owner_rid === me ? "me" : ""}"><td>${posBadge(r.pos)}</td>${playerCell(r)}${ownerCell(r, me)}
      <td class="num">${fmt(r.value)}</td><td class="num ${signCls(r.trend)}">${r.trend ? (r.trend > 0 ? "+" : "") + fmt(r.trend) : ""}</td>${boCell(r)}<td class="num">${r.opp_score ?? "–"}</td>
      ${roleCells(r)}${depthCell(r)}${contractCell(r, season)}<td>${sigChips(r)}</td><td>${tradeBtn(r, me)}</td></tr>`).join("") || '<tr><td colspan="15" class="muted">No players.</td></tr>'}</tbody>
  </table></div></div>
  <div class="card"><h2>Contract-year backups <span class="muted small">(the Isaiah Likely watchlist)</span></h2>
    <p class="muted small">${SIGNAL_HELP.fa_move}</p>
    <div class="scroll"><table><thead><tr><th></th><th>Player</th><th>Owner</th><th class="num">Value</th><th class="num">${hint("Breakout", HELP.breakout)}</th><th>${hint("Depth", HELP.depthChart)}</th>
      <th class="num">${hint("Eff.", HELP.eff)}</th><th>${hint("Contract", HELP.contract)}</th><th></th></tr></thead>
      <tbody>${faMovers.map(r => `<tr class="${r.owner_rid === me ? "me" : ""}"><td>${posBadge(r.pos)}</td>${playerCell(r)}${ownerCell(r, me)}<td class="num">${fmt(r.value)}</td>${boCell(r)}
        ${depthCell(r)}<td class="num">${r.opp?.role?.eff == null ? "–" : r.opp.role.eff.toFixed(2) + "×"}</td>${contractCell(r, season)}<td>${tradeBtn(r, me)}</td></tr>`).join("") || '<tr><td colspan="9" class="muted">None in this view.</td></tr>'}</tbody>
    </table></div></div>
  <div class="card"><h2>${hint("Depth-chart shake-ups", HELP.shakeup)}</h2>
    <p class="muted small">If the starter leaves, these are the players who move up. Sorted by the best breakout score behind each starter.</p>
    <div class="scroll"><table><thead><tr><th>NFL team</th><th>Starter</th><th>Why he may not be there</th><th class="num">Leave risk</th><th>Next in line</th></tr></thead>
      <tbody>${B.shakeups.filter(s => !bo.pos || s.pos === bo.pos).slice(0, 40).map(s => `<tr>
        <td><b>${esc(s.team)}</b> ${posBadge(s.pos)}</td>
        <td><b>${pName(s.starter)}</b><div class="muted small">${s.starter.age ?? "?"}y · ${fmt(s.starter.value)}${s.starter.owner ? ` · ${esc(s.starter.owner)}` : ""}</div></td>
        <td class="small">${s.out_now ? `<span class="delta-neg">${esc(s.starter.injury)} now.</span> ` : ""}${esc(s.starter.leave_why || "")}</td>
        <td class="num" data-sort="${s.starter.leave_p ?? 0}">${s.starter.leave_p != null ? Math.round(s.starter.leave_p * 100) + "%" : "–"}</td>
        <td class="small">${s.next.map(nextTxt).join("<br>")}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">None.</td></tr>'}</tbody>
    </table></div>
    <p class="muted small">Leave risk is a rough rule of thumb, not a forecast: about 55% for an expiring deal, 70% if he's also past the age cliff, 25% for a productive starter (usually extended or tagged), and 30–45% for an aging player the team can cut cheaply.</p>
  </div>
  <div id="bo-bt-card"></div>`;
}
async function loadBacktest() {
  const tiles = $("#bo-bt-tiles");
  if (!tiles) return;
  let R;
  try { R = state.backtestData || (state.backtestData = await api("/api/backtest")); }
  catch (e) { tiles.innerHTML = `<p class="small delta-neg">Backtest unavailable: ${esc(e.message)}</p>`; return; }
  if (!$("#bo-bt-tiles")) return;
  if (!R.pooled) { tiles.innerHTML = ""; return; }
  const P = R.pooled, L = R.latest, S = R.spotlight;
  const yrs = P.seasons.length > 1 ? `${P.seasons[0]}–${P.seasons[P.seasons.length - 1]}` : String(P.seasons[0]);
  tiles.innerHTML = `<div class="tiles">
    <div class="tile"><div class="k">${hint(`Backtest: top ${P.top} hit rate`, HELP.backtest)}</div><div class="v">${Math.round(P.top_hit_rate * 100)}%</div>
      <div class="d muted">gained ${fmt(P.hit)}+ value within a year · vs ${(P.base_hit_rate * 100).toFixed(1)}% of all players · ${yrs} seasons</div></div>
    <div class="tile"><div class="k">${hint("Backtest: value vs. similar players", HELP.backtest)}</div><div class="v">${P.top_excess > 0 ? "+" : ""}${fmt(P.top_excess)}</div>
      <div class="d muted">average for the top ${P.top} each season, over the next year</div></div>
    ${S ? `<div class="tile"><div class="k">Isaiah Likely, end of ${S.as_of}</div><div class="v">#${S.rank}</div>
      <div class="d muted">of ${S.n} · score ${S.breakout}${S.notes.length ? ` · ${S.notes.map(n => SIGNAL_LABEL[n.key]).join(", ").toLowerCase()}` : ""} · ${fmt(S.then)} → ${fmt(S.now)}</div></div>` : ""}
  </div>`;
  const btRow = r => `<tr><td class="num">${r.rank}</td><td>${posBadge(r.pos)}</td><td><b>${pName(r)}</b><div class="muted small">${esc(r.team)}${r.now_team && r.now_team !== r.team ? ` → ${esc(r.now_team)}` : ""}</div></td>
    <td class="num">${r.breakout}</td><td class="num">${fmt(r.then)}</td><td class="num">${fmt(r.now)}</td><td class="num ${signCls(r.change)}">${r.change > 0 ? "+" : ""}${fmt(r.change)}</td>
    <td>${(r.notes || []).map(n => `<span class="badge tag" ${tipAttr(n.text + ".")}>${SIGNAL_LABEL[n.key]}</span>`).join(" ")}</td></tr>`;
  const btHead = `<thead><tr><th class="num">Rank</th><th></th><th>Player</th><th class="num">Score then</th><th class="num">Value then</th><th class="num">Later</th><th class="num">Change</th><th>Signals then</th></tr></thead>`;
  $("#bo-bt-card").innerHTML = `<div class="card"><h2>${hint("Model check: how past flags did", HELP.backtest)}</h2>
    <p class="muted small">The model as it would have looked at the end of each season, compared with values about a year later (the latest season: up to now).
      Injuries aren't known historically, so the "opening now" signal is off in backtests.</p>
    <div class="scroll"><table><thead><tr><th>Season</th><th>Judged</th><th class="num">Players</th><th class="num">Top ${P.top} hits</th><th class="num">Hit rate</th><th class="num">Base rate</th><th class="num">Vs. similar players</th></tr></thead>
      <tbody>${R.by_season.map(x => `<tr><td>${x.as_of}</td><td class="small">${esc(x.then_date)} → ${esc(x.now_date)}</td><td class="num">${x.n}</td><td class="num">${x.top_hits}</td>
        <td class="num"><b>${Math.round(x.top_hit_rate * 100)}%</b></td><td class="num">${(x.base_hit_rate * 100).toFixed(1)}%</td><td class="num">${signed(x.top_excess)}</td></tr>`).join("")}</tbody></table></div>
    <div class="grid g2" style="margin-top:10px">
      <div><h3>Top ${L.top} breakout scores, end of ${L.as_of}</h3><div class="scroll"><table>${btHead}<tbody>${L.picks.map(btRow).join("")}</tbody></table></div></div>
      <div><h3>Biggest risers since ${L.as_of}, and where the model ranked them</h3><div class="scroll"><table>${btHead}<tbody>${L.risers.map(btRow).join("")}</tbody></table></div></div>
    </div></div>`;
  makeSortable($("#bo-bt-card"));
}
function drawBreakouts(B, rows) {
  const host = $("#bo-map");
  if (!host || !rows.length) return;
  const top = rows.slice(0, 150), labeled = new Set(top.slice(0, 12).map(r => r.id));
  const pts = top.map(r => { const [lab, s] = AVAIL[availOf(r, B.me)];
    return { id: r.id, label: r.name, x: r.breakout, y: r.value, labeled: labeled.has(r.id), highlight: false, color: `var(--series-${s})`,
      tip: [["Breakout", String(r.breakout)], ["Value", fmt(r.value)], ["Owner", r.owner_rid == null ? "Free agent" : r.owner_rid === B.me ? "You" : r.owner], ["Role", `${r.pos} · ${r.nfl_team} ${(r.opp?.depth?.label) || ""}`]] }; });
  const draw = () => scatter(host, {
    points: pts, xDomain: [0, 100], xLabel: "Breakout score →", yLabel: "Dynasty value →", xFormat: v => String(Math.round(v)), refX: 40, hitRadius: 9,
    quadrants: { br: "Cheap upside: add or buy", tr: "Valued and still rising", tl: "Priced in" }, title: "Breakout score vs. dynasty value", height: 400,
  });
  draw();
  onResize(draw);
}

// ---------------------------------------------------------------- record book
async function recordsData() {
  if (!state.recordsData) state.recordsData = await api("/api/records");
  return state.recordsData;
}
const pts2 = n => Number(n).toFixed(2);
const wk = x => `${x.season} wk ${x.week}${x.playoffs ? " (playoffs)" : ""}`;
// One record: the holder big, runners-up below. row(x) -> [holderHtml, valueHtml, detailHtml].
// expand(x), if given, returns details HTML shown when an entry is expanded.
function recordCard(title, help, rows, row, me, expand, expandLabel = "Show trade") {
  if (!rows || !rows.length) return "";
  const [top, ...rest] = rows;
  const [h, v, d] = row(top);
  const mine = x => x.manager === me || x.winner === me || x.loser === me || x.champion === me;
  const more = x => expand ? `<details class="rec-more"><summary>${expandLabel}</summary>${expand(x)}</details>` : "";
  return `<div class="card record">
    <div class="k">${help ? hint(esc(title), help) : esc(title)}</div>
    <div class="row spread"><div class="holder ${mine(top) ? "mine" : ""}">${h}</div><div class="v">${v}</div></div>
    <div class="muted small">${d}</div>${more(top)}
    ${rest.length ? `<ol class="runners" start="2">${rest.map(x => { const [rh, rv, rd] = row(x);
      return `<li class="${mine(x) ? "mine" : ""}"><span>${rh} <span class="muted">${rd}</span></span><span class="num">${rv}</span>${more(x)}</li>`; }).join("")}</ol>` : ""}
  </div>`;
}
// One side of a trade: what that manager received, valued then and now. Picks show who they became.
function tradeAssetsHTML(x) {
  const asset = a => {
    const p = a.pick;
    const label = p ? `${esc(p.label)}${p.orig ? ` <span class="muted">(${esc(p.orig)}'s)</span>` : ""}${p.became ? `<div class="became">→ ${posBadge(p.became_pos)} ${pName({ id: p.became_id, pos: p.became_pos }, p.became)}</div>` : '<div class="became muted">not used yet</div>'}` : pName(a);
    return `<tr><td>${posBadge(p ? "PICK" : a.pos)}</td><td>${label}</td><td class="num muted">${fmt(a.then)} →</td>${x.peak_gap && a.at_peak != null ? `<td class="num" ${tipAttr(`On ${x.peak_gap.date}, when the trade was most lopsided`)}>${fmt(a.at_peak)} →</td>` : ""}<td class="num"><b>${fmt(a.now)}</b></td></tr>`;
  };
  return `<div class="rec-trade">${x.sides.map(s => `<div><div class="side-h">${esc(s.manager)} got</div>
    <table data-nosort class="small"><tbody>${s.received.map(asset).join("") || '<tr><td class="muted">Nothing</td></tr>'}</tbody></table>
    ${s.faab ? `<div class="small muted">+ $${s.faab} FAAB</div>` : ""}<div class="small muted">${fmt(s.points)} start points from these players</div></div>`).join("")}
    <div class="small muted rec-gaps">${x.total_gap ? `Total return: ${x.total_gap.leader ? `${esc(x.total_gap.leader)} +${fmt(x.total_gap.gap)}` : "even"} · ` : ""}At the time: ${x.then_gap.leader ? `${esc(x.then_gap.leader)} +${fmt(x.then_gap.gap)}` : "even"}${x.peak_gap ? ` · Peak (${esc(x.peak_gap.date)}): ${x.peak_gap.leader ? `${esc(x.peak_gap.leader)} +${fmt(x.peak_gap.gap)}` : "even"}` : ""} · Today: ${x.now_gap.leader ? `${esc(x.now_gap.leader)} +${fmt(x.now_gap.gap)}` : "even"} · <a href="#/history">Trade history</a> · <a href="#/tree/${esc(x.id)}">Trade tree</a></div></div>`;
}
Object.assign(HELP, {
  titles: "Championships: winners of the final in Sleeper's playoff bracket.",
  finals: "Appearances in the championship game.",
  allTimeRecord: "Regular-season games only, across every season in the league's history (including linked leagues before a restart).",
  franchisePlayer: "Most fantasy points one player scored in one manager's starting lineup, summed across every season.",
  classChange: "Return vs. the league: the class's total return (points for the team plus value kept or cashed out) against what the league's picks in the same draft and rounds returned, as a % of the class's draft capital. Startup and rookie drafts are ranked separately.",
  swing: "How far the trade moved: the gap for the side ahead at the time plus the total-return gap for the side that ended up winning.",
});

async function viewRecords() {
  const [R, ov] = await Promise.all([recordsData(), overview()]);
  const me = (ov.teams.find(t => t.is_me) || {}).manager;
  const G = R.games, S = R.season_records, P = R.players, T = R.trades, D = R.drafts, W = R.pickups;
  const early = c => c.early ? ` <span class="badge res-even" ${tipAttr(`Value history starts ${R.value_history_start}, so this class is measured from then, not from draft day.`)}>since ${esc(R.value_history_start)}</span>` : "";
  const tradeRow = x => [`<b>${esc(x.winner)}</b> over ${esc(x.loser || "")}`, `+${fmt(x.gap)}`,
    `${esc(x.date)} · ${x.pct.toFixed(0)}% of the deal`];
  const classPicks = x => !x.picks ? `<p class="small muted">The server is running an older version that doesn't send the picks. Restart it (stop it and run <code>.\\run.ps1</code> again), then reload this page.</p>`
    : `${draftPicksTable(x.picks, ov.teams.length, { compact: true })}
    <p class="small muted">${x.points != null ? `${fmt(x.points)} points for them · total return ${fmt(x.total_return)} (${pctTxt(x.tr_change_pct)} vs. draft day) · ` : ""}<a href="#/drafts">Past drafts</a></p>`;
  const classRow = x => { const v = x.vs_league_pct ?? x.change_pct;
    return [`<b>${esc(x.manager)}</b>${early(x)}`, `${v > 0 ? "+" : ""}${v.toFixed(1)}%`,
      `${esc(x.draft)} · ${x.n} picks · ${x.vs_league_pct != null ? "vs. the league" : `${fmt(x.draft_value)} → ${fmt(x.now_value)}`}${x.best ? ` · best: ${pName(x.best)}` : ""}`]; };
  const drafterRow = x => [`${gradeBadge(x.grade)} <b>${esc(x.manager)}</b>${x.current ? "" : ' <span class="badge res-even">former</span>'}`, `${x.vs_league_pct > 0 ? "+" : ""}${x.vs_league_pct.toFixed(1)}%`,
    `#${x.rank} · ${x.n} rookie picks in ${x.drafts} draft${x.drafts === 1 ? "" : "s"} · hit ${x.hit_rate}% · bust ${x.bust_rate}%`];
  const drafterMore = x => `${x.notes.length ? `<ul class="notes">${x.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    <div class="small"><b>Best:</b> ${x.best.map(p => `${pName(p)} <span class="delta-pos">+${fmt(p.vs_league)}</span>`).join(", ")}</div>
    <div class="small"><b>Worst:</b> ${x.worst.map(p => `${pName(p)} <span class="delta-neg">${fmt(p.vs_league)}</span>`).join(", ")}</div>
    <p class="small muted"><a href="#/drafts">Drafter rankings →</a></p>`;
  const pickRow = x => [`${posBadge(x.pos)} <b>${pName(x)}</b>`, signed(x.change), `${esc(x.manager)} · ${esc(x.draft)} ${esc(x.pick)} · ${fmt(x.draft_value)} → ${fmt(x.now_value)}`];
  const wvRow = (x, v) => [`${posBadge(x.pos)} <b>${pName(x)}</b>`, v, `${esc(x.manager)} · ${esc(x.date)} · ${x.type === "claim" ? `claim $${x.bid}` : "free agent"} · ${esc(x.outcome)}`];
  const section = (title, cards) => { const body = cards.join(""); return body ? `<div class="card rec-sec"><h2>${title}</h2><div class="grid g3">${body}</div></div>` : ""; };
  // Biggest fleece, by the metric picked in its dropdown (peak gap by default).
  const FLEECE = {
    total: { label: "Total return", help: HELP.totalReturn, rows: T.total,
      row: x => [`<b>${esc(x.winner)}</b> over ${esc(x.loser || "")}`, `+${fmt(x.gap)}`, `${esc(x.date)} · ${x.pct.toFixed(0)}% of the deal on total return`] },
    peak: { label: "Biggest peak gap", help: HELP.peakFleece, rows: T.peak,
      row: x => [`<b>${esc(x.winner)}</b> over ${esc(x.loser || "")}`, `+${fmt(x.gap)}`, `${esc(x.date)} · peaked ${esc(x.peak_gap.date)} at ${x.pct.toFixed(0)}% of the deal`] },
    then: { label: "Gap at time of trade", help: HELP.atTime, rows: T.then, row: tradeRow },
    now: { label: "Gap today", help: HELP.today, rows: T.now,
      row: x => [`<b>${esc(x.winner)}</b> over ${esc(x.loser || "")}`, `+${fmt(x.gap)}`, `${esc(x.date)} · ${x.pct.toFixed(0)}% of the deal today`] },
  };
  const fleeceCard = m => {
    const f = FLEECE[m];
    const html = recordCard("Biggest fleece", f.help, f.rows, f.row, me, tradeAssetsHTML)
      || `<div class="card record"><div class="k">Biggest fleece</div><p class="muted small">No lopsided trades by this measure.</p></div>`;
    const pick = `<select id="rec-fleece-metric" class="rec-metric" aria-label="Rank fleeces by">${Object.entries(FLEECE).map(([k, o]) =>
      `<option value="${k}" ${k === m ? "selected" : ""}>${o.label}</option>`).join("")}</select>`;
    const i = html.indexOf('<div class="k">'), j = html.indexOf("</div>", i);
    return html.slice(0, j) + pick + html.slice(j);
  };
  const drawFleece = m => {
    const host = $("#rec-fleece");
    if (!host) return;
    host.innerHTML = fleeceCard(m);
    $("#rec-fleece-metric").onchange = e => { state.fleeceMetric = e.target.value; drawFleece(e.target.value); };
  };
  setTimeout(() => drawFleece(state.fleeceMetric || "total"), 0);
  return `<div class="card"><h1>Record book</h1>
    <p class="muted">All-time records across ${R.seasons.length} season${R.seasons.length === 1 ? "" : "s"} (${[...R.seasons].sort().join(", ")}) and ${fmt(R.n_games)} games.
      Each team is credited to whoever managed it that season. Your entries are highlighted.
      Trade, draft and pickup records use the weekly value history, which starts ${esc(R.value_history_start || "–")}.</p>
    ${R.champions.length ? `<div class="tiles">${R.champions.map(c => `<div class="tile ${c.champion === me ? "mine" : ""}"><div class="k">${c.season} champion</div>
      <div class="v">🏆 ${esc(c.champion)}</div><div class="d muted">runner-up ${esc(c.runner_up)}</div></div>`).join("")}</div>` : '<p class="muted">No completed seasons yet.</p>'}
  </div>
  <div class="card"><h2>All-time standings</h2><div class="scroll"><table>
    <thead><tr><th>Manager</th><th class="num">Seasons</th><th class="num">${hint("Titles", HELP.titles)}</th><th class="num">${hint("Finals", HELP.finals)}</th>
      <th>${hint("Record", HELP.allTimeRecord)}</th><th class="num">Win %</th><th class="num">Points</th><th class="num">PPG</th><th class="num">Best game</th></tr></thead>
    <tbody>${R.standings.map(s => `<tr class="${s.manager === me ? "me" : ""}"><td><b>${esc(s.manager)}</b></td><td class="num">${s.seasons}</td>
      <td class="num">${s.titles ? "🏆".repeat(s.titles) : "0"}</td><td class="num">${s.finals}</td>
      <td data-sort="${s.w - s.l}">${s.w}–${s.l}${s.t ? "–" + s.t : ""}</td><td class="num">${(s.win_pct * 100).toFixed(1)}%</td>
      <td class="num">${fmt(s.pf)}</td><td class="num">${s.ppg.toFixed(1)}</td><td class="num">${pts2(s.high)}</td></tr>`).join("")}</tbody>
  </table></div><p class="muted small">Sorted by titles, then win %. Click a column to sort.</p></div>
  ${section("Games", [
    recordCard("Highest score", "", G.high, x => [`<b>${esc(x.manager)}</b>`, pts2(x.points), `${wk(x)} · vs ${esc(x.opp)} (${pts2(x.opp_points)})`], me),
    recordCard("Lowest score", "Regular season only.", G.low, x => [`<b>${esc(x.manager)}</b>`, pts2(x.points), `${wk(x)} · vs ${esc(x.opp)} (${pts2(x.opp_points)})`], me),
    recordCard("Biggest blowout", "", G.blowouts, x => [`<b>${esc(x.manager)}</b> over ${esc(x.opp)}`, `+${pts2(x.margin)}`, `${wk(x)} · ${pts2(x.points)}–${pts2(x.opp_points)}`], me),
    recordCard("Closest game", "", G.close, x => [`<b>${esc(x.manager)}</b> over ${esc(x.opp)}`, `+${pts2(x.margin)}`, `${wk(x)} · ${pts2(x.points)}–${pts2(x.opp_points)}`], me),
  ])}
  ${section("Seasons", [
    recordCard("Most points in a season", "Regular season.", S.points, x => [`<b>${esc(x.manager)}</b>`, fmt(x.pf), `${x.season} · ${x.w}–${x.l} · ${x.ppg.toFixed(1)} per game`], me),
    recordCard("Best regular-season record", "", S.record, x => [`<b>${esc(x.manager)}</b>`, `${x.w}–${x.l}${x.t ? "–" + x.t : ""}`, `${x.season} · ${fmt(x.pf)} points`], me),
  ])}
  ${section("Players", [
    recordCard("Best single game", "Fantasy points by one player in a starting lineup.", P.games, x => [`${posBadge(x.pos)} <b>${pName(x)}</b>`, pts2(x.points), `${esc(x.manager)} · ${x.season} wk ${x.week}`], me),
    recordCard("Franchise player", HELP.franchisePlayer, P.franchise, x => [`${posBadge(x.pos)} <b>${pName(x)}</b>`, fmt(x.points), `for ${esc(x.manager)} · ${x.starts} starts`], me),
  ])}
  ${section("Trades", [
    `<div id="rec-fleece" style="display:contents">${fleeceCard(state.fleeceMetric || "total")}</div>`,
    recordCard("Biggest reversal", HELP.swing, T.flips, x => [`<b>${esc(x.winner)}</b> over ${esc(x.loser || "")}`, fmt(x.swing),
      `${esc(x.date)} · ${esc(x.then_leader)} was ahead at the time; ${esc(x.winner)} won on total return by ${fmt(x.gap)}`], me, tradeAssetsHTML),
  ])}
  ${section("Drafts", [
    recordCard("Best rookie drafter", HELP.draftGrade, D.best_drafters, drafterRow, me, drafterMore, "Show profile"),
    recordCard("Worst rookie drafter", HELP.draftGrade, D.worst_drafters, drafterRow, me, drafterMore, "Show profile"),
    recordCard("Best rookie draft class", HELP.classChange, D.best_rookie, classRow, me, classPicks, "Show draft"),
    recordCard("Worst rookie draft class", HELP.classChange, D.worst_rookie, classRow, me, classPicks, "Show draft"),
    recordCard("Best startup draft", HELP.classChange, D.best_startup, classRow, me, classPicks, "Show draft"),
    recordCard("Worst startup draft", HELP.classChange, D.worst_startup, classRow, me, classPicks, "Show draft"),
    recordCard("Biggest draft steal", "Largest value gain since the pick was made.", D.steals, pickRow, me),
    recordCard("Biggest draft bust", "Largest value loss since the pick was made.", D.busts, pickRow, me),
  ])}
  ${section("Pickups", [
    recordCard("Best pickup (value)", HELP.captured, W.value, x => wvRow(x, fmt(x.captured)), me),
    recordCard("Best pickup (points)", HELP.startPts, W.points, x => wvRow(x, `${x.start_points.toFixed(1)} pts`), me),
    recordCard("Best free pickup", "Most start points from a player added for $0 or as a free agent.", W.free, x => wvRow(x, `${x.start_points.toFixed(1)} pts`), me),
    recordCard("Biggest FAAB bid", "", W.bids, x => wvRow(x, `$${x.bid}`), me),
  ])}`;
}

// ---------------------------------------------------------------- season: playoff odds
Object.assign(HELP, {
  playoffOdds: "Share of simulated seasons in which the team makes the playoffs. Each sim plays out the remaining schedule using every team's best projected lineup each week (Sleeper projections), with the league's own week-to-week spread.",
  byeOdds: "Share of sims finishing as a top-2 seed (first-round bye).",
  titleOdds: "Share of sims ending in a championship, playing the playoffs with each team's projected strength in the playoff weeks.",
  projWins: "Average final regular-season wins across the sims.",
  weeklyProj: "Average projected points of the team's best lineup over the remaining regular-season weeks.",
  sosLeft: "Average projected score of remaining opponents minus the league average. Positive = a harder schedule ahead.",
  sosPast: "Average points scored against the team so far minus the league average. Positive = they've faced tougher opponents (or unlucky weeks).",
  projSlot: "Average rookie-draft slot across the sims, using the draft-order rule this league used last year.",
});
async function seasonData() {
  if (!state.seasonData) state.seasonData = await api("/api/season");
  return state.seasonData;
}
// Normal CDF, for single-game win chances.
const ncdf = z => 0.5 * (1 + Math.sign(z) * Math.sqrt(1 - Math.exp(-2 * z * z / Math.PI)));
const pctCellNum = v => `<td class="num" data-sort="${v}">${v >= 99.95 ? "100" : v < 0.05 ? "0" : v.toFixed(1)}%</td>`;
// Schedule strength is neither good nor bad news by sign, so it isn't colored.
const sosTxt = v => v == null ? "–" : Math.abs(v) < 0.05 ? "0.0" : `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`;
const ruleTxt = r => r === "record" ? "worst record first" : "lowest max points (potential points) first";

async function viewSeason() {
  const S = await seasonData();
  const me = S.teams.find(t => t.roster_id === S.me);
  setTimeout(() => drawSeason(S), 0);
  const rec = t => `${t.wins}-${t.losses}${t.ties ? "-" + t.ties : ""}`;
  return `<div class="card"><h1>Playoff odds</h1>
    <p class="muted">${fmt(S.sims)} simulations of the remaining ${S.weeks_left.length} regular-season week${S.weeks_left.length === 1 ? "" : "s"}${S.weeks_left.length ? ` (weeks ${S.weeks_left[0]}–${S.weeks_left[S.weeks_left.length - 1]})` : ""} and the playoffs.
      Each team scores around its best projected lineup that week (Sleeper projections), give or take this league's typical swing of ${S.sd} points. Top ${S.playoff_teams} make the playoffs.</p>
    ${me ? `<div class="tiles">
      <div class="tile"><div class="k">Your record</div><div class="v">${rec(me)}</div><div class="d muted">projected ${me.proj_wins} wins</div></div>
      <div class="tile"><div class="k">${hint("Playoff odds", HELP.playoffOdds)}</div><div class="v">${me.playoff_pct.toFixed(1)}%</div><div class="d muted">bye ${me.bye_pct.toFixed(1)}% · title ${me.title_pct.toFixed(1)}%</div></div>
      <div class="tile"><div class="k">${hint("Schedule ahead", HELP.sosLeft)}</div><div class="v">${me.sos_left == null ? "–" : (me.sos_left > 0 ? "+" : "") + me.sos_left.toFixed(1)}</div><div class="d muted">${me.sos_left == null ? "" : me.sos_left > 2 ? "harder than average" : me.sos_left < -2 ? "easier than average" : "about average"}</div></div>
      <div class="tile"><div class="k">${hint("Projected draft slot", HELP.projSlot)}</div><div class="v">${me.avg_slot.toFixed(1)}</div><div class="d muted">${S.draft_season} rookie draft · <a href="#/draftprep">upcoming draft</a></div></div>
    </div>` : ""}</div>
  <div class="grid g2">
    <div class="card"><h2>Playoff chances</h2>
      ${legendHTML([{ label: "Bye (top 2)", color: "var(--series-1)", rect: true }, { label: "Playoffs, no bye", color: "var(--series-2)", rect: true }])}
      <div id="ss-bars"></div>
    </div>
    ${me ? `<div class="card"><h2>Your remaining schedule</h2><table>
      <thead><tr><th>Week</th><th>Opponent</th><th class="num">You</th><th class="num">Them</th><th class="num">Win chance</th></tr></thead>
      <tbody>${me.remaining.map(g => { const p = ncdf((g.proj - (g.opp_proj ?? 0)) / (S.sd * Math.SQRT2)) * 100;
        return `<tr><td>${g.week}</td><td>${esc(g.opp_manager || "–")}</td><td class="num">${g.proj.toFixed(1)}</td><td class="num">${g.opp_proj == null ? "–" : g.opp_proj.toFixed(1)}</td>
          <td class="num ${p >= 55 ? "delta-pos" : p <= 45 ? "delta-neg" : ""}" data-sort="${p.toFixed(1)}">${p.toFixed(0)}%</td></tr>`; }).join("") || '<tr><td colspan="5" class="muted">Regular season is over.</td></tr>'}</tbody>
    </table><p class="muted small">Projected points are each lineup's best possible starters this week. Win chance assumes the league's typical ${S.sd}-point swing.</p></div>` : ""}
  </div>
  <div class="card"><h2>All teams</h2><div class="scroll"><table>
    <thead><tr><th>Team</th><th>Record</th><th class="num">Points</th><th class="num">${hint("Proj. wins", HELP.projWins)}</th><th class="num">${hint("Playoffs", HELP.playoffOdds)}</th>
      <th class="num">${hint("Bye", HELP.byeOdds)}</th><th class="num">${hint("Title", HELP.titleOdds)}</th><th class="num">Last place</th><th class="num">${hint("Weekly proj.", HELP.weeklyProj)}</th>
      <th class="num">${hint("Schedule ahead", HELP.sosLeft)}</th><th class="num">${hint("Schedule so far", HELP.sosPast)}</th><th class="num">${hint("Draft slot", HELP.projSlot)}</th></tr></thead>
    <tbody>${S.teams.map(t => `<tr class="${t.roster_id === S.me ? "me" : ""}"><td><b>${esc(t.manager)}</b></td><td data-sort="${t.wins + 0.5 * t.ties}">${rec(t)}</td>
      <td class="num">${fmt(t.fpts)}</td><td class="num">${t.proj_wins.toFixed(1)}</td>${pctCellNum(t.playoff_pct)}${pctCellNum(t.bye_pct)}${pctCellNum(t.title_pct)}${pctCellNum(t.last_pct)}
      <td class="num">${t.weekly_proj == null ? "–" : t.weekly_proj.toFixed(1)}</td>
      <td class="num" data-sort="${t.sos_left ?? ""}">${sosTxt(t.sos_left)}</td><td class="num" data-sort="${t.sos_past ?? ""}">${sosTxt(t.sos_past)}</td>
      <td class="num">${t.avg_slot.toFixed(1)}</td></tr>`).join("")}</tbody>
  </table></div>
  <p class="muted small">Draft slots use this league's rule from last year: non-playoff teams by ${ruleTxt(S.draft_rule)}, then playoff teams by the round they went out in, champion last.</p></div>`;
}
function drawSeason(S) {
  const host = $("#ss-bars");
  if (!host) return;
  const rows = [...S.teams].sort((a, b) => b.playoff_pct - a.playoff_pct).map(t => ({ label: t.manager,
    parts: { bye: t.bye_pct, rest: Math.max(0, t.playoff_pct - t.bye_pct) },
    tip: { bye: `${t.bye_pct.toFixed(1)}% bye`, rest: `${t.playoff_pct.toFixed(1)}% playoffs in total` } }));
  const draw = () => stackedBars(host, { rows, keys: ["bye", "rest"], labels: { bye: "Bye (top 2)", rest: "Playoffs, no bye" }, max: 100,
    text: v => v >= 8 ? `${Math.round(v)}%` : "", title: "Playoff chances" });
  draw();
  onResize(draw);
}

// ---------------------------------------------------------------- draft prep
Object.assign(HELP, {
  pickRange: "The middle 80% of simulated outcomes for this pick's slot.",
  bpaRate: "How often this manager took the most valuable player still on the board (by draft-day value).",
  avgRank: "Average value rank of their pick among players still available. 1 = always the best available; higher = they reach for need or preference.",
  posLean: "Positions they draft more than the league does (startup and rookie drafts).",
  mockAvail: "Share of mock drafts in which this player is still on the board at your pick.",
  mockTaken: "Share of mock drafts in which you'd take him there (best value × your needs, with some randomness).",
  replay: "Last year's rookie draft replayed pick by pick: given who was already gone, how often the model's first choice (or top 3) was the actual pick, vs. simply taking the best available player.",
});
async function draftPrepData() {
  if (!state.draftPrepData) state.draftPrepData = await api("/api/draft-prep");
  return state.draftPrepData;
}
function slotHeat(p) {
  const b = p >= 0.6 ? 4 : p >= 0.3 ? 3 : p >= 0.1 ? 2 : p >= 0.02 ? 1 : 0;
  return b ? `style="background:var(--age-${b});color:var(--on-age-${b})"` : "";
}
async function viewDraftPrep() {
  const D = await draftPrepData();
  const me = D.me;
  const mine = D.picks.filter(p => p.owner_rid === me);
  const firstRound = D.picks.filter(p => p.round === 1 && p.slot_probs).sort((a, b) => a.exp_slot - b.exp_slot);
  const myCap = D.capital.find(c => c.roster_id === me);
  const capRank = D.capital.findIndex(c => c.roster_id === me) + 1;
  const R = D.replay;
  setTimeout(() => drawDraftPrep(D), 0);
  const lean = h => ["QB", "RB", "WR", "TE"].filter(k => h.pos_bias[k] >= 0.15).map(k => posBadge(k)).join(" ") || '<span class="muted">balanced</span>';
  return `<div class="card"><h1>Upcoming draft <span class="muted">· ${D.season} rookie draft</span></h1>
    <p class="muted">${D.projected ? `Pick slots come from the <a href="#/season">season simulation</a>: non-playoff teams pick by ${ruleTxt(D.draft_rule)} (the rule this league used last year), then playoff teams, champion last.` : "Slots for this draft aren't projected yet."}
      ${D.snake ? "Snake draft." : "Linear draft: the same slot every round."} Each pick is valued at the market price for every slot it could land in, weighted by the chance it lands there.</p>
    <div class="tiles">
      <div class="tile"><div class="k">Your picks</div><div class="v">${mine.length}</div><div class="d muted">${mine.filter(p => p.round === 1).length} first-rounder(s)</div></div>
      <div class="tile"><div class="k">Pick capital</div><div class="v">${myCap ? compact(myCap.value) : "0"}</div><div class="d muted">${capRank ? `#${capRank} of ${D.capital.length} for this draft` : "no picks"}</div></div>
      <div class="tile"><div class="k">Your first pick</div><div class="v">${mine.length ? esc(mine[0].label) : "–"}</div><div class="d muted">${mine.length && mine[0].range ? `likely ${mine[0].range[0] === mine[0].range[1] ? `slot ${mine[0].range[0]}` : `slots ${mine[0].range[0]}–${mine[0].range[1]}`}` : ""}</div></div>
      ${R ? `<div class="tile"><div class="k">${hint("Mock accuracy (last draft)", HELP.replay)}</div><div class="v">${Math.round(R.top1 * 100)}%</div><div class="d muted">exact pick · ${Math.round(R.top3 * 100)}% in top 3 · best-available alone ${Math.round(R.bpa_top1 * 100)}%</div></div>` : ""}
    </div></div>
  <div class="grid g2">
    <div class="card"><h2>Your picks</h2><table>
      <thead><tr><th>Projected</th><th>Original team</th><th class="num">${hint("Likely slots", HELP.pickRange)}</th><th class="num">Value</th><th class="num">${hint("Hit / bust", HELP.hitDef)}</th><th class="num">${hint("Value kept", HELP.valueKept)}</th></tr></thead>
      <tbody>${mine.map(p => `<tr><td><b>${esc(p.label)}</b></td><td>${esc(p.orig || "")}${p.orig_rid === me ? ' <span class="muted small">(own)</span>' : ""}</td>
        <td class="num">${p.range ? (p.range[0] === p.range[1] ? p.range[0] : `${p.range[0]}–${p.range[1]}`) : "–"}</td><td class="num">${fmt(p.value)}</td>
        <td class="num">${p.hit != null ? `${p.hit}% <span class="muted small">/ ${p.bust}%</span>` : "–"}</td>
        <td class="num ${p.kept == null ? "" : p.kept >= 115 ? "delta-pos" : p.kept <= 85 ? "delta-neg" : ""}">${p.kept != null ? p.kept + "%" : "–"}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">You have no picks in this draft.</td></tr>'}</tbody>
    </table><p class="muted small">Values are priced across every slot the season simulation says a pick can land in. Hit / bust: how often picks there became a starter, or never even a flex player, in past classes.
      Value kept: what those players were worth three years later vs. draft day; above 100% means picks there have been underpriced. <a href="#/hitrates">Hit rates →</a></p></div>
    <div class="card"><h2>Pick capital for this draft</h2><div id="dp-cap"></div>
      <p class="muted small">Total value of each team's picks in the ${D.season} draft, at their projected slots.</p></div>
  </div>
  <div class="card" id="dp-timing"><h2>When to sell picks</h2><p class="muted small">Loading pick history… The first time, this downloads about 300 weekly snapshots and can take a minute.</p></div>
  ${firstRound.length ? `<div class="card"><h2>Projected first round</h2>
    <div class="row spread"><span class="scale">Chance ${[1, 2, 3, 4].map(b => `<i style="background:var(--age-${b})"></i>`).join("")} higher</span><span class="muted small">Each row is a team's own first-round pick; cells are the chance it lands in that slot.</span></div>
    <div class="scroll"><table class="heat" style="margin-top:8px"><thead><tr><th>Pick (owner)</th>${firstRound[0].slot_probs.map((_, i) => `<th class="num">${i + 1}</th>`).join("")}<th class="num">Avg</th></tr></thead>
      <tbody>${firstRound.map(p => `<tr class="${p.owner_rid === me ? "me" : ""}"><td><b>${esc(p.orig)}</b>${p.owner_rid !== p.orig_rid ? ` <span class="muted small">→ ${esc(p.owner)}</span>` : ""}</td>
        ${p.slot_probs.map((x, i) => `<td class="hc" ${slotHeat(x)} ${tipAttr(`${p.orig}'s 1st: ${(x * 100).toFixed(1)}% to be pick ${i + 1}`, false)}>${x >= 0.005 ? Math.round(x * 100) : ""}</td>`).join("")}
        <td class="num">${p.exp_slot.toFixed(1)}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
  ${D.board.length ? `<div class="grid g2">
    <div class="card"><h2>Big board</h2><div class="scroll"><table><thead><tr><th class="num">#</th><th></th><th>Player</th><th class="num">Value</th><th class="num">NFL pick</th><th class="num">${hint("Hit / bust", HELP.capitalOdds)}</th></tr></thead>
      <tbody>${D.board.map((b, i) => `<tr><td class="num">${i + 1}</td><td>${posBadge(b.pos)}</td><td><b>${pName(b)}</b> <span class="muted small">${esc(b.nfl_team || "")}</span></td><td class="num">${fmt(b.value)}</td>
        <td class="num">${b.nfl_pick || '<span class="muted small">UDFA</span>'}</td><td class="num">${b.hit != null ? `${Math.round(b.hit)}% <span class="muted small">/ ${Math.round(b.bust)}%</span>` : "–"}</td></tr>`).join("")}</tbody></table></div></div>
    <div class="card"><h2>Mock drafts: who's there at your picks</h2>
      ${D.mock.map(m => `<h3>${esc(m.label)}</h3><table><thead><tr><th></th><th>Player</th><th class="num">${hint("Available", HELP.mockAvail)}</th><th class="num">${hint("You take him", HELP.mockTaken)}</th></tr></thead>
        <tbody>${m.candidates.map(c => `<tr><td>${posBadge(c.pos)}</td><td>${pName(c)}</td><td class="num">${Math.round(c.available * 100)}%</td><td class="num">${Math.round(c.taken * 100)}%</td></tr>`).join("")}</tbody></table>`).join("")}
    </div></div>` : `<div class="card"><h2>Big board and mock drafts</h2>
    <p class="muted">The ${D.season} rookie class isn't in the value sources yet. Players get dynasty values after the NFL draft in late April.
      Once they do, this page shows a big board and mock drafts: who's likely to be on the board at each of your picks, simulated with every manager's draft habits and needs (below).</p></div>`}
  <div class="card" id="dp-classes"><h2>Future rookie classes</h2><p class="muted small">Loading…</p></div>
  <div class="card"><h2>How each manager drafts</h2><div class="scroll"><table>
    <thead><tr><th>Manager</th><th class="num">Picks</th><th class="num">QB</th><th class="num">RB</th><th class="num">WR</th><th class="num">TE</th><th>${hint("Leans", HELP.posLean)}</th>
      <th class="num">${hint("Best available", HELP.bpaRate)}</th><th class="num">${hint("Avg rank taken", HELP.avgRank)}</th><th>Needs now</th></tr></thead>
    <tbody>${D.habits.map(h => `<tr class="${h.roster_id === me ? "me" : ""}"><td><b>${esc(h.manager)}</b></td><td class="num">${h.n}</td>
      ${["QB", "RB", "WR", "TE"].map(k => `<td class="num">${Math.round(h.pos_share[k] * 100)}%</td>`).join("")}<td>${lean(h)}</td>
      <td class="num">${h.bpa_rate == null ? "–" : Math.round(h.bpa_rate * 100) + "%"}</td><td class="num">${h.avg_rank ?? "–"}</td>
      <td>${h.needs.map(posBadge).join(" ") || '<span class="muted">–</span>'}</td></tr>`).join("")}</tbody>
  </table></div><p class="muted small">From every startup and rookie draft in the league's history. Needs are long-term positional needs (dynasty value vs. the league).</p></div>`;
}
function drawDraftPrep(D) {
  const host = $("#dp-cap");
  const rows = D.capital.map(c => ({ label: c.manager, parts: { v: c.value }, tip: { v: `${c.n} pick(s), ${c.firsts} first(s) · ${fmt(c.value)} value` } }));
  const draw = () => host && D.capital.length && stackedBars(host, { rows, keys: ["v"], labels: { v: "Pick value" }, max: Math.max(...D.capital.map(c => c.value)),
    text: v => compact(v), title: "Pick capital" });
  draw();
  onResize(draw);
  loadPickTiming([draw]);
  loadClasses();
}

// "Future rookie classes" on the Upcoming draft page: what each class is heavy in, and what your picks in it are likely to land.
Object.assign(HELP, {
  classMix: "The class's top players by KeepTradeCut devy value are its projected rookie-draft rounds. Compared with past classes (2019 on, valued the July after their NFL draft). Heavy or light: the position's share of the top-two-rounds value is 5+ points above or below a typical class. Shares are used because KTC prices classes that are further away lower.",
  classOdds: "Mock drafts of the class: each manager takes the best value adjusted for their long-term needs and draft habits, with some randomness. Next year's draft order comes from the season simulation; later ones from projected lineup strength the season before.",
});
async function loadClasses() {
  const host = $("#dp-classes");
  if (!host) return;
  let C;
  try { C = await cachedApi("classes", "/api/rookie-classes"); }
  catch (e) { host.innerHTML = `<h2>Future rookie classes</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$("#dp-classes")) return;
  if (C.error || !C.classes.length) { host.innerHTML = `<h2>Future rookie classes</h2><p class="muted">${C.error ? `KeepTradeCut's devy rankings didn't load (${esc(C.error)}).` : "No upcoming classes in KeepTradeCut's devy rankings."}</p>`; return; }
  const pos = state.clsPos ||= (C.superflex ? "QB" : C.my_needs[0] || "RB");
  const T = C.typical, n = C.teams;
  const vs = (v, t) => t == null ? `${v}` : `${v} <span class="muted small">(${t})</span>`;
  const firsts = C.classes.flatMap(c => c.my_picks.map(p => ({ ...p, year: c.year, x: p.pos[pos] })));
  const likely = x => x.players.find(b => b.avail >= 50);
  const best = [...firsts].sort((a, b) => b.x.r1_any - a.x.r1_any || ((likely(a.x) || {}).rank ?? 99) - ((likely(b.x) || {}).rank ?? 99))[0];
  const slot = (p) => p.slot_range ? (p.slot_range[0] === p.slot_range[1] ? `${p.round}.${String(p.slot_range[0]).padStart(2, "0")}` : `${p.round}.${String(p.slot_range[0]).padStart(2, "0")}–${p.round}.${String(p.slot_range[1]).padStart(2, "0")}`) : "";
  host.innerHTML = `<div class="row spread"><h2>Future rookie classes</h2>
      <div class="row">${["QB", "RB", "WR", "TE"].map(k => `<button class="small ${k === pos ? "primary" : ""}" data-clspos="${k}">${k}</button>`).join(" ")}</div></div>
    <p class="muted small">What the next ${C.classes.length} classes are heavy in, from KeepTradeCut's devy rankings, and what your picks in them are likely to land at ${posBadge(pos)}.
      College prospects' values move a lot in a season and none has an NFL team yet, so the later class is an early read.</p>
    ${best && best.x.r1_any ? `<p><b>Best shot at a first-round ${pos}:</b> your ${esc(best.name)} at ${slot(best)}: ${best.x.r1_any}% that at least one of the class's ${best.x.n_r1} first-round ${pos}s is there${likely(best.x) ? `, likely ${esc(likely(best.x).name)} (#${likely(best.x).rank} in the class)` : ""}.</p>`
      : `<p class="muted">None of your picks in these classes is likely to land a first-round ${pos}.</p>`}
    <div class="grid g2">${C.classes.map(c => `<div>
      <h3>${c.year} class <span class="muted small">${c.n} prospects</span> ${c.heavy.map(k => `<span class="badge acc-Likely">${k}-heavy</span>`).join(" ")} ${c.light.map(k => `<span class="badge acc-Unlikely">light at ${k}</span>`).join(" ")}</h3>
      <table data-nosort><thead><tr><th></th><th class="num">${hint("1st round", HELP.classMix)}</th><th class="num">Rounds 1–2</th><th class="num">${hint("Value share", HELP.classMix)}</th></tr></thead>
        <tbody>${["QB", "RB", "WR", "TE"].map(k => `<tr class="${k === pos ? "me" : ""}"><td>${posBadge(k)}</td><td class="num">${vs(c.mix[k].r1, T && T.r1[k])}</td><td class="num">${vs(c.mix[k].r12, T && T.r12[k])}</td>
          <td class="num">${vs(Math.round(c.mix[k].share) + "%", T && Math.round(T.share[k]) + "%")}</td></tr>`).join("")}</tbody></table>
      <p class="muted small">${T ? `In parentheses: a typical class (${T.classes} past classes). ` : ""}Top ${n} by value = projected 1st round.</p>
      <div class="small"><b>Top ${pos}s:</b> ${c.top[pos].map(b => `${esc(b.name)} <span class="muted">${esc(b.college || "")} · #${b.rank}</span>`).join(", ") || '<span class="muted">none ranked</span>'}</div>
      <h3 style="margin-top:10px">${hint(`Your picks: ${pos}s likely there`, HELP.classOdds)}</h3>
      ${c.my_picks.length ? `<table data-nosort><tbody>${c.my_picks.map(p => { const x = p.pos[pos]; return `<tr><td><b>${esc(p.name)}</b><div class="muted small">${slot(p)} · draft order from ${esc(c.order_source)}</div></td>
        <td class="small">${x.n_r1 ? `<b>${x.r1_any}%</b> a first-round ${pos} is there` : `no first-round ${pos}s projected`}
          <div class="muted">${x.players.filter(b => b.avail >= 5).slice(0, 4).map(b => `${esc(b.name)} ${b.avail}%`).join(" · ") || "the top prospects will be gone"}</div></td></tr>`; }).join("")}</tbody></table>`
        : '<p class="muted small">You have no 1st or 2nd in this class.</p>'}
    </div>`).join("")}</div>`;
  $$("[data-clspos]").forEach(b => b.onclick = () => { state.clsPos = b.dataset.clspos; loadClasses(); });
}

// ---------------------------------------------------------------- player page
const VERDICT = {
  sell: ["Sell now", "acc-Unlikely"], soon: ["Sell within a year", "acc-Possible"],
  hold: ["Hold", "res-even"], rising: ["Rising with age", "acc-Likely"],
};
Object.assign(HELP, {
  ageOutlook: "How a player's value typically changes over the next year at his age, compared with other players at his position and value level. From about four years of weekly value history. Negative = his age is working against him.",
  vsPeers: "His value over time if only his age mattered: compared with other players at his position and value level. This is what the sell verdict uses.",
  likelyValue: "His expected actual value: the age effect plus the average change for players at his position and value level over that many years (new rookie classes push everyone down, and many lower-value players fade out entirely).",
  ageCurve: "Typical one-year change in value at each age, compared with players at the same position and value level. Bars below zero are ages where value usually falls faster than for peers. His current age is outlined.",
});
const verdictBadge = o => o ? `<span class="badge ${VERDICT[o.verdict][1]}" ${tipAttr(HELP.ageOutlook)}>${VERDICT[o.verdict][0]}</span>` : "";
// Player photos: Sleeper's headshots, kept on our server (/api/headshot). A player without one
// gets his initials instead (swapped in when the image fails to load).
const pInitials = name => String(name || "").replace(/\b(Jr|Sr|II|III|IV|V)\.?$/i, "").split(/[\s.-]+/).filter(w => /^[A-Za-z]/.test(w)).map(w => w[0]).slice(0, 2).join("").toUpperCase();
const noPhoto = STATIC ? new Set(STATIC.photos ? STATIC.no_photo || [] : []) : null;  // a snapshot knows who has none
const headshot = (id, name, cls = "", attrs = "") => /^\d+$/.test(String(id || "")) && !(STATIC && (!STATIC.photos || noPhoto.has(String(id))))
  ? `<img class="hs ${cls}" src="${STATIC ? `img/${id}.jpg` : `/api/headshot/${id}`}" alt="" loading="lazy" decoding="async" data-i="${esc(pInitials(name))}" ${attrs}>`
  : `<span class="hs hs-none ${cls}" aria-hidden="true" ${attrs}><i>${esc(pInitials(name))}</i></span>`;
document.addEventListener("error", e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains("hs")) return;
  const s = document.createElement("span");
  s.className = `${img.className} hs-none`;
  s.setAttribute("aria-hidden", "true");
  if (img.getAttribute("style")) s.setAttribute("style", img.getAttribute("style"));
  s.innerHTML = `<i>${esc(img.dataset.i || "")}</i>`;
  img.replaceWith(s);
}, true);
const playerLink = (id, name) => `<a class="plink" href="#/player/${esc(id)}">${headshot(id, name)}${esc(name)}</a>`;
// A name linked to the player's page when the row carries a Sleeper player id; picks, kickers
// and defenses stay plain text.
const pName = (x, name = x.name) => {
  const id = String(x.player_id || x.pid || x.sleeper_id || (x.kind !== "pick" ? x.id || "" : ""));
  return /^\d+$/.test(id) && !["K", "DEF", "PICK"].includes(x.pos) ? playerLink(id, name) : esc(name);
};

// His contract: how long he's locked in with his team, what he becomes when it ends, the money,
// and the app's odds he's elsewhere next season. From OverTheCap (via nflverse); money in millions.
Object.assign(HELP, {
  leaveOdds: "The app's estimate of the chance he's on a different NFL team next season, from his contract, age and role: a deal that ends (productive starters are usually extended or tagged, so they score lower), an aging veteran his team could release cheaply, or a backup heading to free agency. The breakout model uses the same numbers.",
  capTable: "His cap hit each season through the end of the deal, and what releasing him before that season would do: the dead money (bonus already paid out plus guaranteed salary) stays on the team's cap, and the rest is saved. Big savings on an older player make a release, and so a new team, more likely.",
});
const CONTRACT_END = { option: "Team option", ufa: "Free agent", rfa: "Restricted FA", erfa: "Exclusive rights", expired: "Ended" };
const money = v => v == null || v === 0 ? "–" : `$${v >= 10 ? v.toFixed(1) : v.toFixed(2)}M`;
function contractCard(P) {
  const C = P.contract, a = P.player;
  if (!C) return `<div class="card" id="pl-contract"><h2>Contract</h2><p class="muted">${a.nfl_team && a.nfl_team !== "FA"
    ? "No contract on file for him in OverTheCap's data." : "He isn't on an NFL team right now, so there's no contract to show."}</p></div>`;
  const left = C.left > 1 ? `${C.left} seasons left, counting this one` : C.left === 1 ? "this is the last season" : "already over";
  const odds = C.leave_p != null ? Math.round(C.leave_p * 100) : null;
  const draft = P.draft ? "" : C.draft.round ? `He was drafted in ${C.draft.year}, round ${C.draft.round} (${ord(C.draft.pick)} overall).` : C.draft.year ? "" : "He went undrafted.";  // the draft card has it
  const more = C.deal === "Extension" ? " more" : "";  // an extension's years come after the deal it extends
  const deal = [C.deal, C.signed ? `signed in ${C.signed}` : "", C.team ? `with the ${C.team}` : "", C.years ? `for ${C.years}${more} year${C.years === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
  const cap = C.cap.length ? `<div class="scroll"><table data-nosort class="cap-table"><thead><tr><th>Season</th><th class="num">Cap hit</th><th class="num">Guaranteed</th>
      <th class="num">${hint("Dead", HELP.capTable)}</th><th class="num">Saved</th></tr></thead><tbody>
      ${C.cap.map(r => `<tr><td>${r.season}${r.season === C.season ? ' <span class="muted small">now</span>' : ""}</td><td class="num">${money(r.cap)}</td><td class="num">${money(r.gtd)}</td>
        <td class="num">${r.dead == null ? '<span class="muted">–</span>' : money(r.dead)}</td>
        <td class="num ${r.save > 0 ? "warn-txt" : ""}">${r.save == null ? '<span class="muted">–</span>' : r.save > 0 ? money(r.save) : "none"}</td></tr>`).join("")}</tbody></table></div>
      <p class="muted small">Dead and Saved: what releasing him before that season would leave on his team's cap, and what it would save.</p>` : `<p class="muted small">No season-by-season cap numbers yet.</p>`;
  const past = C.history.length > 1 ? `<h3>Every deal</h3><ul class="deal-list">${C.history.map(h => `<li${h.current ? ' class="now"' : ""}><b>${h.signed || "–"}</b> ${esc(h.deal)}${h.team ? ` · ${esc(h.team)}` : ""}${h.years ? ` · ${h.years} yr${h.years === 1 ? "" : "s"}` : ""}${h.current ? ' <span class="badge acc-Likely">current</span>' : ""}</li>`).join("")}</ul>` : "";
  return `<div class="card" id="pl-contract">
    <div class="card-head"><h2>Contract</h2><span class="muted small">OverTheCap</span></div>
    <div class="tiles">
      <div class="tile"><div class="k">Signed through</div><div class="v">${C.end ?? "–"}</div><div class="d muted">${left}</div></div>
      <div class="tile"><div class="k">Average a year</div><div class="v">${money(C.apy)}</div><div class="d muted">${money(C.gtd)} guaranteed</div></div>
      ${C.status ? `<div class="tile"><div class="k">When it ends</div><div class="v">${CONTRACT_END[C.status.kind]}</div><div class="d muted">${C.status.kind === "expired" ? `after ${C.end}` : `in ${C.status.year}`}</div></div>` : ""}
      ${odds != null ? `<div class="tile"><div class="k">${hint("Elsewhere next year", HELP.leaveOdds)}</div><div class="v ${odds >= 50 ? "delta-neg" : odds >= 25 ? "warn-txt" : ""}">${odds}%</div><div class="d muted">chance he's on another team</div></div>` : ""}
    </div>
    <p class="contract-line">${deal ? `${esc(deal)}. ` : ""}${C.status ? esc(C.status.text) : ""} ${draft}</p>
    ${C.leave_why ? `<p class="small contract-why"><b>Next season:</b> ${esc(C.leave_why)}.</p>` : ""}
    <details class="note-fold contract-more"><summary>Cap hits, what a release would save${C.history.length > 1 ? ", and every deal" : ""}</summary>${cap}${past}</details>
  </div>`;
}

async function viewPlayer(pid) {
  const P = await api(`/api/player/${encodeURIComponent(pid)}`);
  const a = P.player, o = P.outlook;
  state.crumb = [a.name];
  setTimeout(() => drawPlayer(P), 0);
  return `<div class="card"><div class="row spread">
      <div class="pl-id">${headshot(a.id, a.name, "hs-lg")}<div><h1>${posBadge(a.pos)} ${esc(a.name)} ${verdictBadge(o)}</h1>
        <div class="muted">${assetMeta(a)}${a.years_exp != null ? ` · year ${a.years_exp + 1}` : ""} · ${P.owner ? (P.is_mine ? "<b>your roster</b>" : `on <a href="#/team/${P.owner_rid}">${esc(P.owner)}</a>`) : "free agent"}</div></div></div>
      <div class="row">
        <div class="stat"><div class="k">Dynasty value</div><div class="v">${fmt(a.value)}</div></div>
        <div class="stat"><div class="k">Win-now</div><div class="v">${fmt(a.redraft)}</div></div>
        ${a.breakout ? `<div class="stat"><div class="k">${hint("Breakout", HELP.breakout)}</div><div class="v">${a.breakout}</div></div>` : ""}
        ${P.owner && !P.is_mine ? `<button class="primary" onclick='openInEvaluator(${JSON.stringify({ b: P.owner_rid, aGives: [], bGives: [{ kind: "player", id: a.id }] })})'>Trade for him</button>`
          : P.is_mine ? `<button class="primary" onclick='openInEvaluator(${JSON.stringify({ b: null, aGives: [{ kind: "player", id: a.id }], bGives: [] })})' title="Open the trade evaluator with him on your side">Shop him</button>`
          : `<a class="btn primary" href="#/pickups" title="His suggested bid and who to drop">Free agents</a>`}
      </div></div>
    ${a.notes && a.notes.length ? `<ul class="notes">${a.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
  </div>
  ${draftCard(P)}
  ${contractCard(P)}
  <div class="card" id="pl-stats"><h2>Season stats</h2><p class="muted">Loading…</p></div>
  <div class="card" id="pl-moves"><h2>History in this league</h2><p class="muted">Loading…</p></div>
  <div class="grid g2">
    <div class="card"><h2>Value history</h2><div id="pl-line"></div>
      <p class="muted small">Weekly DynastyProcess values on the app's scale, so they can differ a little from the blended value above.</p></div>
    <div class="card"><h2>Sell timing</h2>
      ${o ? `<p><b>${VERDICT[o.verdict][0]}.</b> ${esc(o.why)}</p>
        <table data-nosort><thead><tr><th>In</th><th class="num">Age</th><th class="num">${hint("Vs. peers", HELP.vsPeers)}</th><th class="num">${hint("Expected value", HELP.likelyValue)}</th></tr></thead>
        <tbody><tr><td>Now</td><td class="num">${a.age}</td><td class="num">${fmt(a.value)}</td><td class="num">${fmt(a.value)}</td></tr>
          ${o.path.map(p => `<tr><td>${p.years} year${p.years > 1 ? "s" : ""}</td><td class="num">${p.age}</td>
            <td class="num">${fmt(p.value)} <span class="small ${signCls(p.change_pct)}">${pct(p.change_pct, 0)}</span></td>
            <td class="num">${p.typical != null ? `${fmt(p.typical)} <span class="small ${signCls(p.typical_pct)}">${pct(p.typical_pct, 0)}</span>` : "–"}</td></tr>`).join("")}</tbody></table>
        <p class="muted small">"Vs. peers" is the age effect alone: how he does against other ${a.pos}s at his value. The verdict is based on this. "Expected value" also includes the average drop for ${a.pos}s at his value as new rookie classes arrive, so it's usually lower even for a Hold. Both assume he performs like a typical player his age, so injuries, role changes and breakouts aren't included.</p>` : '<p class="muted">Not enough age data for this player.</p>'}
      <h3>${hint(`Typical ${a.pos} value change by age`, HELP.ageCurve)}</h3><div id="pl-curve"></div>
    </div>
  </div>`;
}
function drawPlayer(P) {
  const line = $("#pl-line");
  if (!line) return;
  const first = P.history.findIndex(v => v != null);
  const drawLine = () => first < 0 ? (line.innerHTML = '<p class="muted">No value history for this player.</p>') : lineChart(line, {
    dates: P.dates.slice(first), series: [{ id: P.player.id, label: P.player.name, values: P.history.slice(first), highlight: true, color: "var(--series-1)" }],
    format: compact, height: 260, title: `${P.player.name} value history` });
  const age = P.player.age != null ? Math.floor(P.player.age) : null;
  const items = P.curve.filter(c => c.age >= 20 && c.age <= 36).map(c => ({ label: String(c.age), value: (c.ratio - 1) * 100, highlight: c.age === age,
    tip: [{ color: c.ratio >= 1 ? "var(--div-s2)" : "var(--div-n2)", value: `${c.ratio >= 1 ? "+" : ""}${((c.ratio - 1) * 100).toFixed(0)}%`, label: `vs. peers · ${c.n} samples` }] }));
  const drawCurve = () => divergingColumns($("#pl-curve"), { items, xLabel: "Age", title: `Typical ${P.player.pos} value change by age` });
  const dc = $("#dc-chart"), drawDraft = () => { if (dc && dc.isConnected) draftChart(dc, P.draft); };
  drawLine(); drawCurve(); drawDraft();
  onResize(drawLine, drawCurve, drawDraft);
  loadPlayerStats(P.player.id);
  loadPlayerHistory(P).then(drawJourney => { if (drawJourney) onResize(drawLine, drawCurve, drawDraft, drawJourney); });
}
// His real NFL draft capital: where he went, his class, what players drafted around there have
// done in their first three seasons (and a chart of that across the draft), and how his have gone.
const DRAFT_OUTCOME = { elite: "an elite season", starter: "a starter season", flex: "a flex-level season at best", bust: "no top-tier season" };
function draftCard(P) {
  const D = P.draft;
  if (!D) return "";
  const pos = D.pos, cut = D.cuts || {}, W = D.window || 3;
  const where = D.overall
    ? `<div class="tile"><div class="k">${D.year} NFL draft</div><div class="v">Round ${D.round} · ${ord(D.overall)}</div>
        <div class="d muted">${[D.pick ? `pick ${D.pick} of the round` : "", D.team ? `by ${esc(D.team)}` : "", D.college ? esc(D.college) : ""].filter(Boolean).join(" · ")}</div></div>`
    : `<div class="tile"><div class="k">${D.year} NFL draft</div><div class="v">Undrafted</div><div class="d muted">${D.college ? esc(D.college) : "signed as a free agent"}</div></div>`;
  const cls = `<div class="tile"><div class="k">In his class</div><div class="v">${D.pos_pick ? `${ord(D.pos_pick)} ${pos} taken` : `${D.class_drafted} ${pos}s drafted`}</div>
      <div class="d muted">${D.value_rank ? `now ${ord(D.value_rank)} in value of the ${D.class_valued} ${pos}s in his class` : `${D.class_drafted} ${pos}s were drafted`}</div></div>`;
  const odds = D.odds ? `<div class="tile"><div class="k">${pos}s drafted around ${ord(D.overall)}</div><div class="v">${Math.round(D.odds.hit)}% hit</div>
      <div class="d muted">had a top-${cut.starter} season in their first ${W} · ${Math.round(D.odds.elite)}% a top-${cut.elite} · ${Math.round(D.odds.bust)}% not even top-${cut.flex}</div></div>` : "";
  let res;
  if (!D.seasons) res = `<div class="v">Rookie</div><div class="d muted">this season counts once it's over</div>`;
  else if (D.seasons < W) {
    const hit = D.outcome === "elite" || D.outcome === "starter";
    res = `<div class="v">${hit ? (D.outcome === "elite" ? "Elite already" : "Hit already") : D.best ? `Best ${pos}${D.best}` : "No finish yet"}</div>
      <div class="d muted">${hit ? `${pos}${D.best} in ${D.best_season} · ` : D.best ? `in ${D.best_season} · ` : ""}${D.seasons} of ${W} seasons in</div>`;
  } else res = `<div class="v">${{ elite: "Elite", starter: "Hit", flex: "Flex only", bust: "Missed" }[D.outcome] || "–"}</div>
      <div class="d muted">${D.best ? `best ${pos}${D.best} in ${D.best_season}` : "never a top-tier finish"}</div>`;
  const hitNow = D.outcome === "elite" || D.outcome === "starter";
  const beat = D.odds && hitNow && D.odds.hit < 35 ? ` <span class="delta-pos">He beat the odds: only ${Math.round(D.odds.hit)}% of ${pos}s drafted there hit.</span>`
    : D.odds && D.seasons >= W && D.outcome === "bust" && D.odds.hit >= 50 ? ` <span class="delta-neg">He missed despite ${Math.round(D.odds.hit)}% odds.</span>` : "";
  return `<div class="card" id="pl-draft"><h2>${hint("Draft capital", HELP.draftCapital)}</h2>
    <div class="tiles">${where}${cls}${odds}<div class="tile"><div class="k">His first ${W} seasons</div>${res}</div></div>
    ${D.curve ? `<h3>${hint(`How ${pos}s drafted at each pick have done`, HELP.draftCurve)}</h3><div id="dc-chart"></div>` : ""}
    <p class="muted small">${D.seasons >= W ? `He had ${DRAFT_OUTCOME[D.outcome] || "no ranked season"} in his first ${W}.` : ""}${beat}${D.overall ? "" : " He went undrafted; the rates are for drafted players."}
      ${D.curve ? `Rates: every ${pos} drafted ${D.curve.from}–${D.curve.to} (${D.curve.n} players), by fantasy finish in points per game over their first ${W} seasons.` : ""}</p></div>`;
}
// Hit and elite rates across the draft for his position (log scale), his pick marked.
function draftChart(host, D) {
  if (!host || !D || !D.curve) return;
  host.classList.add("chart");
  host.replaceChildren();
  const C = D.curve, W = Math.max(280, host.clientWidth), H = 170, m = { l: 40, r: 12, t: 14, b: 34 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, hi = Math.log(C.grid[C.grid.length - 1]);
  const x = k => m.l + Math.log(k) / hi * iw;
  const ymax = Math.min(100, Math.ceil(Math.max(...C.hit) / 20) * 20 || 20), y = v => m.t + ih - v / ymax * ih;
  const svg = svgEl("svg", { width: W, height: H, role: "img",
    "aria-label": `Share of ${D.pos}s with a starter season by overall pick: ${Math.round(C.hit[0])}% at pick 1, ${Math.round(C.hit[C.hit.length - 1])}% at the end of the draft${D.overall ? `; ${Math.round(D.odds.hit)}% around ${ord(D.overall)}, where he went` : ""}` });
  const text = (tx, ty, str, a = {}) => { const e = svgEl("text", { x: tx, y: ty, "font-size": 11, fill: "var(--chart-muted)", ...a }); e.textContent = str; svg.append(e); };
  for (let v = 0; v <= ymax; v += ymax / 4) {
    svg.append(svgEl("line", { x1: m.l, x2: m.l + iw, y1: y(v), y2: y(v), stroke: v ? "var(--grid)" : "var(--axis)", "stroke-width": 1 }));
    text(m.l - 6, y(v) + 4, `${v}%`, { "text-anchor": "end" });
  }
  for (const k of iw < 420 ? [1, 10, 32, 100, 250] : [1, 5, 10, 32, 64, 100, 160, 250]) if (k <= C.grid[C.grid.length - 1]) text(x(k), H - 18, String(k), { "text-anchor": "middle" });
  text(m.l + iw / 2, H - 3, "Overall pick", { "text-anchor": "middle" });
  const path = vals => C.grid.map((k, i) => `${i ? "L" : "M"}${x(k).toFixed(1)},${y(vals[i]).toFixed(1)}`).join("");
  svg.append(svgEl("path", { d: path(C.hit), fill: "none", stroke: "var(--series-1)", "stroke-width": 2, "stroke-linejoin": "round" }));
  svg.append(svgEl("path", { d: path(C.elite), fill: "none", stroke: "var(--series-2)", "stroke-width": 2, "stroke-linejoin": "round" }));
  if (D.overall) {
    const px = x(D.overall), right = px < m.l + iw - 90;
    svg.append(svgEl("line", { x1: px, x2: px, y1: m.t, y2: m.t + ih, stroke: "var(--text-2)", "stroke-width": 1, "stroke-dasharray": "3 3" }));
    svg.append(svgEl("circle", { cx: px, cy: y(D.odds.hit), r: 5, fill: "var(--series-1)", stroke: "var(--panel)", "stroke-width": 2 }));
    svg.append(svgEl("circle", { cx: px, cy: y(D.odds.elite), r: 5, fill: "var(--series-2)", stroke: "var(--panel)", "stroke-width": 2 }));
    text(right ? px + 8 : px - 8, m.t + 10, `${ord(D.overall)} overall`, { "text-anchor": right ? "start" : "end", fill: "var(--text)", "font-weight": 600 });
  }
  // Hover: the rates at the nearest pick.
  const cross = svgEl("line", { y1: m.t, y2: m.t + ih, stroke: "var(--chart-muted)", "stroke-width": 1, visibility: "hidden" });
  const hit = svgEl("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent", tabindex: 0, class: "hit",
    "aria-label": "Rates by overall pick; use the left and right arrow keys to move along the draft" });
  svg.append(cross, hit);
  host.append(svg);
  host.insertAdjacentHTML("beforeend", legendHTML([{ label: `Top-${D.cuts.starter} season (hit)`, color: "var(--series-1)" }, { label: `Top-${D.cuts.elite} season (elite)`, color: "var(--series-2)" }]));
  const tip = document.createElement("div"); tip.className = "viz-tip"; tip.hidden = true; host.append(tip);
  let cur = -1;
  const show = i => {
    cur = i;
    const px = x(C.grid[i]);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    tipRows(tip, `${D.pos}s drafted around ${ord(C.grid[i])}`, [{ color: "var(--series-1)", value: `${Math.round(C.hit[i])}%`, label: "hit" },
      { color: "var(--series-2)", value: `${Math.round(C.elite[i])}%`, label: "elite" }, { color: "var(--chart-muted)", value: `${Math.round(C.bust[i])}%`, label: "neither" }]);
    placeTip(tip, host, px, y(C.hit[i]));
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); tip.hidden = true; };
  hit.addEventListener("pointermove", ev => {
    const lk = (ev.clientX - svg.getBoundingClientRect().left - m.l) / iw * hi;
    let best = 0; C.grid.forEach((g, i) => { if (Math.abs(Math.log(g) - lk) < Math.abs(Math.log(C.grid[best]) - lk)) best = i; });
    show(best);
  });
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("blur", hide);
  hit.addEventListener("focus", () => show(cur >= 0 ? cur : D.overall ? Math.max(0, C.grid.findIndex(g => g >= D.overall)) : 0));
  hit.addEventListener("keydown", ev => {
    if (ev.key === "ArrowLeft") { show(Math.max(0, cur - 1)); ev.preventDefault(); }
    if (ev.key === "ArrowRight") { show(Math.min(C.grid.length - 1, cur + 1)); ev.preventDefault(); }
  });
}
Object.assign(HELP, {
  draftCapital: "Where the NFL drafted him (DynastyProcess's player IDs; the drafting team from nflverse). Draft capital is the NFL's own bet on a player, and one of the best single signs of how much he'll play early. In his class: how many at his position went before him, and where the market ranks him among them now. The hit rates are for every player at his position drafted around the same overall pick since 2000, judged on their first three seasons: hit = a starter season (top 24 at RB/WR, top 12 at TE, and for QBs by your league's QB count), elite = top 12 (top 6 at TE). His own first three seasons are judged the same way; a season counts once it's over.",
  draftCurve: "Each line is the share of players at his position drafted at that overall pick (smoothed with the picks around it) who had a starter season, or an elite one, in their first three NFL seasons. The dashed line is where he went. Hover for the rates at any pick.",
});
Object.assign(HELP, {
  posRank: "Rank at his position in fantasy points, scored with your league's settings. Per game only counts players who played at least half the weeks.",
  weekRank: "His finish at his position that week, in your league's scoring. Top 12 is a starter-level week in a 12-team league.",
});
// His path through the league: every draft, trade, claim, pickup and drop, oldest first. On a wide
// screen, his value line shaded by who had him, each move numbered on it, and the moves as cards
// below. On a phone, a compact line, then the moves stacked down a rail colored by who had him.
const MOVE = { drafted: ["Drafted", "res-even"], traded: ["Traded", "acc-Possible"], claimed: ["Claimed", "acc-Likely"],
  added: ["Picked up", "acc-Likely"], dropped: ["Dropped", "acc-Unlikely"], commissioner: ["Commissioner", "res-even"] };
const JR_COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];  // managers, in the order they had him
const DAY_MS = 864e5;
const spanText = d => d < 1 ? "under a day" : d < 1.5 ? "1 day" : d < 14 ? `${Math.round(d)} days` : d < 61 ? `${Math.round(d / 7)} weeks`
  : d < 730 ? `${Math.round(d / 30.44)} months` : `${(d / 365.25).toFixed(1)} years`;
const moveTitle = m => {
  const n = x => x || "an unowned team";
  return m.kind === "drafted" ? `Drafted by ${n(m.to)}` : m.kind === "traded" ? `Traded to ${n(m.to)}`
    : m.kind === "claimed" ? `Claimed by ${n(m.to)}${m.bid != null ? ` for $${m.bid}` : ""}` : m.kind === "added" ? `Picked up by ${n(m.to)}`
    : m.kind === "dropped" ? `Dropped by ${n(m.from)}` : `Moved to ${n(m.to)}`;
};
// The rest of a move, as lines of HTML: the draft slot, both sides of a trade, who was dropped for whom.
function moveDetails(m) {
  const assets = xs => xs.map(x => x.kind === "player" ? `${posBadge(x.pos)} ${pName(x)}` : esc(x.name)).join(", ");
  const withFaab = (xs, faab) => [assets(xs), faab ? `$${faab} FAAB` : ""].filter(Boolean).join(", ");
  const out = [];
  if (m.kind === "drafted") out.push(`${esc(m.draft)}, round ${m.round}, pick ${m.pick_no}`);
  if (m.kind === "traded") {
    const came = withFaab(m.came_with, m.faab_to), back = withFaab(m.sent_back, m.faab_back);
    if (came) out.push(`<span class="muted">With him:</span> ${came}`);
    if (back) out.push(`<span class="muted">${esc(m.from || "They")} got:</span> ${back}`);
  }
  if ((m.kind === "claimed" || m.kind === "added") && m.dropping) out.push(`<span class="muted">Dropped</span> ${esc(m.dropping)}`);
  if (m.kind === "dropped" && m.for_player) out.push(`<span class="muted">To add</span> ${esc(m.for_player)}`);
  return out;
}
// Colors and time spans for who had him (stints from the server; manager null = free agent).
function journeyModel(J) {
  const today = localToday(), colors = {};
  let k = 0;
  for (const s of J.stints) if (s.manager && !(s.manager in colors)) colors[s.manager] = JR_COLORS[k++] || "var(--context-line)";
  const stints = J.stints.map(s => {
    const a = s.start ? Date.parse(s.start) : null, b = Date.parse(s.end || today);
    return { ...s, a, b, days: a != null ? (b - a) / DAY_MS : null, color: s.manager ? colors[s.manager] : "var(--chart-muted)" };
  });
  return { today, colors, stints };
}
/** His weekly value from his first move to today: shaded and colored by who had him, a marker
 *  at each move (numbered, with a short label where there's room, on a wide screen), and a
 *  crosshair tooltip naming who had him then. Returns false when there are no values to draw. */
function journeyChart(host, J, D, M, name) {
  host.classList.add("chart");
  host.replaceChildren();
  const W = Math.max(280, host.clientWidth), narrow = W < 560;
  const H = narrow ? 168 : 320;
  const m = narrow ? { l: 6, r: 46, t: 14, b: 22 } : { l: 48, r: 70, t: 20, b: 28 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const now = Date.parse(M.today), first = Date.parse(J.moves[0].date);
  const t0 = first - 12 * DAY_MS, t1 = now + 4 * DAY_MS;
  const x = t => m.l + (t - t0) / (t1 - t0) * iw;
  // Points: weekly values since his first move, each move's value on its day, and today's.
  const pts = [];
  D.dates.forEach((d, i) => { const t = Date.parse(d); if (D.values[i] != null && t >= first && t <= now) pts.push({ t, v: D.values[i], date: d }); });
  J.moves.forEach((mv, i) => { if (mv.value != null) pts.push({ t: Date.parse(mv.date), v: mv.value, date: mv.date, move: i }); });
  if (J.value_now != null) pts.push({ t: now, v: J.value_now, date: M.today });
  pts.sort((a, b) => a.t - b.t || (a.move != null) - (b.move != null));
  if (pts.length < 2) return false;
  const ticks = niceTicks(Math.max(1, ...pts.map(p => p.v)), narrow ? 2 : 4), ymax = ticks[ticks.length - 1];
  const y = v => m.t + ih - v / ymax * ih;
  const stintAt = t => M.stints.reduce((hit, s) => ((s.a == null || s.a <= t) && t <= s.b ? s : hit), null);
  const svg = svgEl("svg", { width: W, height: H, role: "img",
    "aria-label": `${name}'s value since ${dateLabel(J.moves[0].date)}, shaded by who had him: ${J.moves.length} moves${J.value_now != null ? `, ${fmt(J.value_now)} now` : ""}` });
  const text = (tx, ty, str, a = {}) => { const e = svgEl("text", { x: tx, y: ty, "font-size": 11, fill: "var(--chart-muted)", ...a }); e.textContent = str; svg.append(e); return e; };

  // Who had him: a light band each (named in the legend above), a gap between neighbours.
  for (const s of M.stints) {
    if (!s.manager) continue;
    const a = x(Math.max(s.a ?? t0, t0)), b = x(Math.min(s.b, t1));
    svg.append(svgEl("rect", { x: a, y: m.t, width: Math.max(0, b - a), height: ih, fill: s.color, "fill-opacity": 0.1 }));
  }
  for (const s of M.stints.slice(1)) if (s.a != null && s.a > t0) svg.append(svgEl("line", { x1: x(s.a), x2: x(s.a), y1: m.t, y2: m.t + ih, stroke: "var(--panel)", "stroke-width": 2 }));
  for (const tv of ticks) {
    svg.append(svgEl("line", { x1: m.l, x2: m.l + iw, y1: y(tv), y2: y(tv), stroke: tv === 0 ? "var(--axis)" : "var(--grid)", "stroke-width": 1 }));
    if (!narrow) text(m.l - 8, y(tv) + 4, fmt(tv), { "text-anchor": "end" });
  }
  if (narrow) {
    const d0 = new Date(first);
    text(x(first), H - 6, `${MONTHS[d0.getMonth()]} '${String(d0.getFullYear()).slice(2)}`);
    text(x(now), H - 6, "Now", { "text-anchor": "end" });
  } else {
    const months = [];
    for (let d = new Date(new Date(t0).getFullYear(), new Date(t0).getMonth() + 1, 1); d.getTime() <= t1; d.setMonth(d.getMonth() + 1)) months.push(new Date(d));
    const every = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor(iw / 90))));
    months.filter((_, i) => i % every === 0).forEach(d => text(x(d.getTime()), H - 8, `${MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`, { "text-anchor": "middle" }));
  }

  // The line, one piece per stint in its color (dashed while a free agent); dotted across gaps in the weekly values.
  for (const s of M.stints) {
    const seg = pts.filter(p => (s.a == null || p.t >= s.a) && p.t <= s.b);
    if (seg.length < 2) continue;
    let d = "", gaps = "";
    seg.forEach((p, i) => {
      const xy = `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
      if (i && p.t - seg[i - 1].t > 21 * DAY_MS) { gaps += `M${x(seg[i - 1].t).toFixed(1)},${y(seg[i - 1].v).toFixed(1)}L${xy}`; d += `M${xy}`; }
      else d += `${i ? "L" : "M"}${xy}`;
    });
    svg.append(svgEl("path", { d, fill: "none", stroke: s.color, "stroke-width": s.manager ? (narrow ? 2 : 2.5) : 1.5,
      "stroke-dasharray": s.manager ? "none" : "4 4", "stroke-linejoin": "round", "stroke-linecap": "round" }));
    if (gaps) svg.append(svgEl("path", { d: gaps, fill: "none", stroke: s.color, "stroke-width": 1.5, "stroke-dasharray": "2 5", "stroke-linecap": "round" }));
  }

  // A marker at each move; on a wide screen its number (as on the cards below) and a short label where there's room.
  const boxes = [], free = (b, more = []) => ![...boxes, ...more].some(o => b.x0 < o.x1 && o.x0 < b.x1 && b.y0 < o.y1 && o.y0 < b.y1);
  const line = pts.map(p => ({ x0: x(p.t) - 2, x1: x(p.t) + 2, y0: y(p.v) - 2, y1: y(p.v) + 2 }));
  const mx = J.moves.map(mv => x(Date.parse(mv.date)));
  const roomy = i => mx.every((v, j) => j === i || Math.abs(v - mx[i]) >= 64);
  J.moves.forEach((mv, i) => {
    if (mv.value == null) return;
    const px = x(Date.parse(mv.date)), py = y(mv.value), r = narrow ? 4 : 5.5;
    if (mv.kind === "drafted") svg.append(svgEl("polygon", { points: `${px},${py - r - 1} ${px + r + 1},${py} ${px},${py + r + 1} ${px - r - 1},${py}`, fill: "var(--panel)", stroke: "var(--text-2)", "stroke-width": 2 }));
    else if (mv.kind === "traded") svg.append(svgEl("circle", { cx: px, cy: py, r, fill: "var(--panel)", stroke: "var(--text-2)", "stroke-width": 2 }));
    else if (mv.kind === "dropped") svg.append(svgEl("circle", { cx: px, cy: py, r: r - 1, fill: "var(--panel)", stroke: "var(--chart-muted)", "stroke-width": 2 }));
    else svg.append(svgEl("circle", { cx: px, cy: py, r: r - 0.5, fill: M.colors[mv.to] || "var(--chart-muted)", stroke: "var(--panel)", "stroke-width": 2 }));
    if (narrow) return;
    let by = py - 18, down = false;
    for (let k = 0; k < 8 && !free({ x0: px - 9, x1: px + 9, y0: by - 9, y1: by + 9 }); k++) {
      by += down ? 18 : -18;
      if (by < m.t + 9 && !down) { down = true; by = py + 18; }
    }
    boxes.push({ x0: px - 9, x1: px + 9, y0: by - 9, y1: by + 9 });
    svg.append(svgEl("circle", { cx: px, cy: by, r: 8.5, fill: "var(--text-2)" }));
    text(px, by + 3.5, String(i + 1), { "text-anchor": "middle", "font-size": 10, "font-weight": 700, fill: "var(--panel)" });
    const lab = `${(MOVE[mv.kind] || [mv.kind])[0]} · ${fmt(mv.value)}`, w = lab.length * 6.3;
    const right = { x0: px + 11, x1: px + 13 + w, y0: by - 8, y1: by + 8 }, left = { x0: px - 13 - w, x1: px - 11, y0: by - 8, y1: by + 8 };
    const ax = Math.min(Math.max(m.l, px - w / 2), W - 4 - w), above = { x0: ax, x1: ax + w, y0: by - 26, y1: by - 10 };
    const side = !roomy(i) ? null : [right, left, above].find(b => b.x0 >= 4 && b.x1 <= W - 4 && b.y0 >= 0 && free(b, line));
    if (side) {
      boxes.push(side);
      if (side === above) text(ax, by - 14, lab, { "font-size": 12, fill: "var(--text)" });
      else text(side === right ? px + 12 : px - 12, by + 4, lab, { "text-anchor": side === right ? "start" : "end", "font-size": 12, fill: "var(--text)" });
    }
  });
  // Today.
  if (J.value_now != null) {
    const px = x(now), py = y(J.value_now), cur = stintAt(now);
    svg.append(svgEl("circle", { cx: px, cy: py, r: narrow ? 4.5 : 6, fill: cur && cur.manager ? cur.color : "var(--chart-muted)", stroke: "var(--panel)", "stroke-width": 2 }));
    if (narrow) text(px + 7, py + 4, fmt(J.value_now), { "font-weight": 700, fill: "var(--text)" });
    else { text(px + 10, py - 2, "Now", { "font-weight": 700, "font-size": 12, fill: "var(--text)" }); text(px + 10, py + 12, fmt(J.value_now), { "font-size": 12, fill: "var(--text)" }); }
  }

  // Hover: a crosshair on the nearest point, with who had him then and any move that day.
  const cross = svgEl("line", { y1: m.t, y2: m.t + ih, stroke: "var(--chart-muted)", "stroke-width": 1, visibility: "hidden" });
  const dot = svgEl("circle", { r: 4, stroke: "var(--panel)", "stroke-width": 2, visibility: "hidden" });
  const hit = svgEl("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent", tabindex: 0, class: "hit",
    "aria-label": "His value by date; use the left and right arrow keys to move between dates" });
  svg.append(cross, dot, hit);
  host.append(svg);
  const tip = document.createElement("div"); tip.className = "viz-tip"; tip.hidden = true; host.append(tip);
  let cur = -1;
  const show = i => {
    cur = i;
    const p = pts[i], px = x(p.t), s = stintAt(p.t);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    dot.setAttribute("cx", px); dot.setAttribute("cy", y(p.v)); dot.setAttribute("fill", s ? s.color : "var(--chart-muted)"); dot.setAttribute("visibility", "visible");
    tipRows(tip, dateLabel(p.date), [{ color: s ? s.color : "var(--chart-muted)", value: fmt(p.v), label: s && s.manager ? s.manager : "Free agent", hl: true },
      ...J.moves.filter(mv => mv.date === p.date).map(mv => ({ color: "transparent", value: "", label: moveTitle(mv) }))]);
    placeTip(tip, host, px, y(p.v));
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true; };
  hit.addEventListener("pointermove", ev => {
    const t = t0 + (ev.clientX - svg.getBoundingClientRect().left - m.l) / iw * (t1 - t0);
    let best = 0; pts.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(pts[best].t - t)) best = i; });
    show(best);
  });
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("blur", hide);
  hit.addEventListener("focus", () => show(cur < 0 ? pts.length - 1 : cur));
  hit.addEventListener("keydown", ev => {
    if (ev.key === "ArrowLeft") { show(Math.max(0, cur - 1)); ev.preventDefault(); }
    if (ev.key === "ArrowRight") { show(Math.min(pts.length - 1, cur + 1)); ev.preventDefault(); }
  });
  return true;
}
async function loadPlayerHistory(P) {
  let J;
  try { J = await api(`/api/player/${encodeURIComponent(P.player.id)}/history`); }
  catch (e) { const h = $("#pl-moves"); if (h) h.innerHTML = `<h2>History in this league</h2><div class="warnbox">${esc(e.message)}</div>`; return null; }
  const host = $("#pl-moves");
  if (!host) return null;
  const head = `<h2>${hint("History in this league", HELP.playerMoves)}</h2>`;
  if (!J.moves.length) {
    host.innerHTML = head + `<p class="muted">No moves in this league's history${J.now ? `. He's been on ${esc(J.now)}'s roster since before it starts` : ""}.</p>`;
    return null;
  }
  const M = journeyModel(J), last = M.stints[M.stints.length - 1];
  const mine = mv => J.me && (mv.to_uid === J.me || mv.from_uid === J.me);
  const you = ' <span class="badge w-middle">you</span>';
  const change = (a, b) => { if (!a || b == null) return ""; const p = Math.round((b / a - 1) * 100); return p ? `<span class="${signCls(p)}">${p > 0 ? "+" : ""}${p}%</span>` : ""; };
  const nowColor = last && last.manager ? last.color : "var(--chart-muted)";
  const nowText = J.now ? `On <a href="#/team/${J.now_roster}">${esc(J.now)}</a>` : "Free agent";
  const since = last && last.value_in && J.value_now != null
    ? `${J.value_now >= last.value_in ? "Up" : "Down"} ${Math.abs(Math.round((J.value_now / last.value_in - 1) * 100))}% since ${last.manager ? `${esc(last.manager)} got him` : "he was dropped"}.` : "";
  // Who had him, and for how long in all.
  const held = {};
  for (const s of M.stints) if (s.manager) held[s.manager] = (held[s.manager] || 0) + (s.days || 0);
  const legend = `<div class="legend jr-legend">${Object.entries(M.colors).map(([mgr, c]) => {
    const isMe = M.stints.some(s => s.manager === mgr && s.mine);
    return `<span><i class="rk" style="background:${c}"></i>${esc(mgr)}${isMe ? you : ""} <span class="muted">· ${spanText(held[mgr])}</span></span>`;
  }).join("")}${M.stints.some(s => !s.manager) ? '<span><i class="lk jr-fa"></i>Free agent</span>' : ""}</div>`;
  // Wide screens: a card per move, numbered as on the chart.
  const cards = J.moves.map((mv, i) => {
    const [label, cls] = MOVE[mv.kind] || [mv.kind, "res-even"];
    return `<div class="jr-move${mine(mv) ? " mine" : ""}"><div class="jr-head"><span class="jr-num">${i + 1}</span><span class="badge ${cls}">${label}</span>
        <span class="muted small">${esc(dateLabel(mv.date))}${mv.week ? ` · wk ${mv.week}` : ""}</span></div>
      <div><b>${esc(moveTitle(mv))}</b></div>${moveDetails(mv).map(l => `<div class="small">${l}</div>`).join("")}
      ${mv.value != null ? `<div class="muted small">Value ${fmt(mv.value)}</div>` : ""}</div>`;
  }).join("") + `<div class="jr-move jr-now"><div class="jr-head"><span class="jr-dot" style="background:${nowColor}"></span><b>Now</b></div>
      <div>${nowText}</div>${since ? `<div class="small">${since}</div>` : ""}${J.value_now != null ? `<div class="muted small">Value ${fmt(J.value_now)}</div>` : ""}</div>`;
  // Phones: the moves down a rail, with each stretch between them in the color of who had him.
  const stintRow = s => `<li class="jr-stint${s.mine ? " mine" : ""}"><span class="jr-mark"><b class="${s.manager ? "" : "jr-fa"}"${s.manager ? ` style="background:${s.color}"` : ""}></b></span>
    <div class="jr-body"><b>${s.manager ? esc(s.manager) : "Free agent"}</b>${s.mine ? you : ""} · ${s.days != null ? spanText(s.days) + (s.end ? "" : " so far") : "from before the league's history"}
      ${s.value_in && s.value_out != null ? `<div class="small">${fmt(s.value_in)} → ${fmt(s.value_out)} ${change(s.value_in, s.value_out)}</div>` : ""}</div></li>`;
  const markCls = mv => mv.kind === "drafted" ? "draft" : mv.kind === "traded" ? "trade" : mv.kind === "dropped" ? "drop" : "in";
  const eventRow = mv => `<li class="jr-event${mine(mv) ? " mine" : ""}"><span class="jr-mark"><i class="${markCls(mv)}"${markCls(mv) === "in" ? ` style="background:${M.colors[mv.to] || "var(--chart-muted)"}"` : ""}></i></span>
    <div class="jr-body"><b>${esc(moveTitle(mv))}</b> <span class="muted">· ${esc(dateLabel(mv.date))}</span>${moveDetails(mv).map(l => `<div class="small">${l}</div>`).join("")}
      ${mv.value != null ? `<div class="muted small">Value ${fmt(mv.value)}</div>` : ""}</div></li>`;
  const rail = [];
  let si = 0;
  if (M.stints[0] && M.stints[0].start == null) rail.push(stintRow(M.stints[si++]));
  for (const mv of J.moves) {
    rail.push(eventRow(mv));
    if ((mv.kind === "dropped" || mv.to) && M.stints[si]) rail.push(stintRow(M.stints[si++]));
  }
  rail.push(`<li class="jr-event"><span class="jr-mark"><i class="now" style="background:${nowColor}"></i></span>
    <div class="jr-body"><b>Now</b> · ${nowText}${J.value_now != null ? `<div class="muted small">Value ${fmt(J.value_now)}</div>` : ""}</div></li>`);
  const path = ` · ${J.managers.length === 1 ? "one manager" : `${J.managers.length} managers`}: ${J.managers.map(esc).join(" → ")}`;
  host.innerHTML = `${head}<p class="muted small">${J.moves.length} move${J.moves.length === 1 ? "" : "s"}${J.managers.length ? path : ""}</p>
    ${legend}<div id="jr-chart" class="jr-chart"></div>
    <div class="jr-moves">${cards}</div>
    <ol class="jr-rail">${rail.join("")}</ol>`;
  const h = host.querySelector("#jr-chart");
  const draw = () => { if (h.isConnected && !journeyChart(h, J, { dates: P.dates, values: P.history }, M, P.player.name)) h.remove(); };
  draw();
  return draw;
}
HELP.playerMoves = "Every move he's made in this league, across every season (and linked older leagues): drafted, traded (with the rest of the deal), claimed off waivers, picked up as a free agent, dropped. The line is his weekly DynastyProcess value on the app's scale, shaded and colored by who had him (dashed while he was a free agent, dotted where the weekly values have a gap); hover it for the date and who had him. Each move is numbered on the line and in the cards below. Managers are whoever ran each team at the time. Your moves are highlighted.";
const GAME_STATUS = { bye: "Bye", out: "Didn't play", no_team: "No team" };
async function loadPlayerStats(pid) {
  let S;
  try { S = await api(`/api/player/${encodeURIComponent(pid)}/stats`); }
  catch (e) { const h = $("#pl-stats"); if (h) h.innerHTML = `<h2>Season stats</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  const host = $("#pl-stats");
  if (!host) return;
  if (!S.games) { host.innerHTML = `<h2>${S.season} season</h2><p class="muted">No weekly stats for this player.</p>`; return; }
  const rk = n => n ? `${S.pos}${n}` : "–";
  const opp = g => g.opp ? `vs ${esc(g.opp)}` : "";
  const per = S.per_game, perTxt = [per.pass_att && `${per.pass_att} att, ${per.pass_yd || 0} pass yds`, per.rush_att && `${per.rush_att} car, ${per.rush_yd || 0} rush yds`,
    per.rec_tgt && `${per.rec_tgt} tgt, ${per.rec || 0} rec, ${per.rec_yd || 0} rec yds`].filter(Boolean).join(" · ");
  host.innerHTML = `<h2>${S.season} season <span class="muted small">through week ${S.weeks}</span></h2>
    <div class="tiles">
      <div class="tile"><div class="k">${hint("Fantasy points", HELP.posRank)}</div><div class="v">${S.pts.toFixed(1)}</div><div class="d muted">${rk(S.pts_rank)} · ${S.gp} game${S.gp === 1 ? "" : "s"}</div></div>
      <div class="tile"><div class="k">Per game</div><div class="v">${S.ppg != null ? S.ppg.toFixed(1) : "–"}</div><div class="d muted">${S.ppg_rank ? rk(S.ppg_rank) : `needs ${S.min_games}+ games to rank`}</div></div>
      <div class="tile"><div class="k">${hint("Top-12 weeks", HELP.weekRank)}</div><div class="v">${S.top12}</div><div class="d muted">top 24: ${S.top24} of ${S.gp}</div></div>
      ${S.snap_pct != null ? `<div class="tile"><div class="k">Snap share</div><div class="v">${S.snap_pct}%</div><div class="d muted">of team offensive snaps</div></div>` : ""}
      ${S.n_proj ? `<div class="tile"><div class="k">Beat projection</div><div class="v">${S.beat_proj} of ${S.n_proj}</div><div class="d muted">Sleeper's weekly projection</div></div>` : ""}
    </div>
    ${S.line ? `<p class="small" style="margin-top:10px"><b>Season:</b> ${esc(S.line)}${perTxt ? `<br><b>Per game:</b> ${perTxt}` : ""}</p>` : ""}
    <h3>Game log</h3>
    <div class="scroll"><table data-nosort><thead><tr><th class="num">Wk</th><th>Opp</th><th class="num">Pts</th><th class="num">Proj</th><th class="num">${hint("Finish", HELP.weekRank)}</th><th class="num">Snaps</th><th>Box score</th></tr></thead>
      <tbody>${S.games.map(g => g.status === "played" ? `<tr><td class="num">${g.week}</td><td class="small">${opp(g)}</td>
        <td class="num"><b>${g.pts.toFixed(1)}</b></td><td class="num muted">${g.proj != null ? g.proj.toFixed(1) : "–"}</td>
        <td class="num ${g.rank <= 12 ? "delta-pos" : g.rank > 36 ? "muted" : ""}">${rk(g.rank)}</td><td class="num">${g.snap_pct != null ? g.snap_pct + "%" : "–"}</td>
        <td class="small">${esc(g.line || "")}</td></tr>`
        : `<tr class="muted"><td class="num">${g.week}</td><td class="small">${opp(g)}</td><td colspan="5" class="small">${GAME_STATUS[g.status]}</td></tr>`).reverse().join("")}</tbody></table></div>
    <p class="muted small">Sleeper box scores and projections, scored with your league's settings. Most recent week first.</p>`;
}

// ---------------------------------------------------------------- deadline, buy low, timeline, league prices
const cachedApi = (key, url) => (state.cache[key] ||= api(url).catch(e => { delete state.cache[key]; throw e; }));
const shortDate = d => { const x = new Date(d + "T00:00"); return `${MONTHS[x.getMonth()]} ${x.getDate()}`; };
Object.assign(HELP, {
  sellScore: "Buyer premium plus half the value he's expected to lose over the next year, in value points. Higher = more reason to sell now.",
  premium: "How much more the buyer's team values him than yours does (team context: their window, needs and trade tendencies).",
  ask: "The best package of theirs that works for both sides: you gain at least 3% in team-context value, they'd accept about 45%+ of the time, and (when possible) it doesn't weaken their lineup for the rest of the season.",
  dropPct: "Today's DynastyProcess value vs. his highest value in the last 4 months.",
  roleShare: "Share of his team's opportunities at his position (targets and carries; pass attempts and runs for QBs) over his last 3 games vs. the season.",
  strength: "Expected points per week of each team's best starting lineup that year, if nobody trades. Each player's projected dynasty value that year (along the age curves) becomes points the way it does for players at his position, value and age this season, in this league's scoring; Now uses redraft values. Weeks a player doesn't play count as 0, so backups project near 0. Picks become rookies after their draft, at whichever position helps that lineup most. Bench depth counts too: in the weeks a starter misses (byes, injuries), the best bench player who fits that slot plays, or a waiver pickup.",
  priceIndex: "How much more (or less) market value managers got back when they traded this kind of asset away, at trade-day values. Positive = this league pays above market for it.",
  pickIndex: "A pick's value that month compared with its own average over its last 11 months before the draft, averaged over past draft classes. Values are what the pick would buy in players.",
});

async function viewDeadline() {
  const D = await cachedApi("deadline", "/api/deadline");
  setTimeout(() => { loadChecks("sell"); loadSeasonal(); }, 0);
  const dl = D.deadline;
  const when = !dl.week ? "Your league has no trade deadline set."
    : dl.weeks_left == null ? `Trade deadline: week ${dl.week}.`
    : dl.weeks_left < 0 ? `The week ${dl.week} trade deadline has passed, so this list is for the offseason market.`
    : `Trade deadline: week ${dl.week}${dl.dates ? ` (${shortDate(dl.dates[0])}–${shortDate(dl.dates[1])})` : ""}, ${dl.weeks_left === 0 ? "this week" : `${dl.weeks_left} week${dl.weeks_left === 1 ? "" : "s"} away`}.`;
  const ask = (r, b) => {
    const x = (b.asks || [])[0];
    if (!x) return '<span class="muted small">No package found that works for both sides.</span>';
    const deal = { b: b.roster_id, aGives: [{ kind: "player", id: r.id }], bGives: x.get.map(g => ({ kind: g.kind, id: g.id })) };
    return `${x.get.map(g => `${g.kind === "player" ? posBadge(g.pos) + " " : ""}${pName(g)} <span class="muted small">${fmt(g.value)}</span>`).join("<br>")}
      <div class="small muted">you ${pct(x.gain_pct, 0)} · they accept ~${x.acceptance}%${x.their_weekly != null ? ` · their lineup <span class="${x.their_weekly < -0.5 ? "delta-neg" : x.their_weekly > 0.5 ? "delta-pos" : ""}">${x.their_weekly > 0 ? "+" : ""}${x.their_weekly} pts/week</span>` : ""}</div>
      ${x.their_weekly != null && x.their_weekly < -0.5 ? '<div class="small delta-neg">Weakens their lineup this season: a contender is unlikely to take it at the deadline.</div>' : ""}
      <button class="small" onclick='openInEvaluator(${JSON.stringify(deal)})'>Open in evaluator</button>`;
  };
  return `<div class="card"><h1>Deadline sell list</h1>
    <p class="muted">${when} Contenders pay the most for win-now help before the deadline. After it, these players are worth what the offseason market says, a year older.
      Buyers are teams with a ${D.buyer_odds}%+ chance to make the playoffs. Ranked by ${hint("sell score", HELP.sellScore)}.</p>
    <div class="tiles">
      <div class="tile"><div class="k">Weeks to the deadline</div><div class="v">${dl.weeks_left == null ? "–" : Math.max(0, dl.weeks_left)}</div><div class="d muted">${dl.week ? `week ${dl.week}` : "no deadline"}</div></div>
      <div class="tile"><div class="k">Buyers</div><div class="v">${D.buyers.length}</div><div class="d muted">teams ${D.buyer_odds}%+ to make the playoffs</div></div>
      <div class="tile"><div class="k">Players worth selling</div><div class="v">${D.players.length}</div><div class="d muted">${D.players.length ? esc(D.players[0].name) + " first" : "none right now"}</div></div>
    </div>
    ${D.buyers.length ? `<h3>Buyers</h3><div class="row">${D.buyers.map(b => `<span class="badge tag">${esc(b.manager)} · ${b.playoff_pct.toFixed(0)}%${b.needs.length ? " · needs " + b.needs.join(", ") : ""}</span>`).join(" ")}</div>` : ""}
  </div>
  ${D.players.map(r => `<div class="card" data-chip="${esc(r.name)}">
    <div class="row spread"><div><h2>${posBadge(r.pos)} ${playerLink(r.id, r.name)} ${verdictBadge(r.verdict ? { verdict: r.verdict } : null)}</h2>
      <div class="muted small">${r.age ? r.age + "y · " : ""}${esc(r.nfl_team || "")}${r.injury ? ` · <span class="delta-neg">${esc(r.injury)}</span>` : ""}</div></div>
      <div class="row">
        <div class="stat"><div class="k">Value</div><div class="v">${fmt(r.value)}</div></div>
        <div class="stat"><div class="k">Win-now</div><div class="v">${fmt(r.redraft)}</div></div>
        <div class="stat"><div class="k">${hint("Expected in a year", HELP.likelyValue)}</div><div class="v">${fmt(r.expected_next_year)}</div></div>
        <div class="stat"><div class="k">${hint("Sell score", HELP.sellScore)}</div><div class="v">${fmt(r.score)}</div></div>
      </div></div>
    <ul class="notes">${r.reasons.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
    <div class="scroll"><table data-nosort><thead><tr><th>Buyer</th><th class="num">Playoff odds</th><th class="num">${hint("Values him at", HELP.premium)}</th><th>${hint("What to ask for", HELP.ask)}</th></tr></thead>
      <tbody>${r.buyers.filter(b => b.asks).map(b => `<tr><td><a href="#/team/${b.roster_id}">${esc(b.manager)}</a>${b.need >= 0.5 ? ` <span class="badge tag">needs ${r.pos}</span>` : ""}</td>
        <td class="num">${b.playoff_pct.toFixed(0)}%</td>
        <td class="num">${fmt(b.their_value)} <span class="small ${signCls(b.premium)}">${b.premium > 0 ? "+" : ""}${fmt(b.premium)}</span></td>
        <td>${b.asks ? ask(r, b) : '<span class="muted small">–</span>'}</td></tr>`).join("")}</tbody></table></div>
  </div>`).join("") || `<div class="card"><p class="muted">Nobody on your roster is worth more to a likely playoff team than to you, and nobody is aging out fast. Nothing to sell for deadline reasons.</p></div>`}
  <div class="card" id="dl-season"><h2>When players are worth the most</h2><p class="muted small">Loading…</p></div>
  <div class="card" id="dl-check"><h2>How reliable are the sell verdicts?</h2><p class="muted small">Loading…</p></div>`;
}

async function viewBuyLow() {
  const B = await cachedApi("buylow", "/api/buylow");
  setTimeout(() => loadChecks("buy"), 0);
  const others = B.players.filter(r => r.owner_rid != null && !r.mine), mine = B.players.filter(r => r.mine), fa = B.players.filter(r => r.owner_rid == null);
  const kind = { injury: ["Injury dip", "acc-Possible"], slump: ["Slump", "res-even"], dip: ["Price dip", "res-even"] };
  const table = (rows, action) => `<div class="scroll"><table><thead><tr><th>Player</th><th class="num">Value</th><th class="num">${hint("Drop", HELP.dropPct)}</th>
      <th class="num">${hint("Role", HELP.roleShare)}</th><th>4 months</th><th>Why</th><th></th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><b>${posBadge(r.pos)} ${playerLink(r.id, r.name)}</b><div class="muted small">${r.age ? r.age + "y · " : ""}${esc(r.nfl_team || "")}${r.owner ? " · " + esc(r.owner) : ""}</div>
        <span class="badge ${kind[r.kind][1]}">${kind[r.kind][0]}</span></td>
      <td class="num">${fmt(r.value)}</td>
      <td class="num" data-sort="${r.drop_pct}"><b class="delta-neg">−${r.drop_pct.toFixed(0)}%</b><div class="muted small">${fmt(r.high)} → ${fmt(r.now_dp)}</div></td>
      <td class="num" data-sort="${r.share_l3}">${Math.round(r.share_l3 * 100)}%<div class="muted small">season ${Math.round(r.share * 100)}%</div></td>
      <td>${sparkline(r.spark)}</td>
      <td class="small"><ul class="notes" style="margin:0">${r.reasons.slice(1).map(x => `<li>${esc(x)}</li>`).join("")}</ul></td>
      <td>${action(r)}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">None right now.</td></tr>`}</tbody></table></div>`;
  return `<div class="card"><h1>Buy low</h1>
    <p class="muted">Players whose market value has dropped at least ${B.min_drop_pct}% from their high in the last 4 months while their role hasn't: a few quiet games, a minor injury or a crowded headline.
      Those are the cheapest times to buy, and the worst times to sell your own. Injury dips are labeled; judge how serious the injury is. Players whose age says "sell" are left out. Values as of ${esc(B.as_of || "–")}.</p>
    <div class="tiles">
      <div class="tile"><div class="k">On other teams</div><div class="v">${others.length}</div><div class="d muted">trade targets</div></div>
      <div class="tile"><div class="k">On your roster</div><div class="v">${mine.length}</div><div class="d muted">don't sell these low</div></div>
      <div class="tile"><div class="k">Free agents</div><div class="v">${fa.length}</div><div class="d muted">see Free agents</div></div>
    </div></div>
  <div class="card"><h2>Trade targets</h2>${table(others, r => `<button onclick='openInEvaluator(${JSON.stringify({ b: r.owner_rid, aGives: [], bGives: [{ kind: "player", id: r.id }] })})'>Trade for</button>`)}</div>
  ${mine.length ? `<div class="card"><h2>Yours: hold, don't sell low</h2>${table(mine, () => "")}</div>` : ""}
  ${fa.length ? `<div class="card"><h2>Free agents</h2>${table(fa, () => `<a href="#/pickups">Free agents →</a>`)}</div>` : ""}
  <div class="card" id="bl-check"><h2>Does buying the dip work?</h2><p class="muted small">Loading…</p></div>`;
}

async function viewFuture() {
  const F = await cachedApi("future", "/api/future");
  const me = F.teams.find(t => t.is_me), S = F.me;
  setTimeout(() => {
    drawFuture(F);
    // Default target: the later year where you're closest to (or furthest above) the playoff line.
    const best = S ? F.years.slice(1).reduce((b, y, i) => (S.gap[i + 1] > S.gap[b + 1] ? i : b), 0) : 0;
    if (!STATIC) loadTarget(F, state.targetYear || F.years[best + 1]);  // your trades: not in a shared snapshot
  }, 0);
  const n = F.years.length, y2 = Math.min(2, n - 1);
  let headline = "";
  if (S) {
    let closest = 1;
    for (let i = 1; i < n; i++) if (S.gap[i] > S.gap[closest]) closest = i;
    headline = S.first_playoff_year === "Now" ? "Your lineup is already above the playoff line."
      : S.first_playoff_year ? `If nothing changes, you reach the playoff line in <b>${esc(S.first_playoff_year)}</b>.`
      : `If nothing changes, you don't reach the playoff line within ${n - 1} years. Closest: <b>${esc(F.years[closest])}</b>, ${ppw(-S.gap[closest])} points a week short.`;
  }
  return `<div class="card"><h1>Rebuild timeline</h1>
    <p class="muted">Every team's projected ${hint("lineup strength", HELP.strength)} and ${hint("playoff odds", HELP.planOdds)} over the next ${n - 1} years if nobody trades, in expected points a week. Players follow the age curves (expected value, including falling out of the league), and each value becomes points the way it does for players at that position, value and age this season. A backup projects near 0, so a team needs real starters, two QBs in superflex.
      Draft picks become rookies after their draft. The playoff line is the ${F.playoff_teams}th-best team that year. Treat ranks as a guide to who will be good when, not as exact standings.</p>
    ${S ? `<p>${headline}</p><div class="tiles">${F.years.map((y, i) => `<div class="tile ${me.rank[i] <= F.playoff_teams ? "mine" : ""}"><div class="k">${esc(y)}</div><div class="v">#${me.rank[i]}</div>
      <div class="d muted">${S.gap[i] >= 0 ? `${ppw(S.gap[i])} pts above` : `${ppw(-S.gap[i])} pts below`} the playoff line</div>
      ${me.odds && me.odds[i] != null ? `<div class="d muted">${oddsPct(me.odds[i])} playoff odds</div>` : ""}</div>`).join("")}</div>` : ""}
  </div>
  <div class="card live-only" id="fu-target"></div>
  <div class="card"><h2>Points a week by year</h2><div id="fu-legend"></div><div id="fu-line"></div><p class="muted small">Highlighted: you, the playoff line, and the teams projected on top in ${esc(F.years[y2])}.</p></div>
  <div class="card"><h2>All teams</h2><div class="scroll"><table>
    <thead><tr><th>Team</th>${F.years.map(y => `<th class="num">${esc(y)}</th>`).join("")}<th class="num">Franchise value ${esc(F.years[y2])}</th></tr></thead>
    <tbody>${F.teams.map(t => `<tr class="${t.is_me ? "me" : ""}"><td><b>${esc(t.manager)}</b> ${windowBadge(t.window)}</td>
      ${t.strength.map((v, i) => `<td class="num" data-sort="${-t.rank[i]}"><b>#${t.rank[i]}</b> <span class="muted small">${compact(v)}</span>${t.odds && t.odds[i] != null ? `<div class="muted small">${oddsPct(t.odds[i])} odds</div>` : ""}</td>`).join("")}
      <td class="num">${compact(t.franchise[y2])}</td></tr>`).join("")}</tbody></table></div></div>
  ${me ? `<div class="grid g2">
    <div class="card"><h2>Your core in ${esc(F.years[y2])}</h2><table data-nosort><thead><tr><th>Player</th>${F.years.map(y => `<th class="num">${esc(y)}</th>`).join("")}</tr></thead>
      <tbody>${me.core.map(c => `<tr><td>${posBadge(c.pos)} ${playerLink(c.id, c.name)} <span class="muted small">${c.age ?? ""}</span></td>${c.path.map((v, i) => `<td class="num">${fmt(v)}${c.pts ? `<div class="muted small">${ppw(c.pts[i])} pts</div>` : ""}</td>`).join("")}</tr>`).join("")}</tbody></table>
      <p class="muted small">Projected dynasty value, and below it ${hint("points a week", HELP.ppw)}.</p></div>
    <div class="card"><h2>Your picks</h2><table data-nosort><thead><tr><th>Pick</th>${F.years.map(y => `<th class="num">${esc(y)}</th>`).join("")}</tr></thead>
      <tbody>${me.picks.map(p => `<tr><td>${esc(p.name)}</td>${p.path.map(v => `<td class="num">${fmt(v)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${n + 1}" class="muted">No picks.</td></tr>`}</tbody></table>
      <p class="muted small">A pick keeps its value until its draft, then ages like a typical rookie.</p></div>
  </div>` : ""}`;
}
function drawFuture(F) {
  const host = $("#fu-line");
  if (!host) return;
  const today = new Date();
  const dates = F.years.map((_, i) => new Date(today.getFullYear() + i, today.getMonth(), today.getDate()).toISOString().slice(0, 10));
  const y2 = Math.min(2, F.years.length - 1);
  const top = [...F.teams].sort((a, b) => a.rank[y2] - b.rank[y2]).filter(t => !t.is_me).slice(0, 2).map(t => t.roster_id);
  let k = 1;
  const series = F.teams.map(t => {
    const hl = t.is_me || top.includes(t.roster_id);
    return { id: t.roster_id, label: t.manager + (t.is_me ? " (you)" : ""), values: t.strength, highlight: hl, color: hl ? `var(--series-${t.is_me ? 1 : ++k})` : undefined };
  });
  series.push({ id: "line", label: "Playoff line", values: F.playoff_line, highlight: true, color: "var(--series-4)" });
  $("#fu-legend").innerHTML = legendHTML([...series.filter(s => s.highlight).map(s => ({ label: s.label, color: s.color })), { label: "Other teams", color: "var(--context-line)" }]);
  const markers = dates.map((d, i) => ({ date: d, label: F.years[i] }));
  const draw = () => lineChart(host, { dates, series, markers, hideMonths: true, format: compact, height: 300, title: "Projected points a week" });
  draw();
  onResize(draw);
}

async function viewPrices() {
  const M = await cachedApi("prices", "/api/league-prices");
  setTimeout(() => { drawPrices(M); loadCalculators(); }, 0);
  const VERD = { over: ["Pays above market", "Sell these here; they're pricey to buy."], under: ["Pays below market", "Buy these here; selling them gets less."], market: ["About market", ""] };
  return `<div class="card"><h1>League prices</h1>
    <p class="muted">How this league has priced assets in its ${M.trades} completed trades${M.since ? ` since ${esc(M.since)}` : ""}, compared with the market on each trade day.
      A ${hint("price index", HELP.priceIndex)} of +15% for 1sts means managers who traded a 1st away got 15% more market value back than they gave: this league pays extra for 1sts.
      Small samples are pulled toward 0%, so with few trades most kinds read close to market. ${M.pick_history ? "Picks are valued with DynastyProcess's pick rankings from the week of the trade." : "Pick history was unavailable, so picks use today's values."}</p></div>
  ${M.groups.map((g, gi) => `<div class="card"><h2>By ${g.title.toLowerCase()}</h2><div id="pr-chart-${gi}"></div>
    <div class="scroll"><table data-nosort><thead><tr><th>Kind</th><th class="num">${hint("Price index", HELP.priceIndex)}</th><th class="num">Trades</th><th>Reading</th><th>Biggest examples</th></tr></thead>
      <tbody>${g.rows.map(r => `<tr><td><b>${esc(r.label)}</b></td><td class="num">${pct(r.pct, 0)}</td><td class="num">${r.n}</td>
        <td>${VERD[r.verdict][0]}${VERD[r.verdict][1] ? `<div class="muted small">${VERD[r.verdict][1]}</div>` : ""}${r.n < 4 ? '<div class="muted small">Too few trades to say.</div>' : ""}</td>
        <td class="small">${r.examples.length ? `<details><summary>${r.examples.length} trade${r.examples.length === 1 ? "" : "s"}</summary>${r.examples.map(x => `<div style="margin:4px 0"><b>${esc(x.date)}</b> ${esc(x.manager)} sent ${esc(x.sent)}<br>for ${esc(x.recv)} <span class="${signCls(x.pct)}">(${pct(x.pct, 0)})</span></div>`).join("")}</details>` : ""}</td></tr>`).join("")}</tbody></table></div>
  </div>`).join("")}
  <div class="card" id="pr-calc"><h2>Which calculator each manager trusts</h2><p class="muted">Loading KeepTradeCut history… The first time, this downloads each traded player's KTC page and can take a minute.</p></div>`;
}
const PRICE_SHORT = { QB: "QB", RB: "RB", WR: "WR", TE: "TE", R1: "1st", R2: "2nd", R3: "3rd+", young: "≤24", prime: "25–27", vet: "28+" };
function drawPrices(M) {
  const draws = M.groups.map((g, gi) => () => {
    const host = $(`#pr-chart-${gi}`);
    if (!host) return;
    divergingColumns(host, { height: 200, xLabel: g.title, title: `League price index by ${g.title.toLowerCase()}`,
      items: g.rows.map(r => ({ label: PRICE_SHORT[r.key], value: r.pct,
        tip: [{ color: r.pct >= 0 ? "var(--div-s2)" : "var(--div-n2)", value: pct(r.pct, 0), label: `${r.label} · ${r.n} trades` }] })) });
  });
  draws.forEach(f => f());
  onResize(...draws);
}

// "When to sell picks" card on the Upcoming draft page.
async function loadPickTiming(draws) {
  const host = $("#dp-timing");
  if (!host) return;
  let T;
  try { T = await cachedApi("picktiming", "/api/pick-timing"); }
  catch (e) { host.innerHTML = `<h2>When to sell picks</h2><div class="warnbox">Couldn't load pick history: ${esc(e.message)}</div>`; return; }
  if (!$("#dp-timing")) return;
  const tracks = T.tracks.filter(t => t.months.some(m => m.index));
  if (!tracks.length) { host.innerHTML = `<h2>When to sell picks</h2><p class="muted">Not enough pick history yet.</p>`; return; }
  const sel = Math.min(state.pickTrack ?? 0, tracks.length - 1);
  const t = tracks[sel], o = t.outlook;
  host.innerHTML = `<div class="row spread"><h2>When to sell picks</h2>
      <select id="dp-track" aria-label="Pick">${tracks.map((x, i) => `<option value="${i}" ${i === sel ? "selected" : ""}>${esc(x.label)}</option>`).join("")}</select></div>
    <p class="muted small">Typical value of next year's picks by month, vs. each draft class's own average (${t.classes.join(", ")} classes; DynastyProcess pick rankings since ${esc(T.since || "")}, turned into what the pick would buy in players).
      ${hint("How it's measured", HELP.pickIndex)}</p>
    <div id="dp-timing-chart"></div>
    ${o ? `<p>For ${/^e/i.test(t.label) ? "an" : "a"} ${esc(t.label.toLowerCase())}, the typical high point from here is <b>${o.best}</b> (${pct(o.best_pct, 0)} vs. ${o.now}).
      ${o.worst === o.now ? `${o.now} is already the typical low point, so selling now means selling near the bottom.` : `The low point ahead is ${o.worst} (${pct(o.worst_pct, 0)}).`}${o.draft_pct != null ? ` Holding to April: ${pct(o.draft_pct, 0)}.` : ""}</p>` : ""}
    <table data-nosort><thead><tr><th>Pick</th><th class="num">Typical best month</th><th class="num">${T.month} → best month</th><th class="num">${T.month} → April</th></tr></thead>
      <tbody>${tracks.map(x => x.outlook ? `<tr><td>${esc(x.label)}</td><td class="num">${x.outlook.best}</td><td class="num">${pct(x.outlook.best_pct, 0)}</td>
        <td class="num">${x.outlook.draft_pct == null ? "–" : pct(x.outlook.draft_pct, 0)}</td></tr>` : "").join("")}</tbody></table>
    <p class="muted small">February is missing: DynastyProcess's pick rankings are off-scale for a few weeks most Februaries, so those snapshots are skipped.</p>`;
  $("#dp-track").onchange = e => { state.pickTrack = +e.target.value; loadPickTiming(draws); };
  const draw = () => {
    const ch = $("#dp-timing-chart");
    if (!ch) return;
    divergingColumns(ch, { height: 200, xLabel: "Month", title: `${t.label} value by month`,
      items: t.months.map(m => ({ label: m.label, value: m.index ? (m.index - 1) * 100 : 0, highlight: m.label === T.month,
        tip: [{ color: (m.index || 1) >= 1 ? "var(--div-s2)" : "var(--div-n2)", value: m.index ? pct((m.index - 1) * 100, 0) : "no data", label: `vs. average · ${m.n} classes` }] })) });
  };
  draw();
  onResize(...draws, draw);
}

// Counter-offer section under the evaluator.
async function runCounter() {
  const tr = state.trade, out = $("#counter-out");
  if (!out) return;
  out.innerHTML = `<p class="muted">Looking for changes…</p>`;
  let r;
  try { r = await api("/api/counter", { method: "POST", body: { a_rid: tr.a, a_gives: tr.aGives, b_rid: tr.b, b_gives: tr.bGives } }); }
  catch (e) { out.innerHTML = `<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (r.status === "works") { out.innerHTML = `<p>This deal already works for both sides: ${pct(r.current.gain_pct, 0)} in team-context value for Team A, and Team B would accept about ${r.current.acceptance}% of the time.</p>`; return; }
  out.innerHTML = `${r.why.length ? `<ul class="notes">${r.why.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${r.options.length ? `<table data-nosort><thead><tr><th>Change</th><th class="num">Team A gain</th><th class="num">Team B accepts</th><th></th></tr></thead><tbody>
      ${r.options.map((o, i) => `<tr><td><b>${esc(o.label)}</b><div class="muted small">${esc(o.a_gives.map(a => a.name).join(", "))} for ${esc(o.b_gives.map(a => a.name).join(", "))}</div></td>
        <td class="num ${signCls(o.gain_pct)}">${pct(o.gain_pct, 0)}</td><td class="num">~${o.acceptance}%</td><td><button data-opt="${i}">Use this</button></td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">No small change makes this work for both sides. Try a different centerpiece, or use "Suggest trades with Team B".</p>`}`;
  $$("#counter-out button[data-opt]").forEach(b => b.onclick = () => {
    const o = r.options[+b.dataset.opt];
    tr.aGives = o.a_gives.map(a => ({ kind: a.kind, id: a.id }));
    tr.bGives = o.b_gives.map(a => ({ kind: a.kind, id: a.id }));
    route();
  });
}

// ---------------------------------------------------------------- target year, calculators, checks, impact, message, recap, roster room
Object.assign(HELP, {
  yearGain: "How much your best starting lineup's expected points per week go up in that year (players along their expected value, picks as rookies after their draft). Deals never leave you fewer starting-caliber QBs that year than you need.",
  todayCost: "Your gain or loss in team-context value today. Building for a later year usually costs a little now; deals here cost at most 10%.",
  calcLean: "Average of (your side's result on KeepTradeCut − result on DynastyProcess) over a manager's trades, at trade-day values. A manager who trusts one calculator accepts deals that look fine on it, so their trades look better on that one.",
  vsPeersBack: "Change in value over the period divided by the median change of players at the same position and value level on the same date. +5% = did 5% better than similar players.",
  draftSlot: "Average projected spot of the team's own 1st in the next rookie draft, across the simulated seasons (1 = first pick).",
  keepValue: "Expected value a year from now (age curve), or the pick's value for an incoming rookie. Lowest goes first.",
});

// Copy text, with a fallback for http:// pages on a phone (the clipboard API needs a secure page).
async function copyText(text, el) {
  try { await navigator.clipboard.writeText(text); }
  catch { if (el) { el.select(); document.execCommand("copy"); } }
  toast("Copied");
}

// "Build toward a year" card on the Timeline page.
async function loadTarget(F, year) {
  const host = $("#fu-target");
  if (!host) return;
  const years = F.years.slice(1);
  year = year || state.targetYear || years[Math.min(1, years.length - 1)];
  const head = `<div class="row spread"><div><h2>Build toward a year</h2>
      <p class="muted small">Trades that raise your projected starting lineup most in the year you pick, that the other manager would accept about 45%+ of the time, and that cost you at most 10% in value today.</p></div>
    <label class="field">Target year<select id="fu-year">${years.map(y => `<option ${+y === +year ? "selected" : ""}>${esc(y)}</option>`).join("")}</select></label></div>`;
  host.innerHTML = head + `<p class="muted">Searching every team's roster…</p>`;
  $("#fu-year").onchange = e => { state.targetYear = e.target.value; loadTarget(F, e.target.value); };
  let T;
  try { T = await cachedApi(`target:${year}`, `/api/target?year=${year}`); }
  catch (e) { host.innerHTML = head + `<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$("#fu-target")) return;
  const line = n => `${n >= 0 ? `${ppw(n)} pts above` : `${ppw(-n)} pts below`} the line`;
  const assets = (xs, show) => xs.map(a => `${a.kind === "player" ? posBadge(a.pos) + " " : ""}${pName(a)} <span class="muted small">${fmt(a.value)}${show ? ` → ${fmt(a.then)} in ${T.year}` : ""}</span>`).join("<br>");
  host.innerHTML = head + `<p>In <b>${T.year}</b> you're projected <b>#${T.rank}</b>, ${line(T.gap)} (the ${T.playoff_teams}th-best lineup).</p>
    ${T.deals.length ? `<div class="scroll"><table data-nosort><thead><tr><th>Partner</th><th>You give</th><th>You get</th>
      <th class="num">${hint(`Lineup ${T.year}`, HELP.yearGain)}</th><th class="num">Rank after</th><th class="num">${hint("Today", HELP.todayCost)}</th><th class="num">They accept</th><th></th></tr></thead>
      <tbody>${T.deals.map(d => `<tr><td><a href="#/team/${d.roster_id}">${esc(d.manager)}</a> ${windowBadge(d.window)}</td>
        <td>${assets(d.give, true)}</td><td>${assets(d.get, true)}</td>
        <td class="num delta-pos">+${ppw(d.gain)} pts</td>
        <td class="num"><b>#${d.rank_after}</b><div class="muted small">${line(d.gap_after)}</div></td>
        <td class="num ${signCls(d.gain_pct)}">${pct(d.gain_pct, 0)}</td><td class="num">~${d.acceptance}%</td>
        <td><button onclick='openInEvaluator(${JSON.stringify({ b: d.roster_id, aGives: d.give.map(a => ({ kind: a.kind, id: a.id })), bGives: d.get.map(a => ({ kind: a.kind, id: a.id })) })})'>Open in evaluator</button></td></tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">No trade raises your ${T.year} lineup at an acceptable price.</p>`}`;
  $("#fu-year").onchange = e => { state.targetYear = e.target.value; loadTarget(F, e.target.value); };
}

// "Which calculator each manager trusts" on the League prices page.
async function loadCalculators() {
  const host = $("#pr-calc");
  if (!host) return;
  let C;
  try { C = await cachedApi("calc", "/api/calculators"); }
  catch (e) { host.innerHTML = `<h2>Which calculator each manager trusts</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$("#pr-calc")) return;
  const name = { ktc: "KeepTradeCut", dynastyprocess: "DynastyProcess" };
  const lean = m => m.lean ? `<span class="badge ${m.strength >= 0.5 ? "acc-Likely" : "acc-Possible"}">${name[m.lean]}</span> <span class="muted small">${m.strength >= 0.5 ? "clear" : "likely"}</span>`
    : `<span class="muted small">${m.n < C.min_trades ? "Too few trades" : "No clear lean"}</span>`;
  const res = v => v == null ? "–" : `<span class="${signCls(v)}">${pct(v, 0)}</span>`;
  host.innerHTML = `<h2>Which calculator each manager trusts</h2>
    <p class="muted small">Each of the ${C.trades} trades is valued on its trade date in KeepTradeCut's and DynastyProcess's own numbers (KTC's daily history, DP's weekly history; picks at the same rank in both).
      A manager who trusts one calculator accepts deals that look fine on it, so their side looks better on that one: that's the ${hint("lean", HELP.calcLean)}. FantasyCalc publishes no history, so it can't be checked.
      A clear lean (${C.min_trades}+ trades) tilts that manager's acceptance odds toward their calculator, and Find trades lists what it rates above and below the consensus.
      DynastyProcess's values fall off faster from stars to depth than KTC's, so a DynastyProcess lean also means valuing studs more.</p>
    ${C.error ? `<div class="warnbox">KTC history unavailable: ${esc(C.error)}</div>` : ""}
    <div class="scroll"><table><thead><tr><th>Manager</th><th class="num">Trades</th><th class="num">Avg. result on KTC</th><th class="num">Avg. result on DP</th><th>${hint("Lean", HELP.calcLean)}</th><th>Trades</th></tr></thead>
      <tbody>${C.managers.map(m => `<tr class="${m.is_me ? "me" : ""}"><td><a href="#/team/${m.roster_id}">${esc(m.manager)}</a></td><td class="num">${m.n}</td>
        <td class="num">${res(m.avg_gain.ktc)}</td><td class="num">${res(m.avg_gain.dynastyprocess)}</td><td data-sort="${m.lean ? m.strength : -1}">${lean(m)}</td>
        <td class="small">${m.trades.length ? `<details><summary>${m.trades.length} trade${m.trades.length === 1 ? "" : "s"}</summary>${m.trades.map(t => `<div style="margin:4px 0"><b>${esc(t.date)}</b> got ${esc(t.recv.map(a => a.name).join(", "))}<br>for ${esc(t.sent.map(a => a.name).join(", "))}
          <div class="muted">KTC ${pct(t.gain.ktc, 0)} · DP ${pct(t.gain.dynastyprocess, 0)}</div></div>`).join("")}</details>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  makeSortable(host);
}

// Model checks on the Deadline and Buy low pages.
async function loadChecks(which) {
  const host = $(which === "sell" ? "#dl-check" : "#bl-check");
  if (!host) return;
  let K;
  try { K = await cachedApi("checks", "/api/checks"); }
  catch (e) { host.innerHTML = `<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$(which === "sell" ? "#dl-check" : "#bl-check")) return;
  const row = (label, s) => `<tr><td>${label}</td><td class="num">${s.n ? fmt(s.n) : "–"}</td><td class="num ${signCls(s.median_pct)}">${s.n ? pct(s.median_pct, 0) : "–"}</td><td class="num">${s.n ? s.beat_pct + "%" : "–"}</td></tr>`;
  const head = `<thead><tr><th></th><th class="num">Player-dates</th><th class="num">${hint("Vs. similar players", HELP.vsPeersBack)}</th><th class="num">Beat them</th></tr></thead>`;
  if (which === "sell") {
    const S = K.sell_timing;
    if (!S.ok) { host.innerHTML = `<h2>How reliable are the sell verdicts?</h2><p class="muted">Not enough value history to check.</p>`; return; }
    const lab = { rising: "Rising", hold: "Hold for now", soon: "Sell within a year", sell: "Sell now" };
    host.innerHTML = `<h2>How reliable are the sell verdicts?</h2>
      <p class="muted small">Checked on data the model didn't see: the age curve was refit using only results known by ${esc(S.train_until)}, then each player's verdict every 4 weeks from ${esc(S.test_from)} to ${esc(S.test_to)} was compared with his value a year later.</p>
      <table data-nosort>${head}<tbody>${Object.entries(S.verdicts).map(([k, s]) => row(lab[k], s)).join("")}</tbody></table>
      <p class="small">"Sell" players did worse than similar players a year later and "rising" ones did better, so the verdicts sort players the right way. Expected value a year out:
        actual values averaged <b>${S.expected.mean_ratio_pct}%</b> of the expectation (median ${S.expected.median_ratio_pct}%), with a typical miss of ${S.expected.median_error_pct}% of the player's value. Treat it as a center, not a promise.</p>`;
  } else {
    const B = K.buy_low;
    if (!B.ok) { host.innerHTML = `<h2>Does buying the dip work?</h2><p class="muted">Not enough value history to check.</p>`; return; }
    host.innerHTML = `<h2>Does buying the dip work?</h2>
      <p class="muted small">Every 4 weeks from ${esc(B.since)} to ${esc(B.until)}: players down 15%+ from their 4-month high (high 800+, below their position's sell age), compared with similar players 6 and 12 months later.
        Weekly usage isn't available for past seasons, so this tests the price drop alone, not the "role held" filter this page also uses.</p>
      <div class="grid g2">${Object.entries(B.horizons).map(([h, x]) => `<div><h3>${esc(h)} later</h3><table data-nosort>${head}<tbody>${row("All dips", x.dipped)}${x.depth.map(d => row(d.label, d)).join("")}</tbody></table></div>`).join("")}</div>
      <p class="small">A dip alone isn't a strong signal. Moderate dips have come back a little better than similar players over a year, but deeper drops did no better: those players usually lost value for a reason.
        So the list ranks drops past 25% no higher than a 25% drop, and leans on the role check to separate scares from real declines.</p>`;
  }
}

// "When players are worth the most" on the Deadline page.
async function loadSeasonal() {
  const host = $("#dl-season");
  if (!host) return;
  let S;
  try { S = await cachedApi("seasonal", "/api/seasonal"); } catch (e) { host.innerHTML = `<h2>When players are worth the most</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!$("#dl-season") || !S.groups.length) return;
  const cell = v => v == null ? '<td class="num muted">–</td>'
    : `<td class="num ${v - 100 >= 3 ? "delta-pos" : v - 100 <= -3 ? "delta-neg" : "muted"}">${v - 100 > 0 ? "+" : ""}${Math.round(v - 100)}</td>`;
  host.innerHTML = `<h2>When players are worth the most</h2>
    <p class="muted small">Typical dynasty value by month vs. the player's normal level that year (DynastyProcess, ${esc(S.since)} to ${esc(S.until)}, players worth ${fmt(S.min_value)}+; each player's long-run trend is removed, so aging and breakouts don't count).
      Most groups dip in May, when the new rookie class arrives, and run high from late in the season through winter. Swings under about 5% are within the noise.</p>
    ${S.mine.length ? `<h3>Your players</h3><table data-nosort><thead><tr><th>Player</th><th>Group</th><th class="num">Best month ahead</th><th class="num">Worst month ahead</th></tr></thead><tbody>
      ${S.mine.slice(0, 10).map(m => `<tr><td>${posBadge(m.pos)} ${playerLink(m.id, m.name)}</td><td class="small">${esc(m.group)}</td>
        <td class="num">${m.best} <span class="small ${signCls(m.best_pct)}">${pct(m.best_pct, 0)}</span></td><td class="num">${m.worst} <span class="small ${signCls(m.worst_pct)}">${pct(m.worst_pct, 0)}</span></td></tr>`).join("")}</tbody></table>` : ""}
    <h3>By position and age (% vs. normal)</h3>
    <div class="scroll"><table data-nosort><thead><tr><th>Group</th>${S.months.map((m, i) => `<th class="num ${i === S.month ? "me" : ""}">${m}</th>`).join("")}</tr></thead>
      <tbody>${S.groups.map(g => `<tr><td><b>${esc(g.label)}</b></td>${g.index.map(cell).join("")}</tr>`).join("")}</tbody></table></div>`;
}

// Season impact and offer message under the evaluator.
async function loadImpact(tok) {
  const tr = state.trade, host = $("#impact-out");
  if (!host) return;
  let r;
  try { r = await api("/api/trade-impact", { method: "POST", body: { a_rid: tr.a, a_gives: tr.aGives, b_rid: tr.b, b_gives: tr.bGives } }); }
  catch (e) { host.innerHTML = `<h2>Season impact</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  if (tok !== state.evalTok || !$("#impact-out")) return;
  if (!r.teams.length) { host.remove(); return; }
  const arrow = (b, a, f, better) => `${f(b)} → <b>${f(a)}</b> <span class="small ${Math.abs(a - b) < 0.05 ? "muted" : (better(a, b) ? "delta-pos" : "delta-neg")}">${a - b > 0 ? "+" : ""}${f(a - b)}</span>`;
  const p0 = v => v.toFixed(0) + "%", s1 = v => v.toFixed(1);
  host.innerHTML = `<h2>Season impact</h2>
    <p class="muted small">The rest of this season simulated with and without the trade (same simulated games both times, ${r.weeks_left} weeks left), from Sleeper's weekly projections.
      Your league orders its rookie draft by ${r.draft_rule === "max_pf" ? "max points for non-playoff teams" : "record for non-playoff teams"}, so weakening a lineup can move a pick up.</p>
    <table data-nosort><thead><tr><th>Team</th><th class="num">Playoff odds</th><th class="num">Title odds</th><th class="num">${hint(`Own ${r.draft_season} 1st`, HELP.draftSlot)}</th></tr></thead>
      <tbody>${r.teams.map(t => `<tr><td><b>${esc(t.manager)}</b></td>
        <td class="num">${arrow(t.playoff_pct[0], t.playoff_pct[1], p0, (a, b) => a > b)}</td>
        <td class="num">${arrow(t.title_pct[0], t.title_pct[1], p0, (a, b) => a > b)}</td>
        <td class="num">#${arrow(t.avg_slot[0], t.avg_slot[1], s1, (a, b) => a < b)}${t.pick_owner_after && t.pick_owner_after !== t.manager ? `<div class="muted small">owned by ${esc(t.pick_owner_after)}</div>` : ""}</td></tr>`).join("")}</tbody></table>`;
}

async function runPitch() {
  const tr = state.trade, out = $("#pitch-out");
  if (!out) return;
  out.innerHTML = `<p class="muted">Writing…</p>`;
  let r;
  try { r = await api("/api/pitch", { method: "POST", body: { a_rid: tr.a, a_gives: tr.aGives, b_rid: tr.b, b_gives: tr.bGives } }); }
  catch (e) { out.innerHTML = `<div class="warnbox">${esc(e.message)}</div>`; return; }
  out.innerHTML = `<textarea id="pitch-text" rows="${r.text.split("\n").length + 1}" style="width:100%">${esc(r.text)}</textarea>
    <div class="row"><button class="primary" id="pitch-copy">Copy</button><span class="muted small">Edit it however you like before sending.${r.points.length ? "" : " (No strong selling points found for their side.)"}</span></div>`;
  $("#pitch-copy").onclick = () => copyText($("#pitch-text").value, $("#pitch-text"));
}

// ---------------------------------------------------------------- weekly recap
const AWARD_ICON = { top: "🔥", low: "🧊", close: "😬", blowout: "💥", upset: "🚨", unlucky: "😩", lucky: "🍀", coach: "🧠", blunder: "🪑", player: "⭐", dud: "💤", beat: "📈" };
Object.assign(HELP, {
  allPlay: "Record if this team had played every other team every week. It strips out schedule luck.",
  luck: "Actual wins minus the wins its all-play record would predict. Positive = lucky schedule so far.",
  winProb: "Chance to win before kickoff, from both teams' starters' Sleeper projections and how much scores swing week to week in this league.",
  lineupEff: "Points scored as a share of the best possible lineup from that week's roster.",
});

async function viewRecap(week) {
  const [R] = await Promise.all([api(`/api/recap${week ? `?week=${week}` : ""}`), overview()]);
  if (!R.weeks.length || !R.games) return `<div class="card"><h1>Weekly recap</h1><p class="muted">No completed weeks this season yet.</p></div>`;
  const me = state.ov?.me;
  setTimeout(() => {
    const sel = $("#rc-week");
    if (sel) sel.onchange = e => { location.hash = `#/recap/${e.target.value}`; };
    const em = $("#rc-emoji"), ta = $("#rc-text");
    if (em) em.onchange = () => { ta.value = em.checked ? R.text_emoji : R.text; };
    const cp = $("#rc-copy");
    if (cp) cp.onclick = () => copyText(ta.value, ta);
  }, 0);
  const side = (t, won, g) => `<div class="side ${won ? "" : "lost"}"><span>${won ? "<b>" : ""}${esc(t.manager)}${won ? "</b>" : ""}</span><span class="pts">${t.points.toFixed(1)}</span></div>
    <div class="meta">proj ${t.proj.toFixed(0)} · ${hint(`${t.eff}% of optimal`, HELP.lineupEff)} · ${t.all_play}-${g - 1 - t.all_play} ${hint("all-play", HELP.allPlay)}</div>`;
  const n = R.games.length * 2;
  const tag = { upset: ["Upset", "acc-Unlikely"], close: ["Close", "acc-Possible"], blowout: ["Blowout", "res-even"] };
  const game = g => `<div class="game ${[g.winner.roster_id, g.loser.roster_id].includes(me) ? "mine" : ""}">
    ${side(g.winner, true, n)}
    <div class="scorebar"><i style="flex:${g.winner.points}"></i><i style="flex:${g.loser.points}"></i></div>
    ${side(g.loser, false, n)}
    <div class="tags">${g.tags.map(k => `<span class="badge ${tag[k][1]}">${tag[k][0]}</span>`).join("")}
      ${g.win_prob != null ? `<span class="muted small">${hint(`winner had a ${g.win_prob}% chance`, HELP.winProb)}</span>` : ""}</div></div>`;
  const mv = s => s.move ? `<span class="${s.move > 0 ? "delta-pos" : "delta-neg"}">${s.move > 0 ? "▲" : "▼"}${Math.abs(s.move)}</span>` : '<span class="muted">–</span>';
  const strk = s => s.streak ? `<span class="badge ${s.streak[0] === "W" ? "acc-Likely" : s.streak[0] === "L" ? "acc-Unlikely" : "res-even"}">${s.streak}</span>` : "";
  const M = R.movers;
  return `<div class="card"><div class="row spread"><h1>Week ${R.week} recap</h1>
      <label class="field">Week<select id="rc-week">${R.weeks.map(w => `<option ${w === R.week ? "selected" : ""}>${w}</option>`).join("")}</select></label></div>
    ${R.headline.length ? `<p class="headline">${R.headline.map(esc).join(" ")}</p>` : ""}</div>
  <div class="card"><h2>Scoreboard</h2><div class="games">${R.games.map(game).join("")}</div></div>
  <div class="card"><h2>Awards</h2><div class="awards">${R.awards.map(a => `<div class="award"><div class="t">${AWARD_ICON[a.key] || ""} ${esc(a.title)}</div>
    <div class="who">${esc(a.who)}</div><div class="stat">${esc(a.stat)}</div>${a.detail ? `<div class="d">${esc(a.detail)}</div>` : ""}</div>`).join("")}</div></div>
  ${R.standings.length ? `<div class="card"><h2>Standings after week ${R.week}</h2><div class="scroll"><table><thead><tr><th class="num">#</th><th>Team</th><th class="num">Record</th><th class="num">Move</th><th>Streak</th>
      <th class="num">Points</th><th class="num">${hint("All-play", HELP.allPlay)}</th><th class="num">${hint("Luck", HELP.luck)}</th>${R.standings[0].playoff_pct != null ? '<th class="num">Playoff odds</th>' : ""}</tr></thead>
    <tbody>${R.standings.map(s => `<tr class="${s.roster_id === me ? "me" : ""}"><td class="num">${s.rank}</td><td><b>${esc(s.manager)}</b></td>
      <td class="num">${s.w}-${s.l}${s.t ? "-" + s.t : ""}</td><td class="num">${mv(s)}</td><td>${strk(s)}</td><td class="num">${fmt(s.pf)}</td><td class="num">${s.all_play}</td>
      <td class="num ${s.luck >= 0.75 ? "delta-pos" : s.luck <= -0.75 ? "delta-neg" : ""}">${s.luck > 0 ? "+" : ""}${s.luck.toFixed(1)}</td>
      ${s.playoff_pct != null ? `<td class="num">${s.playoff_pct.toFixed(0)}%</td>` : ""}</tr>`).join("")}</tbody></table></div>
    <p class="muted small">Luck: positive means more wins than the team's scores alone would have earned (an easy schedule so far).</p></div>` : ""}
  ${R.preview.length ? `<div class="card"><h2>Next week</h2><div class="games">${R.preview.map(g => `<div class="game ${g.gotw ? "mine" : ""}">
      ${g.gotw ? '<div class="small"><b>Game of the week</b></div>' : ""}
      <div class="side"><span><b>${esc(g.fav)}</b></span><span class="pts">${g.fav_prob}%</span></div>
      <div class="probbar"><i style="flex:${g.fav_prob}"></i><i style="flex:${100 - g.fav_prob}"></i></div>
      <div class="side lost"><span>${esc(g.dog)}</span><span class="pts">${100 - g.fav_prob}%</span></div>
      <div class="meta">projected ${g.fav_proj.toFixed(0)} – ${g.dog_proj.toFixed(0)}</div></div>`).join("")}</div>
    <p class="muted small">From each team's best lineup by this week's Sleeper projections. Game of the week: the closest game with the most playoff stakes.</p></div>` : ""}
  ${R.trades.length ? `<div class="card"><h2>Trades <span class="muted small">${R.trades.length}</span></h2>${R.trades.map(t => t.sides[0].received
      ? tradeGraphic(t, me) : `<p>${t.sides.map(x => `<b>${esc(x.manager)}</b> gets ${esc(x.gets.join(", "))}`).join("; ")}. <span class="muted">${esc(t.verdict)}.</span></p>`).join("")}
    ${R.trades.some(t => t.basis === "total return") ? `<p class="muted small" style="margin-top:10px">Values are today's. Each bar splits the trade by total return: what each side got, valued today (one star counts for more than several smaller pieces), plus the points it has scored for them since.</p>` : ""}</div>` : ""}
  <div class="grid g2">
    ${R.waivers.length ? `<div class="card"><h2>Biggest waiver bids</h2><table data-nosort><tbody>${R.waivers.map(b => `<tr><td>${posBadge(b.pos)} ${pName(b, b.player)}</td><td>${esc(b.manager)}</td><td class="num">$${b.bid}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${M ? `<div class="card"><h2>Dynasty value movers</h2><table data-nosort><tbody>${[...M.up, ...M.down].map(m => `<tr><td>${posBadge(m.pos)} ${playerLink(m.id, m.name)}</td><td class="small">${esc(m.manager)}</td>
      <td class="num ${signCls(m.pct)}">${pct(m.pct, 0)}</td></tr>`).join("")}</tbody></table><p class="muted small">DynastyProcess, over the week.</p></div>` : ""}
  </div>
  <div class="card"><div class="row spread"><h2>For the league chat</h2><div class="row"><label class="small"><input type="checkbox" id="rc-emoji" checked> Emoji</label><button class="primary" id="rc-copy">Copy</button></div></div>
    <textarea id="rc-text" rows="16" style="width:100%">${esc(R.text_emoji)}</textarea></div>`;
}

// One trade as a picture: each team with what it got, side by side, and a bar splitting the value.
// Your side is always blue; the others take the next colors in order. Used by the weekly recap,
// Wrapped and Trade history. A side is yours if it says so (mine) or carries your roster id (me).
// opts: head (a line above the teams), foot (side => HTML under its list), cls (an extra class).
const TRADE_SWAP = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>';
function tradeGraphic(t, me, opts = {}) {
  const isMine = x => x.mine ?? (me != null && x.roster_id === me);
  const keys = [...t.sides.keys()];
  const order = [...keys].sort((a, b) => isMine(t.sides[b]) - isMine(t.sides[a]));
  const offset = isMine(t.sides[order[0]]) ? 0 : 1, color = {};
  order.forEach((k, j) => { color[k] = `var(--series-${(j + offset) % 8 + 1})`; });
  const total = t.sides.reduce((a, x) => a + Math.max(0, x.value || 0), 0) || 1;
  const share = x => Math.round(100 * Math.max(0, x.value || 0) / total);
  // The photo leads each row, so the name links without the small one player links carry.
  const link = (id, name) => /^\d+$/.test(String(id || "")) ? `<a class="plink" href="#/player/${esc(id)}">${esc(name)}</a>` : esc(name);
  const asset = a => {
    const pick = a.kind === "pick";
    const pic = pick ? (a.became_id ? headshot(a.became_id, a.became, "hs-tg") : '<span class="tg-pick" aria-hidden="true">PICK</span>') : headshot(a.id, a.name, "hs-tg");
    const label = pick ? `<b>${esc(a.label)}</b>${a.orig ? ` <span class="muted small">${esc(a.orig)}'s</span>` : ""}${a.became ? `<div class="small">→ ${link(a.became_id, a.became)}</div>` : ""}`
      : `${posBadge(a.pos)} ${link(a.id, a.name)}`;
    return `<li>${pic}<span class="tg-name">${label}${a.note ? `<div class="muted small">${a.note}</div>` : ""}</span><span class="tg-val">${fmt(a.value)}</span></li>`;
  };
  const side = k => {
    const x = t.sides[k], mine = isMine(x), won = t.winner && t.winner === x.manager;
    return `<div class="tg-side${mine ? " mine" : ""}" style="--side:${color[k]}">
      <div class="tg-head">${avatar(x.manager, "sm")}<div class="tg-who"><b>${esc(x.manager)}</b>${mine ? ' <span class="muted small">(you)</span>' : ""}<div class="muted small">gets</div></div>
        ${won ? `<span class="badge acc-Likely">Ahead</span>` : ""}</div>
      <ul class="tg-assets">${x.received.map(asset).join("")}${x.faab ? `<li><span class="tg-pick" aria-hidden="true">$</span><span class="tg-name">$${x.faab} FAAB</span><span class="tg-val"></span></li>` : ""}
        ${x.received.length || x.faab ? "" : '<li class="muted">Nothing</li>'}</ul>
      ${opts.foot ? `<div class="tg-foot small">${opts.foot(x)}</div>` : ""}</div>`;
  };
  const cols = keys.length === 2 ? `${side(0)}<div class="tg-swap">${TRADE_SWAP}</div>${side(1)}` : keys.map(side).join("");
  const tip = k => tipAttr(`${t.sides[k].manager}: ${fmt(t.sides[k].value)} by ${t.basis || "value"} (${share(t.sides[k])}% of the trade)`);
  return `<div class="tg${opts.cls ? ` ${opts.cls}` : ""}">${opts.head ? `<div class="tg-top">${opts.head}</div>` : ""}
    <div class="tg-cols n${keys.length}">${cols}</div>
    <div class="tg-bar">${keys.map(k => `<i style="flex:${Math.max(1, t.sides[k].value || 0)};background:${color[k]}" ${tip(k)}></i>`).join("")}</div>
    <div class="tg-legend">${keys.map(k => `<span><b>${esc(t.sides[k].manager)}</b> ${share(t.sides[k])}% <span class="muted">· ${fmt(t.sides[k].value)}</span></span>`).join("")}</div>
    <p class="small tg-verdict">${t.winner ? `<b>${esc(t.winner)}</b> ahead by ${num1(t.edge_pct)}%` : "Even so far"} on ${t.basis === "total return" ? hint("total return", HELP.totalReturn) : esc(t.basis || "value")}
      ${t.basis === "total return" ? "" : `<span class="muted">· values are today's</span>`}</p>
  </div>`;
}
// A trade from the trade retrospective (Trade history, Wrapped) in the graphic's terms. Values are
// today's; each side's bar share is its total return. detail adds each asset's value then and where it went.
const ordinal = r => `${r}${r == 1 ? "st" : r == 2 ? "nd" : r == 3 ? "rd" : "th"}`;
function retroTrade(t, meUid, detail = false) {
  const total = t.total || { leader: t.winner, pct: t.pct };
  const asset = a => {
    const r = a.ret, gone = r && r.status !== "held";
    const note = detail ? [`${fmt(a.then)} then`, a.points ? `${a.points.toFixed(0)} pts for them` : "", r ? (gone ? retStatus(r) : "still held") : ""].filter(Boolean).join(" · ")
      : [a.points ? `${a.points.toFixed(0)} pts for them` : "", gone ? `${esc(r.status)} ${esc(r.exit || "")}`.trim() : ""].filter(Boolean).join(" · ");
    const p = a.pick;
    if (!p) return { kind: "player", id: a.id, name: a.name, pos: a.pos, value: a.now, note };
    const m = /^(\d{4}) Round (\d+)/.exec(p.label || ""), su = /^(\d{4}) startup pick, round (\d+)/.exec(p.label || "");
    return { kind: "pick", id: a.id, name: a.name, pos: "PICK", value: a.now, note, orig: p.orig, became: p.became, became_id: p.became_id,
      label: su ? `${su[1]} startup R${su[2]}` : m ? `${m[1]} ${ordinal(+m[2])}` : p.label || a.name };
  };
  return { winner: total.leader, edge_pct: total.pct, basis: "total return",
    sides: t.sides.map(x => ({ manager: x.manager, mine: meUid != null && x.user_id === meUid, faab: x.faab, value: x.ret ? x.ret.total : 0,
      ret: x.ret, net_then: x.net_then, net_now: x.net_now, received: x.received.map(asset) })) };
}

// ---------------------------------------------------------------- lineup (start/sit)
Object.assign(HELP, {
  floorCeil: "Bar: typical range this week (20th to 80th percentile), from the projection and how much players at his position usually swing week to week. Tick: projection.",
  bestWin: "Not always the most projected points: an underdog wins more often with higher-ceiling players on close calls, a favorite with steadier ones.",
});

async function viewLineup(rid) {
  const L = await api(`/api/lineup${rid ? `?roster_id=${rid}` : ""}`);
  if (!L.week) return `<div class="card"><h1>Lineup</h1><p class="muted">There's no regular-season week to set a lineup for right now.</p></div>`;
  setTimeout(() => { const s = $("#lu-team"); if (s) s.onchange = e => { location.hash = `#/lineup/${e.target.value}`; }; }, 0);
  const max = Math.max(30, ...L.recommended.map(p => p.ceiling), ...L.bench.map(p => p.ceiling));
  const range = p => p.proj ? `<div class="range" ${tipAttr(`${p.floor}–${p.ceiling} (proj ${p.proj})`, false)}><i style="left:${p.floor / max * 100}%;right:${100 - p.ceiling / max * 100}%"></i><b style="left:${p.proj / max * 100}%"></b></div>` : "";
  const day = d => d ? new Date(d + "T12:00").toLocaleDateString(undefined, { weekday: "short" }) : "";
  const status = p => [p.locked ? '<span class="badge res-even">locked</span>' : "", p.bye ? '<span class="badge acc-Unlikely">bye</span>' : "",
    p.injury ? `<span class="badge ${["Out", "IR", "Doubtful", "PUP", "Sus"].includes(p.injury) ? "acc-Unlikely" : "acc-Possible"}">${esc(p.injury)}</span>` : ""].join(" ");
  const cur = new Set(L.current.map(p => p.id));
  const row = (p, slot) => `<tr class="${slot && !cur.has(p.id) ? "changed" : ""}">${slot !== undefined ? `<td class="small">${esc(slot.replace("SUPER_FLEX", "SF").replace("_", " "))}</td>` : ""}
    <td>${posBadge(p.pos)} ${playerLink(p.id, p.name)} <span class="muted small">${esc(p.nfl_team || "")}${p.opp ? ` vs ${esc(p.opp)} · ${day(p.date)}` : ""}</span> ${status(p)}</td>
    <td class="num"><b>${p.proj.toFixed(1)}</b></td><td>${range(p)}</td><td class="num">${p.l3 != null ? p.l3.toFixed(1) : "–"}</td></tr>`;
  const O = L.opponent, C = L.changes;
  const winTxt = L.win_recommended != null ? `<b>${L.win_recommended}%</b> to win` : "";
  return `<div class="card"><div class="row spread"><h1>Lineup · week ${L.week}</h1>
      <label class="field">Team<select id="lu-team">${L.teams.map(t => `<option value="${t.roster_id}" ${t.roster_id === L.roster_id ? "selected" : ""}>${esc(t.manager)}</option>`).join("")}</select></label></div>
    ${O ? `<p class="headline">${esc(L.manager)} vs. ${esc(O.manager)}: projected <b>${L.proj_recommended.toFixed(1)}</b> to ${O.proj.toFixed(1)}, ${winTxt} with the lineup below.</p>
      <div class="probbar" style="max-width:420px"><i style="flex:${L.win_recommended}"></i><i style="flex:${100 - L.win_recommended}"></i></div>` : ""}
    <p class="muted small">Sleeper's projections scored with your league's settings. Starters only for QB/RB/WR/TE slots${L.other_slots.length ? ` (set ${L.other_slots.join(", ")} yourself)` : ""}. Players whose game has started stay where they are.</p></div>
  ${C ? `<div class="card"><h2>${L.is_me ? "Changes to make in Sleeper" : "Changes from their current lineup"}</h2>
      <div class="grid g2"><div><h3>Start</h3>${C.start.map(p => `<div>${posBadge(p.pos)} <b>${pName(p)}</b> <span class="muted small">${p.proj.toFixed(1)}</span></div>`).join("") || '<span class="muted small">–</span>'}</div>
        <div><h3>Bench</h3>${C.sit.map(p => `<div>${posBadge(p.pos)} ${pName(p)} <span class="muted small">${p.proj.toFixed(1)}${p.why ? ` · <span class="delta-neg">${esc(p.why)}</span>` : ""}</span></div>`).join("") || '<span class="muted small">–</span>'}</div></div>
      <p class="small">Projected ${L.proj_current.toFixed(1)} → <b>${L.proj_recommended.toFixed(1)}</b>${L.win_current != null ? `, win chance ${L.win_current}% → <b>${L.win_recommended}%</b>` : ""}.</p></div>`
    : `<div class="card"><p>${L.is_me ? "Your lineup in Sleeper is already the best one for this week." : "Their lineup is already the best one for this week."}</p></div>`}
  ${L.flags.length ? `<div class="warnbox">${L.flags.map(esc).join(". ")}. Check for news before kickoff.</div>` : ""}
  <div class="grid g2">
    <div class="card"><h2>Recommended lineup</h2><table data-nosort><thead><tr><th>Slot</th><th>Player</th><th class="num">Proj</th><th>${hint("Range", HELP.floorCeil)}</th><th class="num">Last 3</th></tr></thead>
      <tbody>${L.recommended.map(p => row(p, p.slot)).join("")}</tbody></table>
      ${L.proj_most !== L.proj_recommended ? `<p class="small">${hint("Best chance to win", HELP.bestWin)}: this lineup projects ${(L.proj_most - L.proj_recommended).toFixed(1)} fewer points than the max (${L.proj_most.toFixed(1)}) but raises the win chance from ${L.win_most}% to ${L.win_recommended}%.</p>` : ""}
      ${L.close.length ? `<h3>Coin flips</h3><ul class="notes">${L.close.map(c => `<li>${esc(c.slot.replace("SUPER_FLEX", "SF"))}: ${esc(c.a)} (${c.a_proj.toFixed(1)}) or ${esc(c.b)} (${c.b_proj.toFixed(1)}). Go with the latest news.</li>`).join("")}</ul>` : ""}</div>
    <div class="card"><h2>Bench</h2><table data-nosort><thead><tr><th>Player</th><th class="num">Proj</th><th>${hint("Range", HELP.floorCeil)}</th><th class="num">Last 3</th></tr></thead>
      <tbody>${L.bench.map(p => row(p)).join("")}</tbody></table></div>
  </div>
  <div class="grid g2">
    ${L.free_agents.length ? `<div class="card"><h2>Free agents who'd start</h2><table data-nosort><tbody>${L.free_agents.map(f => `<tr><td>${posBadge(f.pos)} ${playerLink(f.id, f.name)} <span class="muted small">${esc(f.nfl_team || "")}</span>${f.injury ? ` <span class="badge acc-Possible">${esc(f.injury)}</span>` : ""}</td>
      <td class="num">${f.proj.toFixed(1)}</td><td class="small">+${f.gain.toFixed(1)} at ${esc(f.slot.replace("SUPER_FLEX", "SF"))}</td></tr>`).join("")}</tbody></table>
      <p class="muted small">Projected this week above your weakest starter in a slot they can fill. <a href="#/pickups">Free agents →</a></p></div>` : ""}
    ${O ? `<div class="card"><h2>${esc(O.manager)}'s best lineup</h2><table data-nosort><tbody>${O.lineup.map(p => `<tr><td class="small">${esc(p.slot.replace("SUPER_FLEX", "SF").replace("_", " "))}</td>
      <td>${posBadge(p.pos)} ${pName(p)} ${status(p)}</td><td class="num">${p.proj.toFixed(1)}</td></tr>`).join("")}</tbody></table></div>` : ""}
  </div>`;
}

// ---------------------------------------------------------------- roster room
async function viewRoster() {
  const R = await cachedApi("roster", "/api/roster-room");
  const st = R.settings, me = R.me;
  const list = xs => xs.length ? xs.map(a => `${a.kind === "player" ? posBadge(a.pos) + " " + playerLink(a.id, a.name) : esc(a.name)} <span class="muted small">${fmt(a.value)}</span>`).join("<br>") : '<span class="muted small">None</span>';
  const taxiRule = `Players can stay on taxi through their first ${st.taxi_years} NFL season${st.taxi_years === 1 ? "" : "s"}${st.allow_vets ? "; veterans in that window can be moved there too" : "; only rookies can be added"}.`;
  if (!me) return `<div class="card"><h1>Roster room</h1><p class="muted">Your username wasn't found in the league; check Settings.</p></div>`;
  const over = Math.max(0, me.over);
  return `<div class="card"><h1>Roster room · ${R.season}</h1>
    <p class="muted">Next offseason, your picks become rookies and taxi players who've aged out need active spots. This plans the taxi squad and shows who to cut (or trade first) if the roster overflows.
      Roster limit: ${st.limit} QB/RB/WR/TE spots${st.other_slots ? ` (after ${st.other_slots} kicker/defense spot${st.other_slots === 1 ? "" : "s"})` : ""}, plus ${st.taxi_slots} taxi and ${st.ir_slots} IR. ${taxiRule}</p>
    <div class="tiles">
      <div class="tile ${over ? "" : "mine"}"><div class="k">Cuts needed</div><div class="v">${over}</div><div class="d muted">${me.active} for ${st.limit} spots</div></div>
      <div class="tile"><div class="k">Incoming rookies</div><div class="v">${me.rookies.length}</div><div class="d muted">${R.season} picks you own</div></div>
      <div class="tile"><div class="k">Taxi next season</div><div class="v">${me.taxi_stay.length + me.to_taxi.length}/${st.taxi_slots}</div><div class="d muted">${me.promoted.length} coming off</div></div>
    </div></div>
  <div class="grid g2">
    <div class="card"><h2>Taxi plan</h2><table data-nosort><tbody>
      <tr><td>Staying on taxi</td><td>${list(me.taxi_stay)}</td></tr>
      <tr><td>Moving to taxi</td><td>${list(me.to_taxi)}</td></tr>
      <tr><td>Aging off taxi (need an active spot)</td><td>${list(me.promoted)}</td></tr>
      <tr><td>Incoming rookies</td><td>${list(me.rookies)}</td></tr>
      <tr><td>On IR now (need a spot if healthy)</td><td>${list(me.ir)}</td></tr></tbody></table>
      ${me.taxi_stay.length >= st.taxi_slots && me.rookies.length ? `<p class="muted small">Your taxi squad is full with players who can stay, so the rookies need active spots, unless you cut or promote a taxi player (the cut order includes them).</p>` : ""}</div>
    <div class="card"><h2>${over ? `Cut order (${over})` : "No cuts needed"}</h2>
      ${me.cuts.length ? `<table data-nosort><thead><tr><th>Player</th><th class="num">Value</th><th class="num">${hint("Next year", HELP.keepValue)}</th><th></th></tr></thead>
        <tbody>${me.cuts.map(c => `<tr><td>${c.kind === "player" ? posBadge(c.pos) + " " + playerLink(c.id, c.name) : esc(c.name)} <span class="muted small">${c.age ?? ""}</span></td>
          <td class="num">${fmt(c.value)}</td><td class="num">${fmt(c.keep)}</td><td class="small">${c.taxi ? '<span class="badge tag">on taxi: a rookie takes his spot</span> ' : ""}${c.value >= 500 ? '<span class="badge tag">trade first</span>' : ""}</td></tr>`).join("")}</tbody></table>
        ${me.trade_first.length ? `<p class="small">${me.trade_first.length} of these still have trade value. Package two for one better player before the draft instead of cutting them for nothing.</p>` : ""}` : `<p class="muted">Everyone fits.</p>`}
      ${me.next_cuts.length ? `<p class="muted small">Next in line: ${me.next_cuts.map(c => pName(c)).join(", ")}.</p>` : ""}</div>
  </div>
  <div class="card"><h2>Around the league</h2>
    <p class="muted small">Teams that will have to cut players next offseason. Their cut candidates are cheap to trade for now, and some will reach waivers.</p>
    <div class="scroll"><table><thead><tr><th>Team</th><th class="num">Cuts needed</th><th>Likely cuts</th></tr></thead>
      <tbody>${R.teams.map(t => `<tr><td><a href="#/team/${t.roster_id}">${esc(t.manager)}</a></td><td class="num" data-sort="${t.over}">${Math.max(0, t.over)}</td>
        <td class="small">${t.cuts.map(c => `${pName(c)} <span class="muted">${fmt(c.value)}</span>`).join(", ") || '<span class="muted">None</span>'}</td></tr>`).join("")}</tbody></table></div>
    ${R.likely_cuts.some(c => c.kind === "player" && c.value >= 500) ? `<h3>Best players likely to be cut</h3><table data-nosort><tbody>${R.likely_cuts.filter(c => c.kind === "player" && c.value >= 500).map(c => `<tr>
      <td>${posBadge(c.pos)} ${playerLink(c.id, c.name)} <span class="muted small">${esc(c.manager)}</span></td><td class="num">${fmt(c.value)}</td>
      <td><button onclick='openInEvaluator(${JSON.stringify({ b: c.roster_id, aGives: [], bGives: [{ kind: "player", id: c.id }] })})'>Trade for</button></td></tr>`).join("")}</tbody></table>` : ""}
  </div>`;
}

// ---------------------------------------------------------------- rookie hit rates
const OUTCOME = {
  elite: { label: "Elite", cls: "acc-Likely" }, starter: { label: "Starter", cls: "acc-Likely" },
  flex: { label: "Flex", cls: "acc-Possible" }, bust: { label: "Bust", cls: "acc-Unlikely" },
};
const OUTCOME_KEYS = ["elite", "starter", "flex", "bust"];
const POS_SERIES = { QB: 1, RB: 2, WR: 3, TE: 4 };
const ord = n => `${n}${["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || "th"}`;
Object.assign(HELP, {
  hitDef: "Hit = at least one starter season (elite or starter) in his first 3 NFL seasons, by PPR points per game with at least 7 games. Bust = not even one flex-level season.",
  valueHeld: "Total dynasty value of all of a position's rookie picks, k years after their draft, as a % of their total on draft day. Above 100 = the picks as a group gained value (the hits gained more than the busts lost).",
  stillStarting: "Of players at that position who had at least one starter season, the share who had a starter season in that year of their career.",
  capitalOdds: "Of QB/RB/WR/TE drafted into the NFL around the same overall pick at the same position (2000 on), the share with a starter season in their first 3 years / the share without even a flex season.",
  valueKept: "What the players taken at those slots were worth three years later, as a % of what they were worth on draft day (both DynastyProcess). Above 100% = the market priced those picks too low.",
});

// Plain-language takeaways from the slot data (computed, so they follow the data).
function slotTakeaways(H) {
  const c = H.curves, n = H.teams, t = H.slot_tiers;
  const avg = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const top = avg(c.hit.slice(0, 3)), rest1 = avg(c.hit.slice(3, n));
  const out = [`The biggest divide is the top of the 1st round: picks 1.01–1.03 have hit ${Math.round(top)}% of the time, the rest of the 1st ${Math.round(rest1)}%.`];
  for (let r = 1; r <= H.rounds; r++) {
    const e = t.find(x => x.round === r && x.tier === "early"), l = t.find(x => x.round === r && x.tier === "late");
    if (!e || !l) continue;
    const ek = Math.round(e.payoff * 100), lk = Math.round(l.payoff * 100), name = `${ord(r)}s`;
    const odds = `${Math.round(l.hit)}% hit vs. ${Math.round(e.hit)}% for early ${name}`;
    if (Math.abs(lk - ek) < 20 && Math.abs(e.hit - l.hit) < 12) out.push(`In the ${ord(r)} round the slot barely matters (${odds}; ${lk}% vs. ${ek}% of value kept).`);
    else if (lk > ek) out.push(`Late ${name} have been the better value for the price: ${l.hit < e.hit - 5 ? "less likely to hit" : "about as likely to hit"} (${odds}), but they kept ${lk}% of their value vs. ${ek}%${l.price_now < e.price_now ? ` and cost less (${fmt(l.price_now)} vs. ${fmt(e.price_now)} today)` : ""}.`);
    else out.push(`Early ${name} have held up better than late ones: ${ek}% of value kept vs. ${lk}% (${Math.round(e.hit)}% vs. ${Math.round(l.hit)}% hit).`);
  }
  return out.join(" ");
}

function hitThresholds(H) {
  const t = H.thresholds;
  const f = k => ["QB", "RB", "WR", "TE"].map(p => `${p}${t[k][p]}`).join(", ");
  return `Elite: top ${f("elite")}. Starter: ${f("starter")}. Flex: ${f("flex")} (positional rank by PPR points per game, ${H.min_games}+ games).`;
}

async function viewHitRates() {
  const H = await cachedApi("hits", "/api/rookie-hits");
  setTimeout(() => drawHitRates(H), 0);
  const rows = x => `<td class="num">${x.n}</td>${OUTCOME_KEYS.map(k => `<td class="num">${x.n ? Math.round(x[k]) + "%" : "–"}</td>`).join("")}<td class="num"><b>${x.n ? Math.round(x.hit) + "%" : "–"}</b></td>`;
  const head = `<th class="num">Picks</th>${OUTCOME_KEYS.map(k => `<th class="num">${OUTCOME[k].label}</th>`).join("")}<th class="num">${hint("Hit", HELP.hitDef)}</th>`;
  const nm = r => `${ord(r)} round`;
  const L = H.longevity.positions;
  const byClass = {};
  for (const p of H.picks) (byClass[p.cls] ||= []).push(p);
  const finish = p => p.best ? `${p.pos}${p.best} in ${p.best_season}` : "–";
  return `<div class="card"><h1>Rookie pick hit rates</h1>
    <p class="muted">How often rookie picks turn into starters, from the ${H.complete_classes[0]}–${H.complete_classes[H.complete_classes.length - 1]} rookie classes (the ones with ${H.window} full NFL seasons to judge).
      Each class is ranked by DynastyProcess's ${H.superflex ? "superflex" : "1QB"} values just before rookie-draft season, and the top ${H.teams * H.rounds} become picks 1.01–${H.rounds}.${String(H.teams).padStart(2, "0")} for a ${H.teams}-team league:
      a stand-in for where they actually went. Outcomes are judged over each player's first ${H.window} seasons. ${hint("Definitions", hitThresholds(H))}</p>
    <div class="tiles">${H.by_round.map(r => `<div class="tile"><div class="k">${nm(r.round)} pick</div><div class="v">${Math.round(r.hit)}% hit</div>
      <div class="d muted">${Math.round(r.bust)}% bust · ${Math.round(r.elite)}% elite · ${r.n} picks</div></div>`).join("")}</div>
    <p class="muted small">About ${H.by_round[0].n} picks per round, so each rate is good to roughly ±12 points.</p></div>
  <div class="grid g2">
    <div class="card"><h2>By round and slot</h2><div class="hr-legend-o"></div><div id="hr-round"></div>
      <table data-nosort><thead><tr><th>Picks</th>${head}</tr></thead><tbody>
        ${H.by_round.map(r => `<tr><td><b>${nm(r.round)}</b></td>${rows(r)}</tr>${r.tiers.map(t => `<tr><td class="muted">&nbsp;&nbsp;${t.label}</td>${rows(t)}</tr>`).join("")}`).join("")}
      </tbody></table></div>
    <div class="card"><h2>By position</h2><div class="hr-legend-o"></div><div id="hr-pos"></div>
      <table data-nosort><thead><tr><th>Position</th><th class="num">Picks</th>${H.by_round.map(r => `<th class="num">${nm(r.round)} hit</th>`).join("")}<th class="num">All: hit</th><th class="num">All: bust</th></tr></thead><tbody>
        ${H.by_pos.map(p => `<tr><td>${posBadge(p.pos)}</td><td class="num">${p.n}</td>
          ${p.rounds.map(r => `<td class="num">${r.n ? `${Math.round(r.hit)}% <span class="muted small">of ${r.n}</span>` : "–"}</td>`).join("")}
          <td class="num"><b>${Math.round(p.hit)}%</b></td><td class="num">${Math.round(p.bust)}%</td></tr>`).join("")}
      </tbody></table>
      <p class="muted small">Position samples are small (tight ends especially), so read across rounds rather than at single cells.</p></div>
  </div>
  <div class="card"><h2>Early or late: does the slot matter?</h2>
    <p>${slotTakeaways(H)}</p>
    <div class="grid g2">
      <div><h3>Hit and bust rate by slot</h3><div id="hr-slot-legend"></div><div id="hr-slot"></div>
        <p class="muted small">Smoothed across neighboring slots (each slot alone has only ${H.complete_classes.length} picks).</p></div>
      <div><h3>${hint("Value kept after 3 years", HELP.valueKept)}</h3><div id="hr-kept"></div>
        <p class="muted small">Above 0: picks there have been underpriced on draft day (buy). Below: overpriced (sell before the draft).</p></div>
    </div>
    <div class="scroll"><table data-nosort><thead><tr><th>Picks</th><th class="num">Hit</th><th class="num">Bust</th><th class="num">Draft day</th><th class="num">3 years later (avg.)</th>
      <th class="num">${hint("Value kept", HELP.valueKept)}</th><th class="num">Price today</th></tr></thead>
      <tbody>${H.slot_tiers.map(t => `<tr><td><b>${t.label}</b></td><td class="num">${Math.round(t.hit)}%</td><td class="num">${Math.round(t.bust)}%</td>
        <td class="num">${fmt(t.draft_day)}</td><td class="num">${fmt(t.mean_later)}</td>
        <td class="num ${t.payoff >= 1.15 ? "delta-pos" : t.payoff <= 0.85 ? "delta-neg" : ""}">${Math.round(t.payoff * 100)}%</td><td class="num">${fmt(t.price_now)}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted small">Draft day and 3 years later are what the players taken there were worth (average), in the app's value scale. Price today is the market's current price for a next-year pick in that range.
      Your own picks are priced from the season simulation's odds of landing in each slot; see <a href="#/draftprep">Upcoming draft</a>.</p></div>
  <div class="card"><h2>By NFL draft capital</h2>
    <p class="muted small">Where a player went in the NFL draft is the strongest single predictor of a hit. Every QB/RB/WR/TE drafted ${H.capital.from}–${H.capital.to} (${Object.values(H.capital.positions).reduce((a, p) => a + p.n, 0).toLocaleString()} players), same definitions, first ${H.capital.window} seasons.
      Rookies in their first three seasons get these odds in their player notes, and the draft board shows them once a class is drafted.</p>
    <div class="grid g2">
      <div><h3>Hit rate by overall NFL pick</h3><div id="hr-cap-legend"></div><div id="hr-cap"></div></div>
      <div><table data-nosort><thead><tr><th>Overall pick</th>${["QB", "RB", "WR", "TE"].map(p => `<th class="num">${posBadge(p)}</th>`).join("")}</tr></thead>
        <tbody>${H.capital.positions.QB.ranges.map((r, i) => `<tr><td>${r.label}</td>${["QB", "RB", "WR", "TE"].map(p => {
          const x = H.capital.positions[p].ranges[i];
          return `<td class="num">${x.n ? `<b>${Math.round(x.hit)}%</b> <span class="muted small">/ ${Math.round(x.bust)}% · ${x.n}</span>` : "–"}</td>`;
        }).join("")}</tr>`).join("")}</tbody></table>
        <p class="muted small">Hit % / bust % · players. Running backs keep decent odds into the 2nd round; receivers are the least sure thing even in the top 10, and fall off fast after the 1st.</p></div>
    </div></div>
  <div class="card"><h2>How long value lasts</h2>
    <div class="grid g2">
      <div><h3>${hint("Still a starter", HELP.stillStarting)}, by year of career</h3><div id="hr-legend-a"></div><div id="hr-long"></div>
        <p class="muted small">NFL draft picks ${H.longevity.from}–${H.longevity.to} who had at least one starter season, followed for ${H.longevity.years} seasons.</p></div>
      <div><h3>${hint("Dynasty value kept", HELP.valueHeld)}, years after the draft</h3><div id="hr-legend-b"></div><div id="hr-value"></div>
        <p class="muted small">Rookie picks from the ${H.classes[0]}+ classes; later years rest on fewer classes (${H.value_curve.reduce((s, p) => s + p.n[H.value_years], 0)} picks reach year ${H.value_years}).</p></div>
    </div>
    <table data-nosort><thead><tr><th>Position</th><th class="num">Players who hit</th><th class="num">Starter seasons (typical)</th><th class="num">Average</th><th class="num">Best year</th><th class="num">Half as many starting by</th></tr></thead>
      <tbody>${L.map(p => `<tr><td>${posBadge(p.pos)}</td><td class="num">${p.n}</td><td class="num">${p.median_seasons}</td><td class="num">${p.mean_seasons}</td>
        <td class="num">year ${p.peak_year}</td><td class="num">${p.half_life ? `year ${p.half_life}` : `after year ${H.longevity.years}`}</td></tr>`).join("")}</tbody></table>
    <p class="small">Running backs start fast and fade fast; receivers and quarterbacks keep producing for years. For a rebuild, a rookie RB's best seasons may come before your window opens, while a WR or QB's are still ahead.</p></div>
  <div class="card"><h2>Every pick</h2><p class="muted small">Ranked by draft-day value within each class. Classes with fewer than ${H.window} seasons are "so far".</p>
    ${H.classes.slice().reverse().map(c => {
      const ps = byClass[c] || [], done = ps[0]?.complete;
      const seasons = ps[0]?.seasons || 0;
      const tally = OUTCOME_KEYS.filter(k => done || k !== "bust").map(k => `${ps.filter(p => p.outcome === k).length} ${OUTCOME[k].label.toLowerCase()}`).join(" · ");
      return `<details><summary><b>${c}</b> <span class="muted small">${done ? tally : seasons ? `${seasons} season${seasons === 1 ? "" : "s"} so far · ${tally}` : "no NFL seasons yet"}</span></summary>
        <div class="scroll"><table data-nosort><thead><tr><th>Pick</th><th>Player</th><th>Outcome</th><th>Best finish</th><th class="num">Value now</th></tr></thead><tbody>
        ${ps.map(p => `<tr><td>${p.label}</td><td>${posBadge(p.pos)} ${p.sleeper_id ? playerLink(p.sleeper_id, p.name) : esc(p.name)}</td>
          <td>${p.seasons ? `<span class="badge ${OUTCOME[p.outcome].cls}">${OUTCOME[p.outcome].label}</span>${done ? "" : ' <span class="muted small">so far</span>'}` : '<span class="muted small">no seasons yet</span>'}</td>
          <td class="small">${finish(p)}</td><td class="num">${p.value_now ? fmt(p.value_now) : "–"}</td></tr>`).join("")}</tbody></table></div></details>`;
    }).join("")}</div>`;
}

function drawHitRates(H) {
  const colors = OUTCOME_KEYS.map((_, i) => `var(--age-${4 - i})`), onColors = OUTCOME_KEYS.map((_, i) => `var(--on-age-${4 - i})`);
  const labels = Object.fromEntries(OUTCOME_KEYS.map(k => [k, OUTCOME[k].label]));
  const bar = x => ({ parts: Object.fromEntries(OUTCOME_KEYS.map(k => [k, x[k] || 0])), tip: Object.fromEntries(OUTCOME_KEYS.map(k => [k, `${x.counts[k]} of ${x.n} picks`])) });
  const drawRound = () => $("#hr-round") && stackedBars($("#hr-round"), {
    rows: H.by_round.flatMap(r => [{ label: `${ord(r.round)} round`, ...bar(r) }, ...r.tiers.map(t => ({ label: t.label, ...bar(t) }))]),
    keys: OUTCOME_KEYS, labels, max: 100, colors, onColors, title: "Rookie pick outcomes by round and slot" });
  const drawPos = () => $("#hr-pos") && stackedBars($("#hr-pos"), {
    rows: H.by_pos.map(p => ({ label: p.pos, ...bar(p) })), keys: OUTCOME_KEYS, labels, max: 100, colors, onColors, title: "Rookie pick outcomes by position" });
  const line = (id, values, n, xl, title) => {
    const host = $(id);
    if (!host) return;
    const dates = Array.from({ length: n }, (_, k) => `${2000 + k}-01-01`);
    lineChart(host, { dates, xLabels: xl, title, height: 240, format: v => Math.round(v) + "%",
      series: values.map(v => ({ id: v.pos, label: v.pos, values: v.vals, highlight: true, color: `var(--series-${POS_SERIES[v.pos]})` })) });
  };
  const leg = H.by_pos.map(p => ({ label: p.pos, color: `var(--series-${POS_SERIES[p.pos]})` }));
  ["#hr-legend-a", "#hr-legend-b"].forEach(id => { if ($(id)) $(id).innerHTML = legendHTML(leg); });
  $$(".hr-legend-o").forEach(el => (el.innerHTML = legendHTML(OUTCOME_KEYS.map((k, i) => ({ label: OUTCOME[k].label, color: colors[i], rect: true })))));
  const drawLong = () => line("#hr-long", H.longevity.positions.map(p => ({ pos: p.pos, vals: p.share })), H.longevity.years,
    Array.from({ length: H.longevity.years }, (_, k) => `Yr ${k + 1}`), "Share still starting by year of career");
  const drawValue = () => line("#hr-value", H.value_curve.map(p => ({ pos: p.pos, vals: p.held })), H.value_years + 1,
    Array.from({ length: H.value_years + 1 }, (_, k) => k ? `Yr ${k}` : "Draft"), "Dynasty value kept by years after the draft");
  const slots = c => Array.from({ length: c.hit.length }, (_, i) => `${Math.floor(i / H.teams) + 1}.${String(i % H.teams + 1).padStart(2, "0")}`);
  if ($("#hr-slot-legend")) $("#hr-slot-legend").innerHTML = legendHTML([{ label: "Hit", color: "var(--series-1)" }, { label: "Bust", color: "var(--series-2)" }]);
  const drawSlot = () => {
    const host = $("#hr-slot");
    if (!host) return;
    const xl = slots(H.curves);
    lineChart(host, { dates: xl.map((_, k) => `${2000 + k}-01-01`), xLabels: xl, height: 240, format: v => Math.round(v) + "%", title: "Hit and bust rate by draft slot",
      series: [{ id: "hit", label: "Hit", values: H.curves.hit, highlight: true, color: "var(--series-1)" },
               { id: "bust", label: "Bust", values: H.curves.bust, highlight: true, color: "var(--series-2)" }] });
  };
  const drawKept = () => $("#hr-kept") && divergingColumns($("#hr-kept"), { height: 220, xLabel: "Picks", title: "Value kept after 3 years by slot range",
    items: H.slot_tiers.map(t => ({ label: t.label.replace(/–\d\./, "–"), value: Math.round((t.payoff - 1) * 100),
      tip: [{ color: t.payoff >= 1 ? "var(--div-s2)" : "var(--div-n2)", value: `${Math.round(t.payoff * 100)}% kept`, label: `${t.label} · ${t.n_value} picks` }] })) });
  if ($("#hr-cap-legend")) $("#hr-cap-legend").innerHTML = legendHTML(leg);
  const drawCap = () => {
    const host = $("#hr-cap"), g = H.capital.grid;
    if (!host) return;
    lineChart(host, { dates: g.map((_, k) => `${2000 + k}-01-01`), xLabels: g.map(String), height: 240, format: v => Math.round(v) + "%",
      title: "Hit rate by overall NFL draft pick",
      series: ["QB", "RB", "WR", "TE"].map(p => ({ id: p, label: p, values: H.capital.positions[p].hit, highlight: true, color: `var(--series-${POS_SERIES[p]})` })) });
  };
  [drawRound, drawPos, drawLong, drawValue, drawSlot, drawKept, drawCap].forEach(f => f());
  onResize(drawRound, drawPos, drawLong, drawValue, drawSlot, drawKept, drawCap);
}

// ---------------------------------------------------------------- calendar
async function viewCalendar() {
  const C = await cachedApi("calendar", "/api/calendar");
  const KIND = { league: ["League", "res-even"], picks: ["Picks", "acc-Possible"], players: ["Players", "acc-Likely"] };
  const byMonth = {};
  for (const e of C.events) (byMonth[e.date.slice(0, 7)] ||= []).push(e);
  const monthName = k => { const d = new Date(k + "-01T00:00"); return `${d.toLocaleString(undefined, { month: "long" })} ${d.getFullYear()}`; };
  return `<div class="card"><h1>Calendar</h1>
    <p class="muted">Your league's key dates through next year's rookie draft, and what to do at each one. "Around" dates are estimates: typical months from past seasons, the NFL draft's usual week, and your rookie draft from last year's date.
      ${C.week ? `It's week ${C.week}.` : ""}</p></div>
  ${Object.entries(byMonth).map(([m, es]) => `<div class="card"><h2>${monthName(m)}</h2>
    ${es.map(e => `<div class="row" style="align-items:flex-start;gap:14px;margin:10px 0">
      <div style="min-width:76px"><b>${e.approx ? '<span class="muted small">around</span><br>' : ""}${shortDate(e.date)}</b></div>
      <div style="flex:1"><div><b>${esc(e.title)}</b> <span class="badge ${KIND[e.kind][1]}">${KIND[e.kind][0]}</span></div>
        <div class="small">${esc(e.what)}${e.link ? ` <a href="${e.link}">Open →</a>` : ""}</div></div></div>`).join("")}</div>`).join("")
    || '<div class="card"><p class="muted">Nothing on the calendar yet.</p></div>'}`;
}

// ---------------------------------------------------------------- roster after a set of trades
// A year's projected starting lineup before and after, a draft target for each pick, the rest
// of the roster and what left. V is one roster view from the server (future.roster_view).
Object.assign(HELP, {
  ppw: "Expected fantasy points per week in this league's scoring. A player's projected dynasty value that year (along the age curves) becomes points the way it does for players at his position, value and age this season. Weeks a player doesn't play count as 0, so a backup projects near 0, and late in a career there's a growing chance he's done. This season uses redraft values. A rough guide: injuries and breakouts aren't in it.",
  depth: "Starters miss weeks: byes and injuries, about 10-16% of them depending on the position (from this season's games played by each position's top players). In those weeks the best player on your bench who fits that slot starts, or a waiver pickup when nobody on your bench beats the wire. Those points are part of the lineup's projection. One backup can cover several starters, since they rarely miss the same week, so a third QB is worth something in superflex and a fourth almost nothing.",
  draftTargets: "Each pick drafted by then plays as a rookie at the position that adds most to that year's lineup: that's its target. The projection is a typical rookie's at that pick's value, so a hit does better and a bust worse. Hit rates come from past rookie classes. Prospect names are KeepTradeCut's devy rankings, from about where the pick is projected to land (# = rank in the class); who's really there is a guess, and Draft › Prep has the mock drafts.",
  startingQb: "A QB projected to score at least as much as the 30th-best QB does now: roughly an NFL starter. Plans never leave you fewer of these than your lineup needs (two in superflex) unless you already have fewer. A pick counts when the plan has you draft a QB with it.",
  franchiseChange: "Franchise score: everything you own (players, and picks in the next 3 drafts) at today's values, vs. the league average (100). Trades move value between teams, so the average doesn't change. A proposed plan gives up no more than your setting (5 points unless you change it).",
});
const SLOT_SHORT = s => String(s).replace("SUPER_FLEX", "SF").replace("WRRB_FLEX", "W/R").replace("REC_FLEX", "W/T").replace("FLEX", "Flex");
const ppw = v => (v == null ? "–" : (+v).toFixed(1));
const newBadge = e => (e && e.new ? ' <span class="badge acc-Likely">new</span>' : "");
function rosterViewHTML(V) {
  const when = V.year === "Now" ? "this season" : `in ${esc(V.year)}`;
  const who = e => e.kind === "wire" ? '<span class="muted">a waiver pickup</span>'
    : e.kind === "pick" ? `${esc(e.name)} <span class="muted small">as a ${esc(e.pos)}</span>` : `${posBadge(e.pos)} ${pName(e)}`;
  const was = e => `${esc(e.name)}${e.kind === "pick" ? ` (${esc(e.pos)})` : ""}, ${ppw(e.pts)}`;
  const key = e => `${e.kind}:${e.id}`;
  const starting = new Set(V.slots.filter(s => s.after).map(s => key(s.after)));
  const lineup = V.slots.map(s => {
    const a = s.after, b = s.before, moved = b && !starting.has(key(b));  // only who loses a starting spot
    // Who plays in the weeks he misses: a column on wide screens, a line under him on phones.
    const bk = a && a.backup ? `<span title="Starts in the ~${a.miss}% of weeks ${esc(a.name)} misses">${a.backup.name ? `${esc(a.backup.name)}${a.backup.kind === "pick" ? ` <span class="muted">as a ${esc(a.backup.pos)}</span>` : ""}` : '<span class="muted">waivers</span>'} <span class="muted">${ppw(a.backup.pts)}</span></span>` : "";
    return `<tr${a && a.new ? ' class="ra-new"' : ""}><td class="ra-slot">${esc(SLOT_SHORT(s.slot))}</td>
      <td>${a ? who(a) : '<span class="muted">nobody</span>'}${newBadge(a)}${a && a.age != null ? ` <span class="muted small">age ${Math.floor(a.age)}</span>` : ""}
        ${moved ? `<div class="muted small">instead of ${was(b)}</div>` : ""}${bk ? `<div class="small ra-bk-inline">Backup: ${bk}</div>` : ""}</td>
      <td class="num">${a ? ppw(a.pts) : "–"}</td>
      <td class="small ra-backup">${bk}</td></tr>`;
  }).join("");
  const q = V.qb;
  const qbs = `${hint("Starting-caliber QBs", HELP.startingQb)}: <b>${q.after}</b>${q.after !== q.before ? ` (${q.before} without it)` : ""} of ${q.need} needed${q.from_picks ? `, ${q.from_picks} from the draft` : ""}.`;
  const plays = V.picks.filter(p => p.plays), later = V.picks.filter(p => !p.plays);
  const target = p => {
    if (!p.target) return `<li><b>${esc(p.name)}</b>${newBadge(p)}: best player available. Your lineup ${when} is set without him.</li>`;
    const inst = (p.instead || []).filter(x => x.name !== p.name);
    const parts = [`Draft a ${posBadge(p.target)}: he'd start at ${esc(SLOT_SHORT(p.slot))} ${when}, about ${ppw(p.pts)} points a week${inst.length ? ` (instead of ${inst.map(was).join("; ")})` : ""}.`];
    if (p.hit) parts.push(`${Math.round(p.hit.hit)}% of round-${p.round} rookie ${esc(p.target)}s became fantasy starters within three years.`);
    if (p.prospects && p.prospects.length) parts.push(`${esc(p.target)}s ranked around this pick in the ${p.season} class: ${p.prospects.map(x => `${esc(x.name)} (#${x.rank})`).join(", ")}.`);
    return `<li><b>${esc(p.name)}</b>${newBadge(p)}. ${parts.join(" ")}</li>`;
  };
  const targeted = plays.filter(p => p.target), free = plays.filter(p => !p.target);
  return `<div class="ra">
    <p class="small">${hint("Projected starting lineup", HELP.ppw)} ${when}: <b>${ppw(V.points[0])} → ${ppw(V.points[1])}</b> points a week${V.depth ? `, ${ppw(V.depth[1])} of it from ${hint("bench depth", HELP.depth)}${V.depth[0] !== V.depth[1] ? ` (${ppw(V.depth[0])} without the trades)` : ""}` : ""}. ${qbs}</p>
    <div class="scroll"><table data-nosort class="ra-lineup"><thead><tr><th>Slot</th><th>Starter</th><th class="num">Pts/wk</th><th class="ra-backup">${hint("Backup", HELP.depth)}</th></tr></thead><tbody>${lineup}</tbody></table></div>
    <h3>${hint("Draft targets", HELP.draftTargets)}</h3>
    ${targeted.length ? `<ul class="ra-picks">${targeted.map(target).join("")}</ul>` : ""}
    ${free.length ? `<p class="small">${targeted.length ? "The rest" : "Your picks"}: best player available, since your lineup ${when} is set without them: ${free.map(p => `<b>${esc(p.name)}</b>${newBadge(p)}`).join(", ")}.</p>` : ""}
    ${plays.length ? "" : `<p class="muted small">None of your picks is drafted by then.</p>`}
    ${later.length ? `<p class="muted small">Drafted after ${V.year === "Now" ? "this season" : esc(V.year)}, so no help that year: ${later.map(p => esc(p.name)).join(", ")}. Trade capital, or keep them for later.</p>` : ""}
    <details class="note-fold"><summary>The rest of your roster (${V.bench.length})</summary>
      <div class="scroll"><table data-nosort><thead><tr><th>Player</th><th class="num">${V.year === "Now" ? "Age" : `Age in ${esc(V.year)}`}</th><th class="num">${hint("Pts/wk", HELP.ppw)}</th><th class="num">Value now</th></tr></thead>
        <tbody>${V.bench.map(e => `<tr><td>${posBadge(e.pos)} ${pName(e)}${newBadge(e)}</td><td class="num">${e.age != null ? Math.floor(e.age) : "–"}</td><td class="num">${ppw(e.pts)}</td><td class="num">${fmt(e.value)}</td></tr>`).join("")}</tbody></table></div></details>
    ${V.gone.length ? `<details class="note-fold"><summary>Traded away (${V.gone.length})</summary>
      <p class="small">${V.gone.map(g => `${g.kind === "player" ? posBadge(g.pos) + " " : ""}${pName(g)} <span class="muted">${fmt(g.value)}</span>`).join(" · ")}</p></details>` : ""}
  </div>`;
}

// ---------------------------------------------------------------- trade plan
// The plan lives on the server (per league), so every device sees the same one:
// { trades: [{ b, aGives, bGives, status: "todo" | "done" | "declined", at, acc, names, manager, stale }], goal, settings }.
// loadPlan() is the trades still to do, in order, with you as Team A. Load it first with await planStore().
const planKey = () => `plan:${state.ov?.config?.league_id || ""}`;  // where older versions kept it, in this browser
const plan$ = { data: null, loading: null, saving: null };
const planFromServer = S => ({ trades: (S.plan.trades || []).map(t => ({ b: t.b_rid, aGives: t.a_gives, bGives: t.b_gives, status: t.status || "todo",
  at: t.at, acc: t.acc, names: t.names || {}, manager: t.manager, stale: t.stale, when: t.when })), goal: S.plan.goal ?? null, saved: S.plan.saved, settings: S.settings });
const planToServer = t => ({ b_rid: t.b, a_gives: t.aGives, b_gives: t.bGives, status: t.status || "todo", at: t.at || null,
  acc: t.acc ?? null, names: t.names || {}, manager: t.manager || null });
const planToRef = t => ({ b_rid: t.b, a_gives: t.aGives, b_gives: t.bGives });
const mgrName = rid => (state.ov?.teams || []).find(t => t.roster_id === rid)?.manager;
const planNames = (t, refs) => refs.map(r => (t.names || {})[`${r.kind}:${r.id}`] || r.id).join(", ");  // plain text: escape it for HTML
const sameTrade = (x, y) => x.b === y.b && JSON.stringify(x.aGives) === JSON.stringify(y.aGives) && JSON.stringify(x.bGives) === JSON.stringify(y.bGives);
// A trade for the plan from a proposal, suggestion or evaluation: its sides, plus names (for when
// something later leaves the league) and the odds they'd accept when it was planned.
const planEntry = (b, give, get, extra = {}) => ({ b, aGives: give.map(a => ({ kind: a.kind, id: a.id })), bGives: get.map(a => ({ kind: a.kind, id: a.id })),
  names: Object.fromEntries([...give, ...get].filter(a => a.name).map(a => [`${a.kind}:${a.id}`, a.name])), ...extra });
async function planStore(force) {
  if (plan$.saving) await plan$.saving;
  if (plan$.data && !force) return plan$.data;
  if (!plan$.loading) plan$.loading = (async () => {
    let S = await api("/api/plan/saved");
    let local = [];
    try { local = JSON.parse(localStorage.getItem(planKey()) || "[]"); } catch { /* private mode */ }
    if (local.length && !S.plan.trades.length)  // a plan kept in this browser before plans moved to the server: move it up once
      S = await api("/api/plan/saved", { method: "PUT", body: { trades: local.map(planToServer), goal: null } });
    if (local.length) try { localStorage.removeItem(planKey()); } catch { /* private mode */ }
    plan$.data = planFromServer(S);
    return plan$.data;
  })().finally(() => { plan$.loading = null; });
  return plan$.loading;
}
function loadPlan() { return (plan$.data?.trades || []).filter(t => t.status === "todo"); }
// Set the trades still to do. Done and turned-down trades stay as history, unless fresh (a new plan).
function savePlan(todo, opts = {}) {
  const d = plan$.data || { trades: [], goal: null, settings: null };
  d.trades = [...(opts.fresh ? [] : d.trades.filter(t => t.status !== "todo")), ...todo.map(t => ({ ...t, status: "todo", stale: undefined }))];
  if ("goal" in opts) d.goal = opts.goal;
  plan$.data = d;
  return planPut();
}
function planPut() {
  const d = plan$.data;
  plan$.saving = api("/api/plan/saved", { method: "PUT", body: { trades: d.trades.map(planToServer), goal: d.goal ?? null } })
    .then(S => { plan$.data = { ...planFromServer(S), settings: d.settings || S.settings }; }, e => toast(`Couldn't save your plan: ${e.message}`))
    .finally(() => { plan$.saving = null; });
  return plan$.saving;
}

async function viewPlan() {
  await overview();
  const P = await planStore(true);  // fresh: trades may have gone through, or gone stale, since
  const plan = loadPlan();
  if (state.planGoal == null && P.goal) state.planGoal = P.goal;
  const head = `<div class="card"><h1>Trade plan</h1>
    <p class="muted">A rebuild is usually several trades. Add trades from <a href="#/trade">Evaluate</a> (you as Team A), or let the app propose a plan below, and see them together: whether they clash, and what they do to your season, your rebuild timeline and your roster.
      Trades run in order, so a later trade can send on something an earlier one brought in. Your plan is saved on the server, so your phone sees the same one, and a trade checks itself off when it goes through.</p></div>`;
  const extra = planNoticeHTML(P, plan) + planHistoryHTML(P);
  if (!plan.length) {
    setTimeout(() => { wirePlanNotices(); wirePropose(plan); }, 0);
    return head + extra + `<div class="card"><p class="muted">${P.trades.length ? "Nothing left to do in your plan." : "Your plan is empty."} Build a trade in <a href="#/trade">Evaluate</a> and click <b>Add to trade plan</b>, or let the app propose one below.</p></div>` + proposeCard(state.planGoal || "1");
  }
  const R = await api("/api/plan", { method: "POST", body: { trades: plan.map(planToRef), goal: P.goal } });
  setTimeout(() => wirePlan(plan, R), 0);
  const W = R.timing ? R.timing.trades : [];
  const list = xs => xs.map(a => `${a.kind === "player" ? posBadge(a.pos) + " " : ""}${pName(a)} <span class="muted small">${fmt(a.value)}</span>`).join("<br>") || '<span class="muted small">nothing</span>';
  // Only show a change that's visible at the displayed precision.
  const arrow = (b, a, f = fmt, better = (x, y) => x > y) => `${f(b)} → <b>${f(a)}</b>${f(a) !== f(b) ? ` <span class="small ${better(a, b) ? "delta-pos" : "delta-neg"}">${a - b > 0 ? "+" : ""}${f(a - b)}</span>` : ""}`;
  const T = R.timeline, C = R.composition, N = R.now;
  const p1 = v => (+v).toFixed(1);
  return head + extra + `
  ${R.problems.length ? `<div class="warnbox"><b>Check these:</b><ul class="notes">${R.problems.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
  ${R.conflicts.length ? `<div class="card"><h2>${hint("Overlapping trades", HELP.planOverlap)}</h2>${R.conflicts.map(c => overlapHTML(c, list)).join("")}</div>` : ""}
  <div class="tiles" style="margin:0 0 16px">
    <div class="tile"><div class="k">Market value</div><div class="v">${R.total.get - R.total.give >= 0 ? "+" : ""}${fmt(R.total.get - R.total.give)}</div><div class="d muted">${fmt(R.total.get)} in · ${fmt(R.total.give)} out</div></div>
    <div class="tile"><div class="k">Team-context gain</div><div class="v ${signCls(R.total.gain)}">${R.total.gain >= 0 ? "+" : ""}${fmt(R.total.gain)}</div><div class="d muted">sum over the trades</div></div>
    ${franchiseTile(R.franchise)}
    ${T.years.slice(1).map((y, i) => `<div class="tile ${T.rank[1][i + 1] <= T.playoff_teams ? "mine" : ""}"><div class="k">${esc(y)} rank</div><div class="v">#${T.rank[0][i + 1]} → #${T.rank[1][i + 1]}</div>
      <div class="d muted">${ppw(T.strength[0][i + 1])} → ${ppw(T.strength[1][i + 1])} points a week</div>
      ${T.odds ? `<div class="d muted">playoff odds ${oddsPct(T.odds[0][i + 1])} → ${oddsPct(T.odds[1][i + 1])}</div>` : ""}</div>`).join("")}
  </div>
  <div class="card"><h2>Trades, in order</h2>
    ${R.timing ? scheduleHTML(R.timing.schedule, R.timing.locked) : ""}
    <div class="scroll"><table data-nosort><thead><tr><th>#</th><th>With</th><th>You give</th><th>You get</th><th class="num">Market</th><th class="num">Your gain</th><th class="num">They accept</th><th>${hint("When", HELP.planTiming)}</th><th></th></tr></thead>
      <tbody>${R.trades.map((t, i) => `<tr><td>${i + 1}</td>${t.skipped ? `<td colspan="7" class="muted">${esc(t.manager || "")}: skipped (see above)</td>` : `
        <td><a href="#/team/${t.roster_id}">${esc(t.manager)}</a></td><td>${list(t.give)}</td><td>${list(t.get)}</td>
        <td class="num ${signCls(t.market_pct)}">${pct(t.market_pct, 0)}</td><td class="num ${signCls(t.gain_pct)}">${pct(t.gain_pct, 0)}</td>
        <td class="num">~${t.acceptance}% <div class="muted small">${esc(t.acceptance_label)}</div>${plan[i] && plan[i].acc != null && Math.abs(plan[i].acc - t.acceptance) >= 10 ? `<div class="muted small">was ~${Math.round(plan[i].acc)}% when planned</div>` : ""}</td>
        <td class="small">${W[i] ? `${whenBadge(W[i])}${W[i].when ? `<div class="muted small">${esc(W[i].when)}</div>` : ""}` : "–"}</td>`}
        <td class="small"><button data-up="${i}" ${i ? "" : "disabled"} aria-label="Move up">↑</button> <button data-down="${i}" ${i < R.trades.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button>
          <button data-edit="${i}">Edit</button> <button data-remove="${i}">Remove</button>${t.skipped ? "" : ` <button data-declined="${i}" title="Log it as turned down and take it out of the plan">They said no</button>`}</td></tr>`).join("")}</tbody></table></div>
    ${W.some(w => w && w.notes && w.notes.length) ? `<details class="note-fold"><summary>Why these times</summary><ul class="notes">${W.map((w, i) => w && w.notes && w.notes.length ? `<li><b>Trade ${i + 1}</b> (${esc(w.label.toLowerCase())}): ${w.notes.map(esc).join(" ")}</li>` : "").join("")}</ul></details>` : ""}
    <div class="row"><button id="plan-clear">Clear plan</button><span class="muted small">Edit opens the trade in Evaluate and takes it out of the plan; add it back when you're done.</span></div></div>
  <div class="grid g2">
    <div class="card"><h2>Rebuild timeline</h2><div class="scroll"><table data-nosort><thead><tr><th>Year</th><th class="num">${hint("Points a week", HELP.strength)}</th><th class="num">Rank</th><th class="num">${hint("Playoff odds", HELP.planOdds)}</th><th class="num">Playoff line</th></tr></thead>
      <tbody>${T.years.map((y, i) => `<tr><td><b>${esc(y)}</b></td><td class="num">${arrow(T.strength[0][i], T.strength[1][i], p1)}</td>
        <td class="num">#${T.rank[0][i]} → <b>#${T.rank[1][i]}</b></td>
        <td class="num">${T.odds && T.odds[0][i] != null ? `${oddsPct(T.odds[0][i])} → <b>${oddsPct(T.odds[1][i])}</b>` : "–"}</td><td class="num">${p1(T.playoff_line[i])}</td></tr>`).join("")}</tbody></table></div>
      <p class="muted small">Other teams' rosters change too where they're in the plan. Top ${T.playoff_teams} make the playoffs.</p></div>
    <div class="card"><h2>This season</h2>${N ? `<table data-nosort><tbody>
      <tr><td>Playoff odds</td><td class="num">${arrow(N.playoff_pct[0], N.playoff_pct[1], v => Math.round(v) + "%")}</td></tr>
      <tr><td>Title odds</td><td class="num">${arrow(N.title_pct[0], N.title_pct[1], v => Math.round(v) + "%")}</td></tr>
      <tr><td>Projected points per week</td><td class="num">${arrow(N.weekly_proj[0], N.weekly_proj[1], p1)}</td></tr>
      <tr><td>Your own 1st (projected slot)</td><td class="num">${arrow(N.avg_slot[0], N.avg_slot[1], p1, (x, y) => x < y)}${N.own_first_owner ? `<div class="muted small">traded to ${esc(N.own_first_owner)}</div>` : ""}</td></tr>
      </tbody></table>` : '<p class="muted">The regular season is over.</p>'}</div>
  </div>
  <div class="grid g2">
    <div class="card"><h2>Roster</h2><table data-nosort><tbody>
      ${["QB", "RB", "WR", "TE"].map(p => `<tr><td>${posBadge(p)} value</td><td class="num">${arrow(C.before.pos[p], C.after.pos[p])}</td></tr>`).join("")}
      <tr><td>Pick capital</td><td class="num">${arrow(C.before.picks, C.after.picks)}</td></tr>
      <tr><td>Players</td><td class="num">${arrow(C.before.players, C.after.players, String, () => true)}</td></tr>
      <tr><td>Age (value-weighted)</td><td class="num">${arrow(C.before.age, C.after.age, p1, (x, y) => x < y)}</td></tr></tbody></table></div>
    <div class="card"><h2>Next offseason</h2><table data-nosort><tbody>
      <tr><td>Active roster (limit ${R.roster.limit})</td><td class="num">${arrow(R.roster.before.active, R.roster.after.active, String, (x, y) => x < y)}</td></tr>
      <tr><td>Cuts needed</td><td class="num">${arrow(R.roster.before.over, R.roster.after.over, String, (x, y) => x < y)}</td></tr></tbody></table>
      ${R.roster.after.cuts.length ? `<p class="small">First in line to cut: ${R.roster.after.cuts.map(esc).join(", ")}. <a href="#/roster">Roster room →</a></p>` : ""}</div>
  </div>
  ${planRosterCard(R)}
  <div class="card" id="plan-next"><h2>${hint("Next trades", HELP.planNext)}</h2><p class="muted small">Finding trades that build on this plan…</p></div>
  ${proposeCard(state.planGoal || "1")}`;
}

// Franchise score before and after, as a tile.
const franchiseTile = F => F ? `<div class="tile"><div class="k">${hint("Franchise score", HELP.franchiseChange)}</div>
  <div class="v">${F.score[0]} → ${F.score[1]}</div><div class="d muted">#${F.rank[0]} → #${F.rank[1]} of ${F.teams}</div></div>` : "";

// Your roster after the saved plan, one year at a time (default: the proposal goal's year).
const PLAN_YEAR = { now: 0, 1: 1, 2: 2, 3: 3, "franchise-0": 0, "franchise-1": 1, "franchise-2": 2, "franchise-3": 3 };
function planRosterCard(R) {
  if (!R.rosters || !R.rosters.length) return "";
  const yi = Math.min(state.planRosterYear ?? PLAN_YEAR[plan$.data?.goal || state.planGoal || "1"] ?? 1, R.rosters.length - 1);
  return `<div class="card" id="plan-roster"><div class="row spread"><h2>Your roster after the plan</h2>
      <div class="row" role="group" aria-label="Year">${R.rosters.map((V, i) => `<button class="chip ${i === yi ? "on" : ""}" data-ry="${i}" aria-pressed="${i === yi}">${V.year === "Now" ? "This season" : esc(V.year)}</button>`).join("")}</div></div>
    <div id="plan-roster-body">${rosterViewHTML(R.rosters[yi])}</div></div>`;
}

HELP.planNext = "Trade suggestions (the same model as Find trades) run on the league as your plan leaves it: everyone's rosters after the trades, with lineups, needs and surpluses redone. Values, tendencies and windows are today's. Players and picks the plan already moves are left out.";
async function loadPlanNext(plan) {
  let R;
  try { R = await api("/api/plan/next", { method: "POST", body: { trades: plan.map(t => ({ b_rid: t.b, a_gives: t.aGives, b_gives: t.bGives })) } }); }
  catch (e) { const h = $("#plan-next"); if (h) h.innerHTML = `<h2>Next trades</h2><div class="warnbox">${esc(e.message)}</div>`; return; }
  const host = $("#plan-next");
  if (!host) return;
  host.innerHTML = `<h2>${hint("Next trades", HELP.planNext)}</h2>
    <p class="muted small">If ${R.applied === 1 ? "this trade goes" : `these ${R.applied} trades go`} through${R.needs.length ? `, your biggest needs become ${R.needs.map(posBadge).join(" ")}` : ""}. Trades that would work next:</p>
    ${R.suggestions.length ? R.suggestions.map((s, i) => `<div class="row spread" style="margin-top:12px"><h3 style="margin:0"><a href="#/team/${s.roster_id}">${esc(s.manager)}</a> ${windowBadge(s.window)}</h3>
        <button class="primary small" data-next="${i}">Add to plan</button></div>${suggestionCard(s, s.roster_id)}`).join("")
      : '<p class="muted">No trades found that help you and that they would plausibly accept.</p>'}
    <p class="muted small">"Open in evaluator" scores the trade on today's rosters, so its numbers can differ from these.</p>`;
  $$("[data-next]").forEach(b => b.onclick = () => {
    const s = R.suggestions[+b.dataset.next];
    savePlan([...plan, planEntry(s.roster_id, s.give, s.get, { acc: s.eval?.sides?.[1]?.acceptance ?? null, manager: s.manager })]);
    toast(`Added to your trade plan (${plan.length + 1} trades)`);
    route();
  });
}

HELP.planOverlap = "Two trades that both send out (or both bring in) the same player or pick can't both happen. Each is run as your plan without the other. The pick is the one with the higher expected gain: your team-context gain times the chance they accept.";
// Two trades that use the same asset, side by side, with which one to keep and why.
function overlapHTML(c, list) {
  const [A, B] = c.options, n = o => `Trade ${o.index + 1}`;
  const head = `<p><b>${n(A)}</b> and <b>${n(B)}</b> both use ${c.shared.map(esc).join(", ")}.</p>`;
  if (c.pick == null) return `<div class="sugg">${head}<p class="muted small">${esc(c.note)}</p></div>`;
  const best = c.pick === A.index ? A : B, other = best === A ? B : A;
  // Bold the better value in each row; higher is better unless lower = true.
  const row = (label, f, get, lower = false) => {
    const [a, b] = [get(A), get(B)];
    const win = a == null || b == null || a === b ? null : (lower ? a < b : a > b) ? 0 : 1;
    return `<tr><td>${label}</td>${[a, b].map((v, i) => `<td class="num">${i === win ? `<b>${f(v)}</b>` : f(v)}</td>`).join("")}</tr>`;
  };
  const sgn = v => `${v > 0 ? "+" : ""}${fmt(v)}`;
  const verdict = best.expected <= 0 ? `Neither is a gain for you once the chance they say no is counted; <b>${n(best)}</b> costs you less.`
    : c.close ? `Close call: <b>${n(best)}</b> with ${esc(best.manager)} edges it.`
    : `Go with <b>${n(best)}</b> with ${esc(best.manager)}.`;
  return `<div class="sugg">${head}
    <div class="scroll"><table data-nosort><thead><tr><th></th>${[A, B].map(o => `<th class="num">${n(o)} · ${esc(o.manager)}${o === best ? ' <span class="badge acc-Likely">pick</span>' : ""}</th>`).join("")}</tr></thead><tbody>
      <tr><td>You give</td>${[A, B].map(o => `<td class="num small">${list(o.give)}</td>`).join("")}</tr>
      <tr><td>You get</td>${[A, B].map(o => `<td class="num small">${list(o.get)}</td>`).join("")}</tr>
      ${row(hint("Your gain", HELP.teamValue), sgn, o => o.gain)}
      ${row("Market", v => pct(v, 0), o => o.market_pct)}
      ${row("They accept", v => `~${v}%`, o => o.acceptance)}
      ${row(hint("Expected gain", HELP.planOverlap), sgn, o => o.expected)}
      ${A.years.slice(1).map((y, k) => row(`${esc(y)} rank`, v => `#${v}`, o => o.ranks[k + 1], true)).join("")}
      ${A.playoff_pct != null ? row("Playoff odds", v => `${Math.round(v)}%`, o => o.playoff_pct) : ""}
      ${row("Cuts next offseason", String, o => o.cuts, true)}
    </tbody></table></div>
    <p style="margin-top:8px">${verdict}</p>
    <ul class="notes">${c.reasons.pick.map(r => `<li>${esc(r)}</li>`).join("")}</ul>
    ${c.reasons.other.length ? `<div class="small" style="margin-top:6px"><b>In favor of ${n(other)}:</b></div><ul class="notes">${c.reasons.other.map(r => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
    <div class="row" style="margin-top:6px">${[best, other].map(o => `<button class="${o === best ? "primary" : ""}" data-keep="${o.index}" data-drop="${(o === A ? B : A).index}">Keep ${n(o)}</button>`).join(" ")}
      <span class="muted small">Removes the other one from your plan.</span></div>
  </div>`;
}

function wirePlan(plan, R) {
  const save = p => { savePlan(p); route(); };
  $$("[data-ry]").forEach(b => b.onclick = () => {
    state.planRosterYear = +b.dataset.ry;
    $$("[data-ry]").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
    const host = $("#plan-roster-body");
    if (host && R) host.innerHTML = rosterViewHTML(R.rosters[+b.dataset.ry]);
  });
  $$("[data-keep]").forEach(b => b.onclick = () => save(plan.filter((_, i) => i !== +b.dataset.drop)));
  $$("[data-remove]").forEach(b => b.onclick = () => save(plan.filter((_, i) => i !== +b.dataset.remove)));
  $$("[data-up]").forEach(b => b.onclick = () => { const i = +b.dataset.up, p = [...plan]; [p[i - 1], p[i]] = [p[i], p[i - 1]]; save(p); });
  $$("[data-down]").forEach(b => b.onclick = () => { const i = +b.dataset.down, p = [...plan]; [p[i + 1], p[i]] = [p[i], p[i + 1]]; save(p); });
  $$("[data-edit]").forEach(b => b.onclick = () => {
    const i = +b.dataset.edit, t = plan[i];
    savePlan(plan.filter((_, j) => j !== i));
    openInEvaluator({ b: t.b, aGives: t.aGives, bGives: t.bGives });
  });
  $$("[data-declined]").forEach(b => b.onclick = () => planDeclined(plan, +b.dataset.declined));
  const c = $("#plan-clear");
  if (c) c.onclick = () => { if (confirm("Clear every trade from your plan?")) { savePlan([], { fresh: true, goal: null }); route(); } };
  wirePlanNotices();
  loadPlanNext(plan);
  wirePropose(plan);
}

// What needs a look: trades gone stale (something in them has moved), or one just turned down.
function planNoticeHTML(P, plan) {
  const out = [], stale = plan.map((t, i) => [t, i]).filter(([t]) => t.stale && t.stale.length);
  const can = !!P.goal, toward = can ? `toward ${esc(goalLabel(P.goal))}` : "";
  if (stale.length) {
    const i0 = stale[0][1];
    out.push(`<div class="warnbox"><b>Your plan needs a look.</b><ul class="notes">${stale.map(([t, i]) => `<li>Trade ${i + 1} with ${esc(t.manager || mgrName(t.b) || "them")}: ${t.stale.map(esc).join(" ")}</li>`).join("")}</ul>
      <div class="row" style="margin-top:6px">${can ? `<button class="primary" data-rebuild="${i0}">Rebuild the plan from trade ${i0 + 1}</button>` : ""}<button data-drop-stale>Remove ${stale.length === 1 ? "it" : "them"}</button>
        <span class="muted small">${can ? `Keeps the trades before it and finds new ones ${toward}.` : "Or find replacements in Propose a plan below."}</span></div></div>`);
  }
  const d = state.planDeclinedAt;
  if (d && !stale.length) {
    out.push(`<div class="card plan-notice"><p><b>Trade ${d.index + 1} with ${esc(d.manager)}</b> is logged as turned down (their trade profile learns from it) and out of your plan.</p>
      <div class="row">${can ? `<button class="primary" data-rebuild="${d.index}">Rebuild the rest of the plan</button>` : ""}<button data-dismiss-declined>Dismiss</button>
        <span class="muted small">${can ? `Keeps the trades before it and finds new ones ${toward}; that deal won't come back.` : "Find a replacement in Propose a plan below."}</span></div></div>`);
  }
  return out.join("");
}
// Trades that went through (checked off when the players and picks moved) and ones turned down.
function planHistoryHTML(P) {
  const done = P.trades.filter(t => t.status === "done"), no = P.trades.filter(t => t.status === "declined");
  if (!done.length && !no.length) return "";
  const line = t => `<li>${esc(t.manager || mgrName(t.b) || "")}: ${esc(planNames(t, t.aGives))} for ${esc(planNames(t, t.bGives))}${t.at ? ` <span class="muted small">· ${esc(shortDate(t.at))}</span>` : ""}</li>`;
  return `<div class="card"><h2>Plan progress</h2>
    ${done.length ? `<p class="small"><b>Done (${done.length})</b>, checked off when the players and picks moved:</p><ul class="notes plan-done">${done.map(line).join("")}</ul>` : ""}
    ${no.length ? `<details class="note-fold"><summary>Turned down (${no.length})</summary><ul class="notes">${no.map(line).join("")}</ul></details>` : ""}
    <div class="row"><button data-clear-history>Clear these</button></div></div>`;
}
function wirePlanNotices() {
  $$("[data-rebuild]").forEach(b => b.onclick = () => planRebuild(+b.dataset.rebuild, b));
  const ds = $("[data-drop-stale]");
  if (ds) ds.onclick = () => { savePlan(loadPlan().filter(t => !(t.stale && t.stale.length))); route(); };
  const dd = $("[data-dismiss-declined]");
  if (dd) dd.onclick = () => { state.planDeclinedAt = null; route(); };
  const ch = $("[data-clear-history]");
  if (ch) ch.onclick = () => { plan$.data.trades = loadPlan(); planPut().then(route); };
}
// They turned it down: log it (their trade profile learns from it) and take it out of the plan.
async function planDeclined(plan, i) {
  const t0 = plan[i], who = t0.manager || mgrName(t0.b) || "them";
  if (!confirm(`Did ${who} turn down trade ${i + 1}? It's logged as a declined offer, which their trade profile learns from, and taken out of your plan.`)) return;
  toast("Logging it and updating their profile…");
  try {
    await api("/api/offers", { method: "POST", body: { b_rid: t0.b, a_gives: t0.aGives, b_gives: t0.bGives, date: localToday(), sent_by: "me", outcome: "declined", note: "From the trade plan" } });
    invalidate();
  } catch (e) { toast(`Couldn't log the offer (${e.message}); it's still out of your plan.`); }
  // The plan as it is now (it may have been saved again since this page was drawn): find the trade by what's in it.
  const k = loadPlan().findIndex(x => sameTrade(x, t0));
  if (k >= 0) {
    const t = loadPlan()[k];
    t.status = "declined"; t.at = localToday();
    state.planDeclinedAt = { index: k, manager: who };
    await planPut();
  }
  route();
}
// Keep the trades before `from`, and find new ones after them toward the plan's goal (turned-down deals stay out).
async function planRebuild(from, btn) {
  const P = plan$.data, plan = loadPlan();
  const keep = plan.slice(0, from).filter(t => !(t.stale && t.stale.length));
  const ban = P.trades.filter(t => t.status === "declined").map(planToRef);
  if (btn) { btn.disabled = true; btn.textContent = planSettings().deep ? "Rebuilding (looking ahead)…" : "Rebuilding…"; }
  try {
    const R = await api("/api/plan/propose", { method: "POST", body: { ...planSettings(), goal: P.goal, prefix: keep.map(planToRef), ban } });
    await savePlan(R.trades.map(t => planEntry(t.b_rid, t.give, t.get, { acc: t.acceptance, manager: t.manager })));
    state.planDeclinedAt = null;
    const k = R.trades.length - keep.length;
    toast(k > 0 ? `Plan rebuilt: ${k} new trade${k === 1 ? "" : "s"} after the first ${keep.length}` : "No new trades fit; the plan keeps the trades before it.");
  } catch (e) { toast(e.message); }
  route();
}

// ---- a proposed plan for a goal year, with your settings
Object.assign(HELP, {
  planPropose: "A few trades picked to make you good in the year you choose, or to raise your franchise score (see its own help). Each trade says when to make it. The target is your projected starting lineup's points per week that year (the rebuild timeline's model: players age along the age curves, picks become rookies at whichever position helps most, the bench covers missed weeks), plus some weight on what your whole roster is worth today, so the plan doesn't empty the cupboard for a point a week. Win now uses this season's production instead. A plan never leaves you fewer starting-caliber QBs that year than you need (two in superflex); a pick counts only if you'd draft a QB with it who projects as a starter by then. It gives up no more franchise score than you allow, and no trade overpays by more than 30% at market. Trades are added one at a time, each the best expected gain (your gain toward the goal x the chance they accept) with the league re-projected after the ones before it; when two are close, the one that raises your playoff odds more wins. Partners judge each deal by their own team and the calculators they seem to use, as in Find trades.",
  planOdds: "Chance of making the playoffs that year, from 300 simulated seasons. Each player's value moves the way similar players' values have over that many years (busts included, and players who beat the average), then becomes points, and each team starts its best lineup; then a season's luck. Young rosters and picks have more upside and more risk. This season's odds come from the season simulation with the real schedule. A guide, not a promise: it doesn't know about trades other managers will make.",
  planSpend: "Franchise score is everything you own at today's values vs. the league average (100). This caps how much of it the whole plan may give up. None means every trade has to keep your total value level or better.",
  planDeep: "Look ahead keeps several partial plans going at once and tries chains of trades (sell two players for a pick, then package that pick for a star), and lets a player you just got be traded again. It keeps whichever finished plan gives the best playoff odds in your target year (the quick plan is one of the candidates, so it's never worse), but it takes several times longer to build.",
  planKeepSell: "Keep: never traded away. Sell: you want them moved; the plan treats them as already gone and moves them first when a partner would likely accept. Skip: managers the plan won't trade with.",
  planBackups: "The next-best trades from the same point in the plan, with other managers where possible. If an offer is turned down, use one of these instead and the rest of the plan is rebuilt around it.",
  planCompare: "The quick plan for each goal with your settings, side by side: how many trades, your lineup rank each year before and after, your playoff odds in the target year, and your franchise score after (for the franchise score goal, also in the year it aims for).",
  planFranchiseGoal: "Aim the plan at your franchise score instead of a season: everything you own, valued as projected for that year (players along the age curves, picks turning into rookies), vs. the league average (100). There's no lineup in it, so the plan can cost you points. Trades are close to fair at today's prices, so the score can't rise much right away: the room is in selling what's about to lose value for what's about to gain it, which shows a year or more out. Best year builds a plan for each year and takes the earliest that gets at least three quarters of the biggest gain any year offers. Like every plan, it keeps your starting-caliber QBs (two in superflex) and gives up no more of today's franchise score than you allow.",
  planTiming: "When to make each trade, from how both sides' values usually move until then: players along their age curves, and through the calendar (each position and age group's usual high and low months; next year's picks rise toward the draft). The plan waits only when that gets you at least 5% more for what you give; otherwise sooner is better, since a deal can disappear. Trades are locked from the deadline until the championship ends, a pick has to move before its rookie draft, a trade that sends on something an earlier one brings in comes after it, and for a season goal, trades land before that season starts. Waiting means the same pieces should fetch more then: re-check the trade in Evaluate at the time.",
});
const PLAN_GOALS = ["now", "1", "2", "3", "franchise"];
const FR_GOALS = ["franchise", "franchise-0", "franchise-1", "franchise-2", "franchise-3"];
const planYear = n => (state.ov?.league?.season || new Date().getFullYear()) + n;
const isFrGoal = g => String(g || "").startsWith("franchise");
const frYear = g => g === "franchise" ? null : +String(g).split("-")[1];
const frWhen = g => frYear(g) ? `in ${planYear(frYear(g))}` : "now";
const goalName = g => g === "now" ? "Win now" : g === "franchise" ? "Franchise score" : isFrGoal(g) ? `Franchise score ${frWhen(g)}` : `Compete in ${planYear(+g)}`;
const goalLabel = g => g === "now" ? "winning now" : g === "franchise" ? "raising your franchise score" : isFrGoal(g) ? `raising your franchise score ${frWhen(g)}` : `competing in ${planYear(+g)}`;
// The goal chips, and for the franchise score, which year to score it in.
function goalRowsHTML(goal) {
  const top = PLAN_GOALS.map(k => { const on = k === "franchise" ? isFrGoal(goal) : k === goal; return `<button class="chip ${on ? "on" : ""}" data-goal="${k}" aria-pressed="${on}">${goalName(k)}</button>`; }).join("");
  const sub = isFrGoal(goal) ? `<div class="row plan-fr-years" role="group" aria-label="Franchise score year"><span class="muted small">${hint("Score it in", HELP.planFranchiseGoal)}</span>
    ${FR_GOALS.map(k => `<button class="chip ${k === goal ? "on" : ""}" data-goal="${k}" aria-pressed="${k === goal}">${k === "franchise" ? "Best year" : frYear(k) ? planYear(frYear(k)) : "Now"}</button>`).join("")}</div>` : "";
  return `<div class="row" role="group" aria-label="Goal">${top}</div>${sub}`;
}
// When to make a trade: the window, and why (timing.py).
const whenBadge = w => w && w.type ? `<span class="badge when when-${esc(w.type)}">${esc(w.label)}</span>` : w ? `<span class="badge when when-late">${esc(w.label)}</span>` : "";
const whenHTML = (w, n = 3) => w ? `<div class="plan-when small">${hint("When", HELP.planTiming)}: ${whenBadge(w)}${w.when ? ` <span class="muted">${esc(w.when)}</span>` : ""}
  ${(w.notes || []).length ? `<ul class="notes">${w.notes.slice(0, n).map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div>` : "";
const scheduleHTML = (S, locked) => S && S.length ? `<p class="small plan-sched"><b>${hint("When", HELP.planTiming)}:</b> ${S.map(g => `${whenBadge(g)} <span class="muted">${esc(g.when)}</span>: trade${g.trades.length > 1 ? "s" : ""} ${g.trades.join(", ")}`).join(" · ")}${locked ? ' <span class="muted">(trades are locked until the championship ends)</span>' : ""}</p>` : "";
const oddsPct = v => v == null ? "–" : `${Math.round(v)}%`;
const PLAN_DEFAULTS = { keep: [], sell: [], skip: [], max_trades: 4, spend: 5, deep: false };
const planSettings = () => ({ ...PLAN_DEFAULTS, ...(plan$.data?.settings || {}) });
const planDraft = () => state.planDraft || (state.planDraft = JSON.parse(JSON.stringify(planSettings())));
const sameSettings = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function proposeCard(goal) {
  return `<div class="card" id="plan-propose"><h2>${hint("Propose a plan", HELP.planPropose)}</h2>
    <p class="muted small">Pick a goal and get a set of trades built around it, with when to make each one. Nothing changes until you add it to your plan.</p>
    <div id="plan-goals">${goalRowsHTML(goal)}</div>
    <div id="plan-settings">${planSettingsHTML()}</div>
    <div id="plan-propose-body"><p class="muted small">Building a plan…</p></div></div>
  <div class="card" id="plan-compare">${compareStubHTML()}</div>`;
}
function planSettingsHTML() {
  const D = planDraft(), n = D.keep.length + D.sell.length + D.skip.length;
  return `<div class="ps">
    <label class="field">Trades, at most <select id="ps-max">${[1, 2, 3, 4, 5, 6].map(k => `<option value="${k}" ${k === D.max_trades ? "selected" : ""}>${k}</option>`).join("")}</select></label>
    <label class="field">${hint("Franchise score to spend", HELP.planSpend)} <select id="ps-spend">${[0, 2, 5, 10, 15].map(k => `<option value="${k}" ${k === D.spend ? "selected" : ""}>${k ? `up to ${k} points` : "none"}</option>`).join("")}</select></label>
    <label class="ps-deep"><input type="checkbox" id="ps-deep" ${D.deep ? "checked" : ""}> ${hint("Look ahead", HELP.planDeep)}</label>
  </div>
  <p class="small ps-warn" id="ps-deep-warn" ${D.deep ? "" : "hidden"}>Look ahead is on: plans take several times longer to build (often 20 to 60 seconds), in exchange for more advanced plans that chain trades together.</p>
  <details class="note-fold" id="ps-more" ${state.planMoreOpen ? "open" : ""}><summary>${hint("Keep, sell and skip", HELP.planKeepSell)} <span class="muted small" id="ps-count">(${n ? `${n} set` : "none set"})</span></summary><div id="ps-assets"><p class="muted small">Loading your roster…</p></div></details>
  <div class="row ps-apply" id="ps-apply-row" ${sameSettings(D, planSettings()) ? "hidden" : ""}><button class="primary" id="ps-apply">Update the plan</button><button id="ps-reset">Undo changes</button><span class="muted small">Your settings changed.</span></div>`;
}
// Your players and picks with Keep / Open / Sell, and managers to skip.
async function loadPlanAssets() {
  const host = $("#ps-assets");
  if (!host) return;
  let T;
  try { T = await teamData(state.ov.me); } catch (e) { host.innerHTML = `<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!host.isConnected) return;
  const D = planDraft();
  const assets = [...T.players, ...T.picks].filter(a => a.value > 0).sort((a, b) => b.value - a.value);
  const mode = k => D.keep.includes(k) ? "keep" : D.sell.includes(k) ? "sell" : "";
  host.innerHTML = `<div class="scroll ps-list"><table data-nosort><thead><tr><th>Your players and picks</th><th class="num">Value</th><th></th></tr></thead><tbody>
    ${assets.map(a => { const k = `${a.kind}:${a.id}`, m = mode(k); return `<tr><td>${a.kind === "player" ? posBadge(a.pos) + " " : ""}${esc(a.name)}${a.kind === "player" && a.age ? ` <span class="muted small">${Math.floor(a.age)}</span>` : ""}</td><td class="num">${fmt(a.value)}</td>
      <td><div class="seg" role="radiogroup" aria-label="${esc(a.name)}">${[["keep", "Keep"], ["", "Open"], ["sell", "Sell"]].map(([v, l]) => `<button type="button" role="radio" aria-checked="${m === v}" class="${m === v ? "on" : ""}" data-ks="${v}" data-key="${esc(k)}">${l}</button>`).join("")}</div></td></tr>`; }).join("")}
    </tbody></table></div>
    <h3>Managers to skip</h3>
    <div class="row">${state.ov.teams.filter(t => t.roster_id !== state.ov.me).map(t => `<button class="chip ${D.skip.includes(t.roster_id) ? "on" : ""}" data-skip="${t.roster_id}" aria-pressed="${D.skip.includes(t.roster_id)}">${esc(t.manager)}</button>`).join("")}</div>`;
  host.querySelectorAll("[data-ks]").forEach(b => b.onclick = () => {
    const k = b.dataset.key, v = b.dataset.ks, D = planDraft();
    D.keep = D.keep.filter(x => x !== k); D.sell = D.sell.filter(x => x !== k);
    if (v) D[v].push(k);
    b.parentElement.querySelectorAll("[data-ks]").forEach(x => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", on); });
    planDirty();
  });
  host.querySelectorAll("[data-skip]").forEach(b => b.onclick = () => {
    const r = +b.dataset.skip, D = planDraft();
    D.skip = D.skip.includes(r) ? D.skip.filter(x => x !== r) : [...D.skip, r];
    b.classList.toggle("on", D.skip.includes(r)); b.setAttribute("aria-pressed", D.skip.includes(r));
    planDirty();
  });
}
function planDirty() {
  const D = planDraft();
  D.keep.sort(); D.sell.sort(); D.skip.sort((a, b) => a - b);
  const row = $("#ps-apply-row"), n = D.keep.length + D.sell.length + D.skip.length, c = $("#ps-count");
  if (row) row.hidden = sameSettings(D, planSettings());
  if (c) c.textContent = `(${n ? `${n} set` : "none set"})`;
}
function wirePlanSettings(plan) {
  const mx = $("#ps-max"), sp = $("#ps-spend"), dp = $("#ps-deep"), more = $("#ps-more");
  if (mx) mx.onchange = () => { planDraft().max_trades = +mx.value; planDirty(); };
  if (sp) sp.onchange = () => { planDraft().spend = +sp.value; planDirty(); };
  if (dp) dp.onchange = () => { planDraft().deep = dp.checked; $("#ps-deep-warn").hidden = !dp.checked; planDirty(); };
  if (more) {
    more.ontoggle = () => { state.planMoreOpen = more.open; if (more.open) loadPlanAssets(); };
    if (more.open) loadPlanAssets();
  }
  const redraw = () => { $("#plan-settings").innerHTML = planSettingsHTML(); wirePlanSettings(plan); };
  const ap = $("#ps-apply");
  if (ap) ap.onclick = async () => {
    ap.disabled = true;
    try {
      const S = await api("/api/plan/settings", { method: "PUT", body: planDraft() });
      if (plan$.data) plan$.data.settings = S.settings;
      state.planDraft = null; state.planPrefix = null;
      redraw();
      loadPropose(plan);
      if (state.planCompareOpen) loadCompare();
    } catch (e) { toast(e.message); ap.disabled = false; }
  };
  const rs = $("#ps-reset");
  if (rs) rs.onclick = () => { state.planDraft = null; redraw(); };
}
// The franchise score's best year: the plan for each year, side by side.
function frChoicesHTML(R) {
  return `<div class="plan-best"><p class="small"><b>${hint("Best year", HELP.planFranchiseGoal)}: ${esc(R.year === "Now" ? "now" : R.year)}.</b> ${esc(R.best_why || "")}</p>
    <div class="scroll"><table data-nosort class="plan-cmp"><thead><tr><th>Score it in</th><th class="num">Trades</th><th class="num">Score that year</th><th class="num">Gain</th><th></th></tr></thead>
    <tbody>${R.choices.map(c => `<tr class="${c.chosen ? "me" : ""}"><td><b>${esc(c.year)}</b></td><td class="num">${c.trades}</td>
      <td class="num">${c.score[0]} → <b>${c.score[1]}</b><div class="muted small">#${c.rank[0]} → #${c.rank[1]}</div></td>
      <td class="num ${signCls(c.gain)}">${c.gain > 0 ? "+" : ""}${c.gain.toFixed(1)}</td>
      <td>${c.chosen ? '<span class="muted small">best</span>' : `<button class="small" data-fr-goal="${c.goal}">Show</button>`}</td></tr>`).join("")}</tbody></table></div></div>`;
}
function wireFrChoices(host) {
  host.querySelectorAll("[data-fr-goal]").forEach(b => b.onclick = () => {
    const g = $(`#plan-goals [data-goal="${b.dataset.frGoal}"]`);
    if (g) g.click();
  });
}
async function loadPropose(plan) {
  const host = $("#plan-propose-body");
  if (!host) return;
  const goal = state.planGoal || "1", S = planSettings();
  const pre = state.planPrefix && state.planPrefix.goal === goal ? state.planPrefix : null;
  const body = { goal, ...S, prefix: pre ? pre.refs : [], ban: [] };
  const tok = state.proposeTok = JSON.stringify(body);
  host.innerHTML = `<p class="muted small" aria-live="polite">${S.deep ? "Looking ahead through chains of trades… this can take up to a minute." : goal === "franchise" ? "Building a plan for each year to find the best one…" : "Building a plan…"}</p>`;
  let R;
  try { R = await api("/api/plan/propose", { method: "POST", body }); }
  catch (e) { if (host.isConnected && state.proposeTok === tok) host.innerHTML = `<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!host.isConnected || state.proposeTok !== tok) return;  // the page, goal or settings changed while this loaded
  const list = xs => xs.map(a => `${a.kind === "player" ? posBadge(a.pos) + " " : ""}${pName(a)} <span class="muted small">${fmt(a.value)}</span>`).join("<br>");
  const preNote = pre ? `<p class="small plan-pinned">Built around the backup offer you picked for trade ${pre.refs.length}. <button class="small" id="propose-unpin">Start over</button></p>` : "";
  const notes = (R.notes || []).map(esc);
  const value = R.kind === "franchise", F = R.franchise_path;
  const fy = R.year === "Now" ? "today's" : esc(R.year);
  if (!R.trades.length) {
    const tuned = S.keep.length || S.skip.length || S.sell.length || S.spend < 5;
    host.innerHTML = preNote + (R.choices ? frChoicesHTML(R) : "") + `<p class="muted">No trades found that ${value ? `raise your ${fy} franchise score` : `move you toward ${esc(R.label.toLowerCase())}`} and that partners would plausibly accept${tuned ? " with these settings" : ""}.</p>` + (notes.length ? `<div class="warnbox"><ul class="notes">${notes.map(w => `<li>${w}</li>`).join("")}</ul></div>` : "");
    wireFrChoices(host);
    const un = host.querySelector("#propose-unpin");
    if (un) un.onclick = () => { state.planPrefix = null; loadPropose(plan); };
    return;
  }
  const T = R.timeline, N = R.now, h = R.year_index;
  const target = R.year === "Now" ? "this season" : R.year;
  const warn = [];
  if (h === 0 && !value && N && N.playoff_pct[1] < 5) warn.push(`Even with these trades your playoff odds this season stay at ${Math.round(N.playoff_pct[1])}%: there isn't enough season left. A later goal fits better.`);
  if (h === 0 && !value && R.trading_locked) warn.push("Trades are locked until the championship ends, so none of these can help this season.");
  if (T) {
    // A value plan can cost lineup strength in any year (picks hold their value, players lose it with age); a lineup plan outside its year.
    const worse = T.years.map((y, i) => [y, T.rank[0][i], T.rank[1][i], T.odds ? T.odds[0][i] : null, T.odds ? T.odds[1][i] : null])
      .filter(([, a, b, o0, o1], i) => (value || i !== h) && (b - a >= (value ? 2 : 3) || (value && o0 != null && o0 - o1 >= 10)));
    if (worse.length) warn.push(`The cost: ${worse.map(([y, a, b, o0, o1]) => `${esc(y)} rank #${a} → #${b}${value && o0 != null && o0 - o1 >= 10 ? ` (playoff odds ${oddsPct(o0)} → ${oddsPct(o1)})` : ""}`).join(", ")}.${value ? " A franchise score plan trades lineup points for value: picks keep their value until they're drafted, while players lose it as they age." : ""}`);
  }
  warn.push(...notes, ...R.problems.map(esc));
  const line = t => `~${t.acceptance}% they accept · market <span class="${signCls(t.market_pct)}">${pct(t.market_pct, 0)}</span> · ` + (value
    ? `${fy} franchise ${t.goal_score[0]} → <b>${t.goal_score[1]}</b>${h ? ` · today ${t.franchise[0]} → ${t.franchise[1]}` : ""}`
    : `${esc(target)} rank #${t.rank[0]} → <b>#${t.rank[1]}</b>${t.odds && t.odds[0] != null ? ` · ${hint("odds", HELP.planOdds)} ${oddsPct(t.odds[0])} → <b>${oddsPct(t.odds[1])}</b>` : ""}${t.franchise ? ` · franchise ${t.franchise[0]} → ${t.franchise[1]}` : ""}`);
  const card = (t, i) => `<div class="sugg"><div class="row spread"><h3 style="margin:0">Trade ${i + 1} with <a href="#/team/${t.b_rid}">${esc(t.manager)}</a> ${windowBadge(t.window)}${t.forced ? ' <span class="badge">your pick</span>' : ""}</h3>
      <span class="small">${line(t)}</span></div>
    <div class="grid g2" style="margin-top:6px"><div><div class="muted small">You give</div>${list(t.give)}</div><div><div class="muted small">You get</div>${list(t.get)}</div></div>
    ${t.why.length ? `<ul class="notes">${t.why.slice(0, 5).map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
    ${whenHTML(t.when)}
    ${t.alts && t.alts.length ? `<details class="note-fold plan-alts"><summary>${hint(`Backup offers (${t.alts.length})`, HELP.planBackups)}</summary>
      ${t.alts.map((a, j) => `<div class="plan-alt"><div class="row spread"><b>With <a href="#/team/${a.b_rid}">${esc(a.manager)}</a> ${windowBadge(a.window)}</b><button class="small" data-alt="${i}:${j}">Use this instead</button></div>
        <div class="small">You give ${a.give.map(x => esc(x.name)).join(", ")}; you get ${a.get.map(x => esc(x.name)).join(", ")}</div>
        <div class="muted small">${line(a)}${a.when ? ` · when: ${esc(a.when.label.toLowerCase())}` : ""}</div></div>`).join("")}</details>` : ""}</div>`;
  const frRows = () => F ? `<tr><td>${hint("Franchise score", HELP.franchiseChange)}</td>${F.score[0].map((s, i) => `<td class="num">${s} → ${i === h && value ? `<b>${F.score[1][i]}</b>` : F.score[1][i]}</td>`).join("")}</tr>` +
    (value ? `<tr><td>Franchise rank</td>${F.rank[0].map((r, i) => `<td class="num ${F.rank[1][i] < r ? "delta-pos" : F.rank[1][i] > r ? "delta-neg" : ""}">#${r} → ${i === h ? `<b>#${F.rank[1][i]}</b>` : `#${F.rank[1][i]}`}</td>`).join("")}</tr>` : "") : "";
  host.innerHTML = `${preNote}
    ${R.choices ? frChoicesHTML(R) : ""}
    <div class="tiles" style="margin:12px 0">
      ${value ? `<div class="tile mine"><div class="k">${hint(h ? `${esc(R.year)} franchise score` : "Franchise score", HELP.planFranchiseGoal)}</div><div class="v">${R.start.score} → ${R.end.score}</div>
          <div class="d muted">#${R.start.rank} → #${R.end.rank} of ${R.franchise.teams}${h ? ", projected" : ", today's values"}</div></div>`
        : `<div class="tile mine"><div class="k">${esc(R.year === "Now" ? "Rank this season" : `${R.year} rank`)}</div><div class="v">#${R.start.rank} → #${R.end.rank}</div>
          <div class="d muted">${ppw(R.start.strength)} → ${ppw(R.end.strength)} ${hint("points a week", HELP.ppw)}</div></div>`}
      ${h && R.start.odds != null ? `<div class="tile"><div class="k">${hint(`${esc(R.year)} playoff odds`, HELP.planOdds)}</div><div class="v">${oddsPct(R.start.odds)} → ${oddsPct(R.end.odds)}</div>
        <div class="d muted">top ${T ? T.playoff_teams : 6} of ${R.franchise.teams} make it</div></div>` : ""}
      ${value && !h ? "" : franchiseTile(R.franchise)}
      ${R.total ? `<div class="tile"><div class="k">Market value</div><div class="v">${R.total.get - R.total.give >= 0 ? "+" : ""}${fmt(R.total.get - R.total.give)}</div><div class="d muted">${fmt(R.total.get)} in · ${fmt(R.total.give)} out</div></div>` : ""}
      ${N && (h === 0 || N.playoff_pct[0] >= 1) && !value ? `<div class="tile"><div class="k">Playoff odds this season</div><div class="v">${Math.round(N.playoff_pct[0])}% → ${Math.round(N.playoff_pct[1])}%</div><div class="d muted">title ${Math.round(N.title_pct[0])}% → ${Math.round(N.title_pct[1])}%</div></div>` : ""}
    </div>
    ${T ? `<div class="scroll"><table data-nosort><thead><tr><th></th>${T.years.map((y, i) => `<th class="num">${i === h ? `<b>${esc(y)}</b>` : esc(y)}</th>`).join("")}</tr></thead>
      <tbody>${value ? frRows() : ""}<tr><td>${value ? "Lineup rank now" : "Rank now"}</td>${T.rank[0].map(r => `<td class="num">#${r}</td>`).join("")}</tr>
      <tr><td>With this plan</td>${T.rank[1].map((r, i) => `<td class="num ${r < T.rank[0][i] ? "delta-pos" : r > T.rank[0][i] ? "delta-neg" : ""}">${i === h && !value ? `<b>#${r}</b>` : `#${r}`}</td>`).join("")}</tr>
      ${T.odds ? `<tr><td>${hint("Playoff odds", HELP.planOdds)}</td>${T.odds[0].map((o, i) => `<td class="num">${o == null ? "–" : `${oddsPct(o)} → ${i === h && !value ? `<b>${oddsPct(T.odds[1][i])}</b>` : oddsPct(T.odds[1][i])}`}</td>`).join("")}</tr>` : ""}
      ${value ? "" : frRows()}</tbody></table></div>
      <p class="muted small">${value ? "Franchise score: everything you own at projected values that year vs. the league average (100). " : ""}Ranks by projected lineup points a week (the rebuild timeline), top ${T.playoff_teams} make the playoffs.</p>` : ""}
    ${warn.length ? `<div class="warnbox"><ul class="notes">${warn.map(w => `<li>${w}</li>`).join("")}</ul></div>` : ""}
    ${scheduleHTML(R.schedule, R.trading_locked)}
    ${R.trades.map(card).join("")}
    ${R.roster ? `<div class="sugg"><h3 style="margin:0">Your ${R.year === "Now" ? "lineup this season" : `${esc(R.year)} roster`} after these trades</h3>${rosterViewHTML(R.roster)}</div>` : ""}
    <div class="row" style="margin-top:10px"><button class="primary" id="propose-use">Use this plan</button><button id="propose-add">Add to my plan</button>
      <span class="muted small">${plan.length ? `Use replaces your ${plan.length}-trade plan; Add puts these after it.` : "Then tweak it: reorder, edit or remove trades below."} Odds and values are projections; check each trade in Evaluate before you send it.</span></div>
    <p class="muted small">Built in ${R.seconds} seconds${R.settings && R.settings.deep ? " with look ahead" : ""}.</p>`;
  const entries = R.trades.map(t => planEntry(t.b_rid, t.give, t.get, { acc: t.acceptance, manager: t.manager }));
  const used = R.resolved || R.goal;  // the franchise score's best year is saved as the year it picked
  host.querySelector("#propose-use").onclick = async () => {
    if (plan.length && !confirm(`Replace your ${plan.length}-trade plan with these ${entries.length} trades?`)) return;
    await savePlan(entries, { fresh: true, goal: used });
    state.planPrefix = null;
    toast(`Plan set: ${entries.length} trades toward ${goalLabel(used)}`); route();
  };
  host.querySelector("#propose-add").onclick = async () => { await savePlan([...plan, ...entries]); toast(`Added ${entries.length} trades to your plan`); route(); };
  wireFrChoices(host);
  host.querySelectorAll("[data-alt]").forEach(b => b.onclick = () => {
    const [i, j] = b.dataset.alt.split(":").map(Number), a = R.trades[i].alts[j];
    if (R.resolved && state.planGoal !== R.resolved) {  // build the rest for the year this plan is for
      state.planGoal = R.resolved;
      const gh = $("#plan-goals");
      if (gh) { gh.innerHTML = goalRowsHTML(state.planGoal); wirePlanGoals(plan); }
    }
    state.planPrefix = { goal: state.planGoal, refs: [...R.refs.slice(0, i), { b_rid: a.b_rid, a_gives: a.give.map(x => ({ kind: x.kind, id: x.id })), b_gives: a.get.map(x => ({ kind: x.kind, id: x.id })) }] };
    loadPropose(plan);
    $("#plan-propose").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  const un = host.querySelector("#propose-unpin");
  if (un) un.onclick = () => { state.planPrefix = null; loadPropose(plan); };
}
function wirePlanGoals(plan) {
  $$("#plan-goals [data-goal]").forEach(b => b.onclick = () => {
    state.planGoal = b.dataset.goal;
    state.planPrefix = null;
    const host = $("#plan-goals");
    if (host) { host.innerHTML = goalRowsHTML(state.planGoal); wirePlanGoals(plan); }
    loadPropose(plan);
    if (state.planCompareOpen) loadCompare();
  });
}
function wirePropose(plan) {
  wirePlanGoals(plan);
  wirePlanSettings(plan);
  loadPropose(plan);
  if (state.planCompareOpen) loadCompare();
  else { const b = $("#compare-go"); if (b) b.onclick = () => { state.planCompareOpen = true; loadCompare(); }; }
}

// ---- every goal side by side
function compareStubHTML() {
  return `<h2>${hint("Which goal to aim for?", HELP.planCompare)}</h2>
    <p class="muted small">A quick plan for every goal with your settings, side by side. The first time takes a little while: it builds a plan for each goal.</p>
    <button id="compare-go">Compare the goals</button>`;
}
async function loadCompare() {
  const host = $("#plan-compare");
  if (!host) return;
  const S = { ...planSettings(), deep: false }, cur = state.planGoal || "1";
  const tok = state.compareTok = JSON.stringify([S, cur]);
  const head = `<h2>${hint("Which goal to aim for?", HELP.planCompare)}</h2>`;
  if (!host.querySelector("table")) host.innerHTML = `${head}<p class="muted small" aria-live="polite">Building a plan for each goal…</p>`;
  let C;
  try { C = await api("/api/plan/compare", { method: "POST", body: S }); }
  catch (e) { if (host.isConnected && state.compareTok === tok) host.innerHTML = `${head}<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!host.isConnected || state.compareTok !== tok) return;
  const years = (C.rows.find(r => r.years.length > 1) || C.rows[0]).years;
  host.innerHTML = `${head}
    <div class="scroll"><table data-nosort class="plan-cmp"><thead><tr><th>Goal</th><th class="num">Trades</th>${years.map(y => `<th class="num">${esc(y)}</th>`).join("")}<th class="num">${hint("Playoff odds", HELP.planOdds)}</th><th class="num">Franchise</th><th></th></tr></thead>
    <tbody>${C.rows.map(r => `<tr class="${r.goal === cur ? "me" : ""}"><td><b>${esc(goalName(r.goal))}</b>${r.kind === "franchise" && r.resolved ? `<div class="muted small">best year: ${esc(r.year === "Now" ? "now" : r.year)}</div>` : ""}</td><td class="num">${r.trades}</td>
      ${years.map((_, i) => `<td class="num${i === r.year_index ? " cmp-target" : ""}">${r.rank[0][i] != null && r.rank[1][i] != null ? `#${r.rank[0][i]} → ${i === r.year_index ? `<b>#${r.rank[1][i]}</b>` : `#${r.rank[1][i]}`}` : "–"}</td>`).join("")}
      <td class="num">${r.odds ? `${oddsPct(r.odds[0])} → <b>${oddsPct(r.odds[1])}</b><div class="muted small">${r.year === "Now" ? "this season" : esc(r.year)}</div>` : "–"}</td>
      <td class="num">${r.franchise[0]} → ${r.franchise[1]}${r.kind === "franchise" && r.year !== "Now" && r.franchise_then ? `<div class="muted small">${esc(r.year)}: ${r.franchise_then[0]} → <b>${r.franchise_then[1]}</b></div>` : ""}</td>
      <td>${r.goal === cur ? '<span class="muted small">showing</span>' : `<button class="small" data-cmp-goal="${r.goal}">Show</button>`}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted small">Projected lineup rank each year before → after the plan; highlighted: the goal's target year. Franchise: today's score before → after (and, for the franchise score goal, its year's). Quick plans (look ahead off) with your other settings.</p>`;
  host.querySelectorAll("[data-cmp-goal]").forEach(b => b.onclick = () => {
    const g = $(`[data-goal="${b.dataset.cmpGoal}"]`);
    if (g) { g.click(); $("#plan-propose").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
}

// ---------------------------------------------------------------- offer log
// Offers Sleeper doesn't show (turned down, countered, pending), logged by hand. Valued on
// the date you give; they feed the partner's trade profile and calculator read.
const OUTCOME_LIST = [["declined", "Declined"], ["countered", "Countered"], ["pending", "Pending"], ["withdrawn", "Withdrawn"], ["accepted", "Accepted"]];
HELP.offerLog = "Sleeper's API only shows completed trades, so turned-down, countered and pending offers are invisible to the trade profiles. Each logged offer is valued on its date: today's consensus value, moved by how much that player or pick's value changed since then in DynastyProcess's weekly history. An offer they sent you counts toward their habits (positions, picks, age, consolidation, value edge) at half the weight of a completed trade, and toward which calculator they trust. An offer of yours they turned down or countered sets a floor: they wanted more than it gave them, which raises the bar in their acceptance odds. Accepted offers are skipped (the trade is already in Sleeper's history), and so are your own pending or withdrawn offers.";
const COUNTS_LABEL = {
  offer: "Counts toward their profile (half a trade) and their calculator read.",
  floor: "Sets a floor: they wanted more than this gave them.",
};
const localToday = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

function offerFormHTML() {
  return `<div class="card" id="offer-form" hidden><h2>${hint("Log this as an offer", HELP.offerLog)}</h2>
    <p class="muted small">For offers Sleeper doesn't show you: ones turned down, countered or still pending. It's valued on the date below and feeds this manager's trade profile.</p>
    <div class="row" style="gap:12px;flex-wrap:wrap">
      <label class="field">Date <input type="date" id="of-date" value="${localToday()}" max="${localToday()}"></label>
      <label class="field">Who sent it <select id="of-by"><option value="them">They sent it to me</option><option value="me">I sent it to them</option></select></label>
      <label class="field">Outcome <select id="of-outcome">${OUTCOME_LIST.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
      <label class="field" style="flex:1;min-width:200px">Note <input id="of-note" placeholder="Optional, e.g. what they said"></label>
    </div>
    <div class="row" style="margin-top:8px"><button class="primary" id="of-save">Save offer</button><button id="of-cancel">Cancel</button><span class="muted small" id="of-msg"></span></div></div>`;
}

function wireOfferForm(tr) {
  const btn = $("#offer-log"), form = $("#offer-form");
  if (!btn || !form) return;
  btn.onclick = () => { form.hidden = false; form.scrollIntoView({ behavior: "smooth", block: "nearest" }); };
  $("#of-cancel").onclick = () => { form.hidden = true; };
  $("#of-save").onclick = async () => {
    const b = $("#of-save");
    b.disabled = true;
    $("#of-msg").textContent = "Saving and updating their profile…";
    try {
      await api("/api/offers", { method: "POST", body: { b_rid: tr.b, a_gives: tr.aGives, b_gives: tr.bGives, date: $("#of-date").value,
        sent_by: $("#of-by").value, outcome: $("#of-outcome").value, note: $("#of-note").value } });
      invalidate();
      toast("Offer logged. Their profile is updated.");
      route();
    } catch (e) { $("#of-msg").textContent = e.message; b.disabled = false; }
  };
}

const offerSide = (xs, est) => xs.map(a => `<div>${a.kind === "player" ? posBadge(a.pos) + " " : ""}${pName(a)}
  <span class="muted small">${a.estimated ? "≈" : ""}${fmt(a.then)}${Math.round(a.then) !== Math.round(a.now) ? ` → ${fmt(a.now)}` : ""}</span></div>`).join("");

// Log a past offer: any player or pick in the league, wherever it is now (a pick they've
// since traded away, a player you've since moved), so old offers can be logged as they were.
function pastOfferCard(ov, open) {
  const teams = ov.teams.filter(t => t.roster_id !== ov.me);
  const side = (key, label) => `<div><h3>${label}</h3>
    <input class="filter" data-po-search="${key}" placeholder="Search players or picks, e.g. Pickens or 2027 2nd Nate" style="width:100%" autocomplete="off">
    <div class="po-results" data-po-results="${key}"></div><div class="po-chosen" data-po-chosen="${key}"><p class="muted small">Nothing yet.</p></div></div>`;
  return `<details class="card" id="past-offer" ${open ? "open" : ""}><summary><h2 style="display:inline">${hint("Log a past offer", HELP.offerLog)}</h2></summary>
    <p class="muted small">For offers you can't rebuild in Evaluate because something has moved since: search any player or pick in the league, including picks since traded or used. It's valued on the date you set.</p>
    <div class="row" style="gap:12px;flex-wrap:wrap;margin-bottom:10px">
      <label class="field">With <select id="po-team">${teams.map(t => `<option value="${t.roster_id}">${esc(t.manager)}</option>`).join("")}</select></label>
      <label class="field">Date <input type="date" id="po-date" value="${localToday()}" max="${localToday()}"></label>
      <label class="field">Who sent it <select id="po-by"><option value="them">They sent it to me</option><option value="me">I sent it to them</option></select></label>
      <label class="field">Outcome <select id="po-outcome">${OUTCOME_LIST.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
      <label class="field" style="flex:1;min-width:200px">Note <input id="po-note" placeholder="Optional"></label>
    </div>
    <div class="grid g2">${side("give", "You give")}${side("get", "You get")}</div>
    <div class="row" style="margin-top:10px"><button class="primary" id="po-save">Save offer</button><span class="muted small" id="po-msg"></span></div></details>`;
}

async function wirePastOffer() {
  if (!$("#past-offer")) return;
  let C;
  try { C = await cachedApi("offer-assets", "/api/offers/assets"); }
  catch (e) { $("#po-msg").textContent = e.message; return; }
  const all = [...C.players, ...C.picks].map(a => ({ ...a, key: `${a.name} ${a.pos} ${a.team || ""} ${a.on || ""}`.toLowerCase() }));
  const chosen = { give: [], get: [] };
  const label = a => `${a.kind === "player" ? posBadge(a.pos) + " " : ""}${esc(a.name)} <span class="muted small">${a.value ? fmt(a.value) + " · " : ""}${a.on ? (a.kind === "pick" && a.on.startsWith("used") ? esc(a.on) : `on ${esc(a.on)}`) : a.kind === "player" ? "free agent" : ""}</span>`;
  const drawChosen = k => {
    $(`[data-po-chosen="${k}"]`).innerHTML = chosen[k].length ? chosen[k].map((a, i) =>
      `<div class="row" style="gap:6px;margin:3px 0"><span style="flex:1">${label(a)}</span><button class="small" data-po-drop="${k}:${i}" aria-label="Remove ${esc(a.name)}">✕</button></div>`).join("")
      : '<p class="muted small">Nothing yet.</p>';
    $$(`[data-po-drop^="${k}:"]`).forEach(b => b.onclick = () => { chosen[k].splice(+b.dataset.poDrop.split(":")[1], 1); drawChosen(k); });
  };
  $$("[data-po-search]").forEach(inp => {
    const k = inp.dataset.poSearch, host = $(`[data-po-results="${k}"]`);
    inp.oninput = () => {
      const words = inp.value.toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) { host.innerHTML = ""; return; }
      const taken = new Set([...chosen.give, ...chosen.get].map(a => a.kind + a.id));
      const hits = all.filter(a => !taken.has(a.kind + a.id) && words.every(w => a.key.includes(w))).slice(0, 8);
      host.innerHTML = hits.length ? hits.map((a, i) => `<button class="asset po-hit" data-po-hit="${i}" style="display:block;width:100%;text-align:left">${label(a)}</button>`).join("")
        : '<p class="muted small">No match.</p>';
      $$(`[data-po-results="${k}"] [data-po-hit]`).forEach(b => b.onclick = () => {
        chosen[k].push(hits[+b.dataset.poHit]);
        inp.value = ""; host.innerHTML = "";
        drawChosen(k);
        inp.focus();
      });
    };
  });
  $("#po-save").onclick = async () => {
    if (!chosen.give.length || !chosen.get.length) { $("#po-msg").textContent = "Add at least one asset to each side."; return; }
    const b = $("#po-save");
    b.disabled = true;
    $("#po-msg").textContent = "Saving and updating their profile…";
    try {
      await api("/api/offers", { method: "POST", body: { b_rid: +$("#po-team").value, date: $("#po-date").value, sent_by: $("#po-by").value,
        outcome: $("#po-outcome").value, note: $("#po-note").value,
        a_gives: chosen.give.map(a => ({ kind: a.kind, id: a.id })), b_gives: chosen.get.map(a => ({ kind: a.kind, id: a.id })) } });
      invalidate();
      toast("Offer logged. Their profile is updated.");
      route();
    } catch (e) { $("#po-msg").textContent = e.message; b.disabled = false; }
  };
}

async function viewOffers() {
  const ov = await overview();
  const R = await api("/api/offers");
  setTimeout(() => wireOffers(R), 0);
  const head = `<div class="card"><h1>${hint("Offer log", HELP.offerLog)}</h1>
    <p class="muted">Offers Sleeper doesn't show: ones turned down, countered or still pending. Each is valued on its date and feeds that manager's trade profile, so their scouting card and acceptance odds learn from it.
      Log one below, or build it in <a href="#/trade">Evaluate</a> with you as Team A and click <b>Log as an offer</b>.</p></div>` + pastOfferCard(ov, !R.offers.length);
  if (!R.offers.length) return head;
  const byMgr = {};
  for (const o of R.offers) (byMgr[o.manager] ||= []).push(o);
  return head + `<div class="card"><div class="scroll"><table data-nosort>
    <thead><tr><th>Date</th><th>With</th><th>Sent by</th><th>You give</th><th>You get</th><th class="num">${hint("Market for you", "Consolidation-adjusted, on the offer's date, then today.")}</th><th>Outcome</th><th></th></tr></thead>
    <tbody>${R.offers.map((o, i) => `<tr>
      <td class="small">${esc(o.date)}</td>
      <td>${o.roster_id_now != null ? `<a href="#/team/${o.roster_id_now}">${esc(o.manager)}</a>` : esc(o.manager)}</td>
      <td class="small">${o.sent_by === "them" ? "They did" : "You did"}</td>
      <td class="small">${offerSide(o.give)}</td><td class="small">${offerSide(o.get)}</td>
      <td class="num"><span class="${signCls(o.then.pct)}">${pct(o.then.pct, 0)}</span>${Math.round(o.then.pct) !== Math.round(o.now.pct) ? `<div class="muted small">now ${pct(o.now.pct, 0)}</div>` : ""}</td>
      <td><select data-of-outcome="${o.id}" aria-label="Outcome">${OUTCOME_LIST.map(([k, l]) => `<option value="${k}" ${k === o.outcome ? "selected" : ""}>${l}</option>`).join("")}</select>
        <div class="muted small">${o.counts ? COUNTS_LABEL[o.counts] : o.outcome === "accepted" ? "Not used: the trade is in Sleeper's history." : "Not used for their profile."}</div>
        ${o.note ? `<div class="small"><i>${esc(o.note)}</i></div>` : ""}</td>
      <td class="small"><button data-of-open="${i}">Open in evaluator</button> <button data-of-del="${o.id}">Delete</button></td></tr>`).join("")}</tbody></table></div>
    ${R.offers.some(o => o.estimated) ? `<p class="muted small">≈ no value history on that date (e.g. a rookie not listed yet): today's value is used.</p>` : ""}
    <p class="muted small">Values: the offer's date → today. Picks and players that have since moved or been drafted are still valued as they were offered.</p></div>`;
}

function wireOffers(R) {
  wirePastOffer();
  const refresh = msg => { invalidate(); toast(msg); route(); };
  $$("[data-of-outcome]").forEach(s => s.onchange = async () => {
    try { await api(`/api/offers/${s.dataset.ofOutcome}`, { method: "PATCH", body: { outcome: s.value } }); refresh("Outcome updated"); }
    catch (e) { toast(e.message); }
  });
  $$("[data-of-del]").forEach(b => b.onclick = async () => {
    if (!confirm("Delete this offer from your log?")) return;
    try { await api(`/api/offers/${b.dataset.ofDel}`, { method: "DELETE" }); refresh("Offer deleted"); }
    catch (e) { toast(e.message); }
  });
  $$("[data-of-open]").forEach(b => b.onclick = () => {
    const o = R.offers[+b.dataset.ofOpen];
    if (o.roster_id_now == null) return toast("That manager isn't in the league anymore.");
    openInEvaluator({ b: o.roster_id_now, aGives: o.my_gives, bGives: o.my_gets });
  });
}

// ---------------------------------------------------------------- trade tree
// Where each side's return went next, and next, until today: boxes of what a team held,
// joined by the later trades they went out in.
HELP.tradeTree = "Start from what each side got. Every later trade that sent some of it away is a branch: its date, who it was with, and anything else the team added. The box after it is what came back, and so on. Picks continue as the player drafted with them. Each branch ends with what the team still holds (today's value), or a player who was dropped or left the league. When assets from two branches went out in the same trade, it's drawn once, under the first, and the other says it joined that deal. Values: at the time of each trade, and today. Points: what each scored in that team's starting lineup while they had him.";
const ttDate = d => new Date(d + "T00:00").toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
function ttAsset(a) {
  const p = a.pick, r = a.ret || {};
  const name = p ? `${esc(p.label)}${p.orig ? ` <span class="muted">(${esc(p.orig)}'s)</span>` : ""}${p.became ? `<div class="tt-became">→ ${posBadge(p.became_pos)} ${pName({ id: p.became_id, pos: p.became_pos }, p.became)}</div>` : ""}`
    : `${posBadge(a.pos)} ${pName(a)}`;
  const fate = a.went
    ? (a.home ? `<span class="tt-fate traded">traded ${ttDate(a.went_date)} →</span>`
      : a.joined ? `<span class="tt-fate joined">↗ traded ${ttDate(a.went_date)} with ${esc(a.with)} (another branch)</span>`
      : `<span class="tt-fate joined">traded ${ttDate(a.went_date)} with ${esc(a.with)} ↑</span>`)
    : r.status === "held" ? `<span class="tt-fate held">still held · ${fmt(r.terminal)}</span>`
    : r.status === "dropped" ? `<span class="tt-fate gone">dropped ${esc(r.exit || "")}</span>`
    : `<span class="tt-fate gone">${esc(r.status || "")}</span>`;
  return `<div class="tt-name">${name}</div>
    <div class="tt-meta"><span class="muted">${fmt(a.then)} then</span>${a.points ? ` · ${fmt(a.points)} pts` : ""} · ${fate}</div>`;
}
// One haul: a card per asset; each later trade hangs off the card of the asset that went in it.
function ttNode(h, label) {
  const byId = Object.fromEntries(h.deals.map(d => [d.id, d]));
  return `<div class="tt-group">${label ? `<div class="tt-glabel">${label}</div>` : ""}
    ${h.assets.map(a => {
      const d = a.went && a.home ? byId[a.went] : null;
      return `<div class="tt-row"><div class="tt-cell${d ? " out" : ""}">${ttAsset(a)}</div>${d ? `<div class="tt-branch">
        <div class="tt-deal"><div><b>${ttDate(d.date)}</b></div><div class="small">traded to ${d.partners.map(esc).join(", ")}</div>
          ${d.used.length > 1 ? `<div class="small">sent ${d.used.map(esc).join(" + ")}</div>` : ""}
          ${d.added.length ? `<div class="small muted">+ added ${d.added.map(x => esc(x.name)).join(", ")}</div>` : ""}</div>
        ${ttNode(d.got, `Got from ${d.partners.map(esc).join(", ")}`)}</div>` : ""}</div>`;
    }).join("") || '<span class="muted small">Nothing</span>'}</div>`;
}
async function viewTree(tid) {
  const T = await api(`/api/trade-tree/${encodeURIComponent(tid)}`);
  state.crumb = ["Trade tree"];
  const side = s => {
    const S = s.summary;
    return `<div class="card${s.user_id === T.me ? " me-card" : ""}"><div class="row spread"><h2>${esc(s.manager)}'s side</h2></div>
      <div class="tiles" style="margin:6px 0 10px">
        <div class="tile"><div class="k">Still held today</div><div class="v">${fmt(S.held_value)}</div><div class="d muted">${S.held.length} asset${S.held.length === 1 ? "" : "s"}${S.held.length ? `: ${S.held.slice(0, 4).map(a => esc(a.pick && a.pick.became ? a.pick.became : a.name)).join(", ")}${S.held.length > 4 ? "…" : ""}` : ""}</div></div>
        <div class="tile"><div class="k">Points along the way</div><div class="v">${fmt(S.points)}</div><div class="d muted">in their starting lineup</div></div>
        <div class="tile"><div class="k">Gone</div><div class="v">${S.gone}</div><div class="d muted">dropped or out of the league</div></div>
      </div>
      <div class="tt-scroll">${ttNode(s.tree, `${esc(s.manager)} got`)}</div></div>`;
  };
  return `<div class="card"><div class="row spread"><div><h1>${hint("Trade tree", HELP.tradeTree)}</h1>
      <p class="muted">The ${ttDate(T.date)} trade between ${T.sides.map(s => `<b>${esc(s.manager)}</b>`).join(" and ")}, and where everything went from there.
        ${T.undone ? ` <span class="badge res-even">Undone</span> It was reversed on ${esc(T.undone)}.` : ""}</p></div>
      <a href="#/history">← Trade history</a></div></div>
    ${T.sides.map(side).join("")}`;
}

// ---------------------------------------------------------------- season wrapped
// A season's story: a full-screen recap that reveals one stat at a time, then a dashboard to explore.
Object.assign(HELP, {
  allPlay: "Wins if you'd played every team every week: each week counts the share of the league you outscored. A fairer read of how good a team was than its record.",
  luck: "Actual wins minus all-play wins. Positive = the schedule helped (you won more than your scores deserved).",
  coachPct: "Points you started as a share of the best lineup you could have started each week (in hindsight, from your own roster).",
  benchPts: "Points left on the bench over the season: best possible lineup minus the one you started, summed over the weeks.",
  lineupLosses: "Losses your best possible lineup that week would have won.",
  pickupPts: "Points he scored in that manager's starting lineup for the rest of the season after the pickup.",
  fleece: "Trades graded by total return: points scored plus value kept or cashed out, so a fleece can still change.",
  maxPf: "Max points for: what the team would have scored starting its best possible lineup every regular-season week (Sleeper's number). The league uses it to set the draft order.",
  butterfly: "For every game, the smallest one-for-one lineup swap (a bench player for a starter he could have replaced) that flips the result. The season is then replayed with that one change: the standings, the seeds, and the league's real playoff bracket using every team's actual weekly scores. Only swaps that change the champion are shown, mistakes first, then the smallest swing. Teams out of the bracket still set lineups for consolation games, so their real scores those weeks are used.",
});
// The butterfly effect, as a chain of sentences.
function bfLines(b) {
  const P = x => `${esc(x.name)} (${num1(x.points)})`, sc = (a, c) => `${num2(a)}–${num2(c)}`;
  const L = [`Week ${b.week}${b.playoffs ? ", in the playoffs" : ""}: <b>${esc(b.manager)}</b> started ${P(b.started)} over ${P(b.benched)} and ${b.won ? "beat" : "lost to"} <b>${esc(b.opp)}</b>, ${sc(b.points, b.opp_points)}.`,
    `Start ${esc(b.benched.name)} instead and ${esc(b.manager)} ${b.won ? "loses" : "wins"}, ${sc(b.alt_points, b.opp_points)}.`];
  if (b.moved.length) L.push("That one game reshuffles the playoffs: " + b.moved.map(m => m.from == null ? `<b>${esc(m.manager)}</b> gets in as the ${m.to} seed`
    : m.to == null ? `<b>${esc(m.manager)}</b> misses them` : `<b>${esc(m.manager)}</b> goes from the ${m.from} seed to the ${m.to}`).join(", ") + ".");
  const f = b.fate;
  if (f && f.kind === "missed") L.push(`<b>${esc(b.champion)}</b>, the real champion, misses the playoffs.`);
  else if (f && f.opp_id !== b.new_champion_id) L.push(`<b>${esc(b.champion)}</b>, the real champion, loses to ${esc(f.opp)} in the ${f.round}, ${sc(f.points, f.opp_points)}.`);
  L.push(`And <b>${esc(b.new_champion)}</b> wins the title${b.new_path.length ? `, beating ${b.new_path.map(g => `${esc(g.opp)} ${sc(g.points, g.opp_points)}`).join(", then ")}` : ""}.`);
  if (b.champion_id !== b.user_id && b.champion_id !== b.opp_id) L.push(`All from a ${num1(Math.abs(b.swing))}-point lineup call in a game ${esc(b.champion)} didn't even play in.`);
  return L;
}
const WR_THEMES = [["#1e1b4b", "#4338ca"], ["#052e16", "#15803d"], ["#4c0519", "#be123c"], ["#431407", "#c2410c"],
  ["#0c1e3e", "#1d4ed8"], ["#2e1065", "#7e22ce"], ["#042f2e", "#0f766e"]];
const num1 = v => (+v).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const num2 = v => (+v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wrappedData = season => cachedApi(`wrapped:${season}`, `/api/wrapped/${season}`);

async function viewWrapped(season) {
  const { seasons } = await cachedApi("wrapped-seasons", "/api/wrapped");
  if (!seasons.length) return `<div class="card"><h1>Season wrapped</h1><p class="muted">No games played yet.</p></div>`;
  const year = season ? +season : (seasons.find(s => s.done) || seasons[0]).season;
  const W = await wrappedData(year);
  setTimeout(() => wireWrapped(W), 0);
  const me = W.me, so = W.done ? "" : " so far";
  const mark = x => x.user_id === me ? ' class="me"' : "";
  const g = W.games, P = W.players, K = W.pickups, T = W.trades, L = W.lineups, D = W.draft;
  const gameRow = (x, val) => `<tr${mark(x)}><td><b>${esc(x.manager)}</b> <span class="muted small">vs ${esc(x.opp)}</span></td>
    <td class="num">${val(x)}</td><td class="small muted">wk ${x.week}${x.playoffs ? " · playoffs" : ""}</td></tr>`;
  const S = W.standings;
  const best = (k, dir = 1) => [...S].sort((a, b) => dir * ((b[k] ?? -1e9) - (a[k] ?? -1e9)))[0];
  const awards = [
    ["Luckiest", W.luck.lucky, t => `+${num1(t.luck)} wins vs. all-play`],
    ["Unluckiest", W.luck.unlucky, t => `${num1(t.luck)} wins vs. all-play`],
    ["Best lineups", L.best_coach, t => `${num1(t.coach_pct)}% of the best possible`],
    ["Most points benched", L.most_bench, t => `${num1(t.bench_pts)} points`],
    ["Longest win streak", best("streak"), t => `${t.streak} straight`],
    ["Most moves", K.most_active, t => `${t.n} pickups${t.tied > 1 ? ` (${t.tied}-way tie)` : ""}`],
    ["Biggest spender", best("faab"), t => `$${t.faab} FAAB`],
    ["Most trades", T.most_active, t => `${t.n} trades${t.tied > 1 ? ` (${t.tied}-way tie)` : ""}`],
  ].filter(([, t]) => t);
  return `<div class="card">
    <div class="row spread"><div><h1>Season wrapped <span class="muted">· ${W.season}${so}</span></h1>
        <p class="muted">${esc(W.league || "")}: ${W.n_teams} teams, ${W.weeks} regular-season weeks${W.playoff_weeks ? `, ${W.playoff_weeks} of playoffs` : ""}. Play the recap, then dig into the numbers below.</p></div>
      <div class="row"><select id="wr-season" aria-label="Season">${seasons.map(s => `<option value="${s.season}" ${s.season === W.season ? "selected" : ""}>${s.season}${s.done ? "" : " (so far)"}</option>`).join("")}</select>
        <button class="primary" id="wr-play">▶ Play the ${W.season} recap</button></div></div>
    <div class="tiles" style="margin-top:12px">
      ${W.champion ? `<div class="tile mine"><div class="k">Champion</div><div class="v">${esc(W.champion.manager)}</div><div class="d muted">${esc(W.champion.record || "")}${W.champion.final ? ` · won the final by ${num2(W.champion.final.margin)}` : ""}</div></div>`
        : S[0] ? `<div class="tile"><div class="k">Leading</div><div class="v">${esc(S[0].manager)}</div><div class="d muted">${S[0].w}-${S[0].l}</div></div>` : ""}
      <div class="tile"><div class="k">Points scored</div><div class="v">${fmt(W.totals.points)}</div><div class="d muted">${W.totals.games} regular-season games</div></div>
      <div class="tile"><div class="k">Pickups</div><div class="v">${W.totals.pickups}</div><div class="d muted">$${fmt(W.totals.faab)} FAAB spent</div></div>
      <div class="tile"><div class="k">Trades</div><div class="v">${W.totals.trades}</div><div class="d muted">${T.most_active ? `most: ${esc(T.most_active.manager)}${T.most_active.tied > 1 ? ` (tied, ${T.most_active.tied} teams)` : ""}` : "none"}</div></div>
      ${g.high[0] ? `<div class="tile"><div class="k">Highest score</div><div class="v">${num2(g.high[0].points)}</div><div class="d muted">${esc(g.high[0].manager)}, wk ${g.high[0].week}</div></div>` : ""}
      ${g.close[0] ? `<div class="tile"><div class="k">Closest game</div><div class="v">${num2(g.close[0].margin)}</div><div class="d muted">${esc(g.close[0].manager)} over ${esc(g.close[0].opp)}</div></div>` : ""}
    </div></div>
  <div class="card"><h2>Standings</h2><div class="scroll"><table>
    <thead><tr><th class="num">#</th><th>Manager</th><th>Record</th><th class="num">Points</th><th class="num">Against</th><th class="num">${hint("Max PF", HELP.maxPf)}</th><th class="num">${hint("All-play wins", HELP.allPlay)}</th><th class="num">${hint("Luck", HELP.luck)}</th>
      <th class="num">${hint("Lineups", HELP.coachPct)}</th><th class="num">${hint("Benched", HELP.benchPts)}</th><th class="num">${hint("Lineup losses", HELP.lineupLosses)}</th><th class="num">Moves</th><th class="num">FAAB</th><th class="num">Trades</th><th class="num">Streak</th></tr></thead>
    <tbody>${S.map(t => `<tr${mark(t)}><td class="num">${t.rank}</td><td><b>${esc(t.manager)}</b>${W.champion && t.user_id === W.champion.user_id ? ' <span class="badge acc-Likely">champion</span>' : ""}</td>
      <td data-sort="${t.w + 0.5 * t.t}">${t.w}-${t.l}${t.t ? "-" + t.t : ""}</td><td class="num">${num1(t.pf)} <span class="muted small">#${t.pf_rank}</span></td><td class="num">${num1(t.pa)}</td>
      <td class="num" data-sort="${t.max_pf}">${num1(t.max_pf)} <span class="muted small">#${t.max_pf_rank}</span></td><td class="num">${num1(t.allplay_w)}</td><td class="num ${signCls(t.luck)}">${t.luck > 0 ? "+" : ""}${num1(t.luck)}</td>
      <td class="num">${t.coach_pct != null ? num1(t.coach_pct) + "%" : "–"}</td><td class="num">${num1(t.bench_pts)}</td>
      <td class="num" ${t.lineup_losses.length ? tipAttr(t.lineup_losses.map(x => `Wk ${x.week} vs ${x.opp}: lost by ${num2(x.lost_by)}, best lineup ${num2(x.best)}`).join("\n")) : ""}>${t.lineup_losses.length}</td>
      <td class="num">${t.moves}</td><td class="num">$${t.faab}</td><td class="num">${t.trades}</td><td class="num">${t.streak}</td></tr>`).join("")}</tbody></table></div></div>
  ${W.champion ? `<div class="card"><h2>${hint("Butterfly effect", HELP.butterfly)}</h2>${(W.butterfly || []).length
    ? `<div class="grid g2">${W.butterfly.map(b => `<div><h3>Week ${b.week}: ${esc(b.new_champion)} would be champion</h3><ol class="bf-chain">${bfLines(b).map(l => `<li>${l}</li>`).join("")}</ol></div>`).join("")}</div>`
    : `<p class="muted">No single lineup swap would have changed the champion. ${esc(W.champion.manager)} earned it.</p>`}</div>` : ""}
  <div class="grid g2">
    <div class="card"><h2>Awards</h2><table data-nosort><tbody>${awards.map(([k, t, f]) => `<tr${mark(t)}><td class="small muted">${k}</td><td><b>${esc(t.manager)}</b></td><td class="num small">${f(t)}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2>Games</h2>
      <h3>Highest scores</h3><table data-nosort><tbody>${g.high.map(x => gameRow(x, x => num2(x.points))).join("")}</tbody></table>
      <h3>Biggest blowouts</h3><table data-nosort><tbody>${g.blowouts.map(x => gameRow(x, x => "+" + num2(x.margin))).join("")}</tbody></table>
      <h3>Closest games</h3><table data-nosort><tbody>${g.close.map(x => gameRow(x, x => "+" + num2(x.margin))).join("")}</tbody></table>
      <h3>Lowest scores</h3><table data-nosort><tbody>${g.low.map(x => gameRow(x, x => num2(x.points))).join("")}</tbody></table></div>
  </div>
  <div class="grid g2">
    <div class="card"><h2>Players</h2>
      <h3>Most points started</h3><table data-nosort><tbody>${P.top.map((p, i) => `<tr><td class="num muted small">${i + 1}</td><td>${posBadge(p.pos)} ${pName(p)}</td><td class="num">${num1(p.points)}</td></tr>`).join("")}</tbody></table>
      <h3>Best single games</h3><table data-nosort><tbody>${P.best_games.map(p => `<tr${mark(p)}><td>${posBadge(p.pos)} ${pName(p)} <span class="muted small">${esc(p.manager)}</span></td><td class="num">${num2(p.points)}</td><td class="small muted">wk ${p.week}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2>Each team's MVP</h2><table data-nosort><tbody>${P.mvp.map(m => `<tr${mark(m)}><td><b>${esc(m.manager)}</b></td><td>${posBadge(m.pos)} ${pName(m)}</td><td class="num">${num1(m.points)}</td><td class="small muted">${m.starts} starts</td></tr>`).join("")}</tbody></table>
      <p class="muted small">Most points in that team's starting lineup.</p></div>
  </div>
  <div class="grid g2">
    <div class="card"><h2>Best pickup by team</h2><table data-nosort><thead><tr><th>Manager</th><th>Player</th><th class="num">${hint("Points", HELP.pickupPts)}</th><th class="num">Cost</th></tr></thead>
      <tbody>${K.best.map(p => `<tr${mark(p)}><td><b>${esc(p.manager)}</b></td><td>${posBadge(p.pos)} ${pName(p)} <span class="muted small">${p.week ? `wk ${p.week}` : "offseason"}</span></td><td class="num">${num1(p.points)}</td><td class="num">${p.bid ? "$" + p.bid : "free"}</td></tr>`).join("") || '<tr><td class="muted">No pickups started a game.</td></tr>'}</tbody></table></div>
    <div class="card"><h2>Biggest bids</h2><table data-nosort><tbody>${K.bids.map(p => `<tr${mark(p)}><td><b>${esc(p.manager)}</b></td><td>${posBadge(p.pos)} ${pName(p)}</td><td class="num">$${p.bid}</td><td class="num small muted">${num1(p.points)} pts</td></tr>`).join("") || '<tr><td class="muted">No bids.</td></tr>'}</tbody></table>
      <p class="muted small">Points: what he scored in their lineup the rest of the season.</p></div>
  </div>
  <div class="card"><h2>${hint(`Trades (${T.list.length})`, HELP.fleece)}</h2>${T.list.length ? `<div class="tg-grid">${T.list.map(x => {
      const fl = T.fleece && x.id === T.fleece.id;
      return tradeGraphic(retroTrade(x, W.me), null, { cls: fl ? "fleece" : "",
        head: `<b>${esc(x.date)}</b> <span class="muted small">${x.week ? `week ${x.week}` : "offseason"}</span>${fl ? ` <span class="badge acc-Likely" ${tipAttr("The biggest win by total return this season.")}>Fleece of the year</span>` : ""}` });
    }).join("")}</div>
      <p class="muted small" style="margin-top:10px">Values are today's. Each bar splits the trade by total return: what each side got, valued today (one star counts for more than several smaller pieces), plus the points it scored for them.</p>` : '<p class="muted">No trades this season.</p>'}</div>
  ${D ? `<div class="card"><h2>${esc(D.label)}</h2>
    <p>${D.first ? `First pick: ${posBadge(D.first.pos)} ${pName(D.first)} to <b>${esc(D.first.manager)}</b>.` : ""} ${D.n} picks, valued on draft day and today.</p>
    <div class="grid g2"><div><h3>Steals</h3><table data-nosort><tbody>${D.steals.map(p => `<tr><td>${posBadge(p.pos)} ${pName(p)} <span class="muted small">${esc(p.manager)} · #${p.pick_no}</span></td><td class="num delta-pos">+${fmt(p.change)}</td></tr>`).join("")}</tbody></table></div>
      <div><h3>Busts</h3><table data-nosort><tbody>${D.busts.map(p => `<tr><td>${posBadge(p.pos)} ${pName(p)} <span class="muted small">${esc(p.manager)} · #${p.pick_no}</span></td><td class="num delta-neg">${fmt(p.change)}</td></tr>`).join("")}</tbody></table></div></div></div>` : ""}`;
}

function wireWrapped(W) {
  const sel = $("#wr-season");
  if (sel) sel.onchange = () => (location.hash = `#/wrapped/${sel.value}`);
  const play = $("#wr-play");
  if (play) play.onclick = () => playWrapped(W);
}

// Recap effects: a background scene behind each slide, all CSS animation (pauses with the show,
// skipped with reduced motion). Each takes (W, slide, d), d = when the big number lands, in seconds.
const WR_BALL = `<svg viewBox="0 0 64 36" aria-hidden="true"><path d="M2 18Q32-9 62 18Q32 45 2 18Z" fill="#7c3f17" stroke="#3b1d0a" stroke-width="1.5"/><path d="M11 9Q6 18 11 27M53 9Q58 18 53 27" stroke="#f5f5f4" stroke-width="2.2" fill="none"/><path d="M23 18h18M26 14.5v7M30 14.5v7M34 14.5v7M38 14.5v7" stroke="#f5f5f4" stroke-width="2" stroke-linecap="round"/></svg>`;
const fxR = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
const fxPick = a => a[Math.floor(Math.random() * a.length)];
const fxMany = (n, f) => Array.from({ length: n }, (_, k) => f(k)).join("");
const fxFall = (n, d, glyph, o = {}) => `<div class="fx-fall">${fxMany(n, () => `<i style="left:${fxR(-4, 98)}%;font-size:${fxR(o.min || 22, o.max || 54)}px;--dx:${fxR(-10, 10)}vw;--r:${fxR(-(o.rot ?? 360), o.rot ?? 360)}deg;animation-duration:${fxR(o.t1 || 4, o.t2 || 7)}s;animation-delay:${fxR(d, d + (o.spread || 5))}s">${glyph()}</i>`)}</div>`;
const fxThrow = (d, t = 2.6) => `<div class="fx-throw" style="--d:${d}s;--t:${t}s"><div class="fx-arc"><div class="fx-spin">${WR_BALL}</div></div></div>`;
const fxBursts = (n, d) => fxMany(n, () => {
  const c = fxPick(["#fde68a", "#f9a8d4", "#93c5fd", "#86efac", "#fca5a5", "#c4b5fd", "#ffffff"]), dd = fxR(d, d + 3), t = fxR(1.8, 2.8), r = fxR(12, 22);
  return `<div class="fx-burst" style="left:${fxR(8, 92)}%;top:${fxR(10, 60)}%">${fxMany(16, k => `<i style="--a:${k * 22.5}deg;--c:${c};--r:${r}vmin;animation-delay:${dd}s;animation-duration:${t}s"></i>`)}</div>`;
});
const WR_BEAM = o => `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="wr-beam-${String(o).replace(".", "")}" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#fff" stop-opacity="${o}"/><stop offset=".78" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><polygon points="46,0 54,0 100,100 0,100" fill="url(#wr-beam-${String(o).replace(".", "")})"/></svg>`;
const fxBeams = (o = 0.28) => `<div class="fx-beam" style="left:-14vw;--a1:-30deg;--a2:6deg">${WR_BEAM(o)}</div><div class="fx-beam" style="left:80vw;--a1:30deg;--a2:-6deg;animation-delay:-1.6s">${WR_BEAM(o)}</div>`;
const WR_SUN = (() => {
  let p = "";
  const pt = deg => `${(100 * Math.cos(deg * Math.PI / 180)).toFixed(1)} ${(100 * Math.sin(deg * Math.PI / 180)).toFixed(1)}`;
  for (let k = 0; k < 20; k++) p += `M0 0L${pt(k * 18)}L${pt(k * 18 + 6)}Z`;
  return `<svg viewBox="-100 -100 200 200" aria-hidden="true"><defs><radialGradient id="wr-sun-g" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="100">
    <stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><path d="${p}" fill="url(#wr-sun-g)"/></svg>`;
})();
const fxSun = d => `<div class="fx-sun" style="animation-delay:0s,${d}s">${WR_SUN}</div>`;
// A chalkboard play: X's and O's, then the routes draw in.
function fxPlay(d) {
  const O = [[140, 160], [165, 160], [190, 160], [215, 160], [240, 160], [190, 188], [60, 160], [330, 160], [265, 160], [190, 218]];
  const X = [[152, 128], [178, 128], [204, 128], [230, 128], [140, 98], [195, 94], [250, 98], [62, 118], [328, 118], [128, 46], [262, 46]];
  const R = [[[60, 160], [60, 78], [112, 42]], [[330, 160], [330, 92], [288, 92]], [[265, 160], [265, 122], [334, 102]], [[190, 218], [118, 218], [86, 182]]];
  let k = 0;
  const at = () => `style="animation-delay:${(d + 0.05 * k++).toFixed(2)}s"`;
  const o = O.map(([x, y]) => `<circle class="fx-chalk" cx="${x}" cy="${y}" r="7" ${at()}/>`).join("");
  const x = X.map(([x, y]) => `<path class="fx-chalk" d="M${x - 6} ${y - 6}l12 12m0-12l-12 12" ${at()}/>`).join("");
  const r = R.map((pts, j) => {
    const [p, q] = pts.slice(-2), a = Math.atan2(q[1] - p[1], q[0] - p[0]), t0 = d + 1.3 + j * 0.45;
    const h = t => `${(q[0] + 11 * Math.cos(a + t)).toFixed(1)} ${(q[1] + 11 * Math.sin(a + t)).toFixed(1)}`;
    return `<path class="fx-route" pathLength="1" d="M${pts.map(p => p.join(" ")).join("L")}" style="animation-delay:${t0.toFixed(2)}s"/>
      <path class="fx-chalk" d="M${h(2.6)}L${q.join(" ")}L${h(-2.6)}" style="animation-delay:${(t0 + 0.75).toFixed(2)}s"/>`;
  }).join("");
  return `<svg class="fx-play" viewBox="0 0 400 240" aria-hidden="true">${o}${x}${r}</svg>`;
}
// A heart monitor, one beat per 1.1s (the number beats along with it).
function fxEkg() {
  let p = "M0 100";
  for (let x = 0; x < 1200; x += 300) p += `L${x + 150} 100l12-25l12 50l12-120l14 150l12-55l10 0`;
  p += "L1200 100";
  return `<svg class="fx-ekg" viewBox="0 0 1200 200" preserveAspectRatio="none" aria-hidden="true"><path class="base" d="${p}"/><path class="pen" pathLength="1" d="${p}"/></svg>`;
}
const WR_FX = {
  field: (W, s, d) => `<div class="fx-field">${fxMany(12, k => `<i style="animation-delay:${(-k * 12 / 12).toFixed(2)}s"></i>`)}</div>${fxThrow(d + 0.3)}${fxThrow(d + 3.4, 2.4)}`,
  butterfly: () => `<div class="fx-fly">${fxMany(10, () => `<i style="top:${fxR(5, 88)}%;font-size:${fxR(22, 46)}px;animation-duration:${fxR(10, 17)}s;animation-delay:${fxR(-14, 1)}s"><b style="animation-duration:${fxR(0.16, 0.28)}s">🦋</b></i>`)}</div>`,
  points: (W, s, d) => `<div class="fx-rise">${fxMany(28, () => `<i class="fx-chip" style="left:${fxR(2, 92)}%;--dx:${fxR(-4, 4)}vw;font-size:${fxR(18, 46)}px;animation-duration:${fxR(3, 6)}s;animation-delay:${fxR(d - 1, d + 4)}s">${fxPick(["+6", "+6", "+6", "+3", "+2", "+1", "+4", "+0.5", "+1.2"])}</i>`)}</div>`,
  spot: () => fxBeams(),
  fire: (W, s, d) => `<div class="fx-heat"></div><div class="fx-rise">${fxMany(46, () => `<i class="fx-ember" style="left:${fxR(0, 100)}%;--dx:${fxR(-8, 8)}vw;--s:${fxR(3, 9)}px;animation-duration:${fxR(2.2, 4.6)}s;animation-delay:${fxR(-2, 3)}s"></i>`)}${fxMany(7, () => `<i class="fx-emoji" style="left:${fxR(4, 94)}%;--dx:${fxR(-3, 3)}vw;font-size:${fxR(28, 56)}px;animation-duration:${fxR(3.5, 5.5)}s;animation-delay:${fxR(d, d + 4)}s">🔥</i>`)}</div>`,
  fireworks: (W, s, d) => fxBursts(7, d),
  blowout: (W, s, d) => fxMany(3, k => `<div class="fx-ring" style="animation-delay:${(d + 0.35 + k * 0.16).toFixed(2)}s"></div>`)
    + `<div class="fx-streaks">${fxMany(16, () => `<i style="top:${fxR(4, 96)}%;width:${fxR(10, 32)}vw;animation-duration:${fxR(0.45, 1)}s;animation-delay:${fxR(d + 0.3, d + 1.5)}s"></i>`)}</div>`,
  ekg: () => fxEkg(),
  waivers: (W, s, d) => {
    const names = [...new Set([...W.pickups.best, ...W.pickups.bids].map(p => p.name))];
    return names.length ? fxFall(Math.min(28, names.length * 3), d, () => `<span class="fx-pill">+ ${esc(fxPick(names))}</span>`, { min: 13, max: 20, rot: 18, t1: 5, t2: 9, spread: 6 }) : "";
  },
  money: (W, s, d) => fxFall(48, d, () => fxPick(["<b>$</b>", "<b>$</b>", "<b>$</b>", "💵", "💵", "💰"]), { min: 26, max: 66, t1: 3, t2: 6, spread: 4 }),
  sparkle: (W, s, d) => `<div class="fx-twinkle">${fxMany(36, () => `<i style="left:${fxR(2, 97)}%;top:${fxR(2, 95)}%;font-size:${fxR(10, 36)}px;animation-duration:${fxR(1.6, 3)}s;animation-delay:${fxR(d - 1, d + 3)}s">✦</i>`)}</div>`,
  ticker: W => {
    const names = [...new Set(W.trades.list.flatMap(t => t.sides.flatMap(x => x.received.map(a => a.name))))].filter(Boolean);
    if (!names.length) return "";
    return fxMany(4, k => {
      const seq = [];
      while (seq.length < 14) seq.push(...[...names].sort(() => Math.random() - 0.5));
      const txt = seq.slice(0, 14).map(esc).join(" ⇄ ") + " ⇄ ";
      return `<div class="fx-lane${k % 2 ? " rev" : ""}" style="top:${7 + k * 24}%;animation-duration:${fxR(30, 44)}s"><span>${txt}</span><span>${txt}</span></div>`;
    });
  },
  sheep: (W, s, d) => `<div class="fx-sheep">${fxMany(12, k => `<i style="animation-delay:${(k * 0.75 - 2.5).toFixed(2)}s;font-size:${fxR(44, 84)}px;bottom:${fxR(2, 14)}vh"><b style="animation-delay:-${fxR(0, 0.5)}s">🐑</b></i>`)}</div>`,
  flash: (W, s, d) => fxBeams(0.18) + `<div class="fx-flash">${fxMany(16, () => `<i style="left:${fxR(3, 97)}%;top:${fxR(5, 95)}%;animation-duration:${fxR(1.6, 3.4)}s;animation-delay:${fxR(0, 3)}s"></i>`)}</div>`,
  clover: (W, s, d) => fxFall(30, d, () => fxPick(["🍀", "🍀", "🍀", "🍀", "🎲"]), { min: 24, max: 52, t1: 5, t2: 9 }),
  rain: () => `<div class="fx-rain">${fxMany(80, () => `<i style="left:${fxR(-10, 125)}%;animation-duration:${fxR(0.6, 1.1)}s;animation-delay:${fxR(-1, 1)}s;opacity:${fxR(0.25, 0.75)}"></i>`)}</div>`,
  sun: (W, s, d) => fxSun(d),
  play: (W, s, d) => fxPlay(d),
  champ: (W, s, d) => `<div class="fx-drum"></div><div class="fx-white" style="animation-delay:${d}s"></div>${fxSun(d)}${fxBursts(7, d + 0.4)}
    <div class="fx-trophy" style="animation-delay:${d + 0.2}s,${d + 1.2}s">🏆</div>`,
  kick: (W, s, d) => `<svg class="fx-posts" viewBox="0 0 100 120" aria-hidden="true"><path d="M50 120V62M14 62H86M14 62V2M86 62V2"/></svg>
    <div class="fx-kick" style="--d:${d}s"><div class="fx-kick-y"><div class="fx-tumble">${WR_BALL}</div></div></div>
    <div class="fx-good" style="animation-delay:${d + 1.35}s">It's good!</div>`,
};

// The slides, built from the season's stats. Each: { kicker, big, count?, sub, extra, ms, reveal?, confetti?,
// fx? (a WR_FX scene), theme? (background colors), bigFx? (an entrance for the number), shine?, shake? }.
function wrappedSlides(W) {
  const out = [], so = W.done ? "" : " so far";
  const add = s => out.push({ ms: 6500, ...s });
  const g = W.games, P = W.players, K = W.pickups, T = W.trades, L = W.lineups, D = W.draft;
  const me = W.standings.find(t => t.user_id === W.me);
  const pic = p => headshot(p.player_id || p.id, p.name);  // a small photo before a name in a slide's text
  add({ fx: "field", kicker: esc(W.league || "Your league"), big: String(W.season), sub: `Wrapped${so}`, extra: `${W.n_teams} teams. ${W.weeks} weeks. ${W.totals.games} games.<br>Here's how it went.`, ms: 5000 });
  add({ fx: "points", kicker: "Together, the league scored", count: { to: W.totals.points, f: v => fmt(v) }, sub: "points", extra: `About ${num1(W.totals.points / Math.max(W.totals.games * 2, 1))} per team, per week.` });
  if (P.top[0]) add({ fx: "spot", photo: P.top[0], kicker: "No one was started for more points than", big: esc(P.top[0].name), text: true, sub: `${num1(P.top[0].points)} points`,
    extra: `Then ${P.top.slice(1, 3).map(p => `${pic(p)}${esc(p.name)} (${num1(p.points)})`).join(" and ")}.` });
  if (P.best_games[0]) { const b = P.best_games[0]; add({ fx: "fire", photo: b, theme: ["#3b0a0a", "#c2410c"], kicker: "The best single game of the season", count: { to: b.points, f: num2 }, sub: `points from ${esc(b.name)}`, extra: `Week ${b.week}, for ${esc(b.manager)}.` }); }
  if (g.high[0]) { const x = g.high[0]; add({ fx: "fireworks", kicker: "The highest score of the year", count: { to: x.points, f: num2 }, sub: `${esc(x.manager)}, week ${x.week}`, extra: `${esc(x.opp)} put up ${num2(x.opp_points)} and never stood a chance.` }); }
  if (g.blowouts[0]) { const x = g.blowouts[0]; add({ fx: "blowout", bigFx: "wr-slam", shake: true, kicker: "The biggest blowout", count: { to: x.margin, f: num2 }, sub: "points of daylight", extra: `${esc(x.manager)} ${num2(x.points)}, ${esc(x.opp)} ${num2(x.opp_points)}. Week ${x.week}.` }); }
  if (g.close[0]) { const x = g.close[0]; add({ fx: "ekg", bigFx: "wr-beat", theme: ["#2a0612", "#9f1239"], kicker: "And the closest call", count: { to: x.margin, f: num2 }, sub: "points", extra: `${esc(x.manager)} edged ${esc(x.opp)} ${num2(x.points)} to ${num2(x.opp_points)} in week ${x.week}${x.playoffs ? ", in the playoffs" : ""}.` }); }
  add({ fx: "waivers", kicker: "The waiver wire was busy", count: { to: W.totals.pickups, f: v => fmt(v) }, sub: "pickups", extra: `$${fmt(W.totals.faab)} of FAAB spent.${K.most_active ? ` ${esc(K.most_active.manager)} made the most moves (${K.most_active.n}).` : ""}` });
  if (K.bids[0]) { const b = K.bids[0]; add({ fx: "money", photo: b, theme: ["#052e16", "#166534"], kicker: "The biggest bid", count: { to: b.bid, f: v => "$" + fmt(v) }, sub: `${esc(b.manager)} on ${esc(b.name)}`, extra: b.points >= 50 ? `It paid off: ${num1(b.points)} points in their lineup.` : `What it bought: ${num1(b.points)} points in their lineup.` }); }
  if (K.best[0]) { const b = K.best[0]; add({ fx: "sparkle", photo: b, shine: true, theme: ["#1e0b3b", "#6d28d9"], kicker: "The pickup of the year", big: esc(b.name), text: true, sub: `${num1(b.points)} points for ${esc(b.manager)}`, extra: `${b.bid ? `Cost: $${b.bid}.` : "Cost: nothing. Free agent."} ${b.week ? `Picked up in week ${b.week}.` : "Picked up in the offseason."}` }); }
  if (T.list.length) add({ fx: "ticker", kicker: "Deals were made", count: { to: T.list.length, f: v => fmt(v) }, sub: T.list.length === 1 ? "trade" : "trades", extra: T.most_active ? (T.most_active.tied > 1 ? `${T.most_active.tied} managers tied for the most, with ${T.most_active.n} each.` : `${esc(T.most_active.manager)} was the busiest dealer, with ${T.most_active.n}.`) : "" });
  if (T.fleece) { const f = T.fleece; add({ fx: "sheep", theme: ["#0c2a3a", "#0e7490"], kicker: "The fleece of the year", big: esc(f.winner), text: true, sub: `won the deal by ${fmt(f.gap)} in value (${num1(f.pct)}%)`, ms: 8000,
    extra: tradeGraphic(retroTrade(f, W.me), null, { cls: "on-slide" }) + '<div class="wr-note">By total return: points scored plus value kept or cashed out</div>' }); }
  if (D && D.first) add({ fx: "flash", photo: D.first, theme: ["#0b0b12", "#3f3f46"], kicker: esc(D.label), big: esc(D.first.name), text: true, sub: `went first overall, to ${esc(D.first.manager)}`,
    extra: [D.steals[0] && D.steals[0].change > 0 ? `Steal: ${pic(D.steals[0])}${esc(D.steals[0].name)} at #${D.steals[0].pick_no}, up ${fmt(D.steals[0].change)}.` : "",
      D.busts[0] && D.busts[0].change < 0 ? `Ouch: ${pic(D.busts[0])}${esc(D.busts[0].name)} at #${D.busts[0].pick_no}, down ${fmt(-D.busts[0].change)}.` : ""].filter(Boolean).join("<br>") });
  if (W.luck.lucky && W.luck.unlucky) add({ fx: "clover", theme: ["#022c22", "#047857"], kicker: "Lady luck had favorites", big: esc(W.luck.lucky.manager), text: true, sub: `won ${num1(W.luck.lucky.luck)} more games than their scores deserved`,
    extra: `${esc(W.luck.unlucky.manager)} got the opposite: ${num1(-W.luck.unlucky.luck)} wins short of their all-play pace.` });
  if (L.most_bench) add({ fx: "rain", theme: ["#0b1120", "#334155"], kicker: "Set it and regret it", count: { to: L.most_bench.bench_pts, f: num1 }, sub: `points left on ${esc(L.most_bench.manager)}'s bench`,
    extra: L.best_coach ? `Best lineup setter: ${esc(L.best_coach.manager)}, at ${num1(L.best_coach.coach_pct)}% of the best possible.` : "" });
  if (me) {
    const mvp = P.mvp.find(m => m.user_id === W.me), pk = K.best.find(p => p.user_id === W.me);
    add({ fx: "field", kicker: "Now, about you", big: `#${me.rank}`, sub: `${me.w}-${me.l}${me.t ? "-" + me.t : ""} · ${num1(me.pf)} points (#${me.pf_rank} in the league)`,
      extra: me.luck <= -1 ? `The schedule wasn't kind: ${num1(-me.luck)} fewer wins than your scores earned.` : me.luck >= 1 ? `Luck was on your side: ${num1(me.luck)} more wins than your scores earned.` : "Your record matched your scores." });
    if (mvp) add({ fx: "sun", photo: mvp, shine: true, kicker: "Your MVP", big: esc(mvp.name), text: true, sub: `${num1(mvp.points)} points in ${mvp.starts} starts`, extra: pk ? `Best pickup: ${pic(pk)}${esc(pk.name)}, ${num1(pk.points)} points${pk.bid ? ` for $${pk.bid}` : " for free"}.` : "" });
    add({ fx: "play", theme: ["#0d1f17", "#1f4d36"], kicker: "Your lineups", count: { to: me.coach_pct || 0, f: v => num1(v) + "%" }, sub: "of your best possible lineup, started",
      extra: me.lineup_losses.length ? `${me.lineup_losses.length} loss${me.lineup_losses.length === 1 ? "" : "es"} your best lineup would have won. ${num1(me.bench_pts)} points on the bench.` : "Not one loss your bench could have saved." });
  }
  if (W.champion) {
    const c = W.champion;
    add({ kicker: `And your ${W.season} champion is…`, big: esc(c.manager), text: true, reveal: true, confetti: true, ms: 9500, theme: ["#1c1206", "#a16207"], fx: "champ", shine: true,
      sub: `${c.record ? c.record + (c.seed ? `, the ${c.seed} seed` : "") : ""}`,
      extra: c.final ? `Beat ${esc(c.final.opp)} ${num2(c.final.points)} to ${num2(c.final.opp_points)} in the final.` : "" });
    const b = (W.butterfly || [])[0];
    if (b) add({ fx: "butterfly", theme: ["#0b1d2e", "#0e7490"], kicker: "But it all hinged on", count: { to: Math.abs(b.swing), f: num1 }, ms: 17000,
      sub: `points. One lineup call in week ${b.week}, and ${esc(b.new_champion)} is the champion instead.`,
      extra: `<div class="wr-chain">${bfLines(b).map((l, k) => `<div class="wr-a" style="--d:${(2.6 + k * 1.6).toFixed(1)}s">${l}</div>`).join("")}</div>` });
  } else if (W.standings[0]) {
    const t = W.standings[0];
    add({ fx: "sun", kicker: "Leading the way so far", big: esc(t.manager), text: true, sub: `${t.w}-${t.l}, ${num1(t.pf)} points`, extra: "The season isn't over yet." });
  }
  add({ fx: "kick", kicker: `That's a wrap on ${W.season}${so}`, big: "Thanks for playing", text: true, sub: "", extra: '<div class="wr-btns"><button class="primary" data-wr="explore">Explore the stats</button><button data-wr="again">Watch again</button></div>', ms: 60000, end: true });
  return out;
}

function playWrapped(W) {
  const slides = wrappedSlides(W);
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stage = document.createElement("div");
  stage.className = "wr-stage";
  stage.setAttribute("role", "dialog");
  stage.setAttribute("aria-modal", "true");
  stage.setAttribute("aria-label", `${W.season} season recap`);
  stage.innerHTML = `<div class="wr-bars">${slides.map(() => "<i><b></b></i>").join("")}</div>
    <div class="wr-top"><button class="wr-icon" data-wr="pause" aria-label="Pause">❚❚</button><button class="wr-icon" data-wr="close" aria-label="Close">✕</button></div>
    <div class="wr-fx" aria-hidden="true"></div><div class="wr-slide" aria-live="polite"></div><div class="wr-confetti" aria-hidden="true"></div>
    <div class="wr-hint">Tap the right side for next, the left for back</div>`;
  document.body.appendChild(stage);
  document.body.style.overflow = "hidden";
  let i = -1, timer = null, left = 0, started = 0, paused = false;
  const bars = [...stage.querySelectorAll(".wr-bars b")];
  const body = stage.querySelector(".wr-slide"), confetti = stage.querySelector(".wr-confetti"), fx = stage.querySelector(".wr-fx");
  const close = () => { clearTimeout(timer); document.removeEventListener("keydown", key); stage.remove(); document.body.style.overflow = ""; };
  const arm = ms => { clearTimeout(timer); left = ms; started = performance.now(); timer = setTimeout(() => show(i + 1), ms); };
  const setPaused = p => {
    paused = p;
    stage.classList.toggle("paused", p);
    stage.querySelector('[data-wr="pause"]').textContent = p ? "▶" : "❚❚";
    stage.querySelector('[data-wr="pause"]').setAttribute("aria-label", p ? "Play" : "Pause");
    if (p) { clearTimeout(timer); left -= performance.now() - started; } else arm(left);
  };
  function show(n) {
    if (n >= slides.length) return close();
    i = Math.max(0, n);
    const s = slides[i], [c1, c2] = s.theme || WR_THEMES[i % WR_THEMES.length];
    stage.style.background = `radial-gradient(120% 90% at 20% 10%, ${c2}, ${c1})`;
    bars.forEach((b, k) => { b.style.animation = "none"; b.style.width = k < i ? "100%" : "0"; });
    const cur = bars[i];
    void cur.offsetWidth;
    cur.style.animation = `wr-fill ${s.ms}ms linear forwards`;
    const delay = s.reveal ? 2.6 : 0.5;
    fx.innerHTML = !calm && WR_FX[s.fx] ? WR_FX[s.fx](W, s, delay) : "";
    body.innerHTML = `<div class="wr-in ${s.end ? "wr-end" : ""} ${s.shake && !calm ? "wr-shake" : ""}" style="--sd:${delay + 0.4}s">
      <div class="wr-kicker wr-a" style="--d:0s">${s.kicker}</div>
      ${s.photo ? headshot(s.photo.player_id || s.photo.id, s.photo.name, "wr-photo wr-a", `style="--d:${Math.max(0, delay - 0.25).toFixed(2)}s"`) : ""}
      <div class="wr-big ${s.text ? "wr-text" : ""} wr-a ${s.reveal ? "wr-pop" : ""} ${s.bigFx || ""}" style="--d:${delay}s">${s.count ? s.count.f(0) : s.shine ? `<span class="wr-shine">${s.big}</span>` : s.big}</div>
      ${s.sub ? `<div class="wr-sub wr-a" style="--d:${delay + 0.6}s">${s.sub}</div>` : ""}
      ${s.extra ? `<div class="wr-extra wr-a" style="--d:${delay + 1.2}s">${s.extra}</div>` : ""}</div>`;
    confetti.innerHTML = "";
    if (s.count) {
      const el = body.querySelector(".wr-big");
      if (calm) el.textContent = s.count.f(s.count.to);
      else setTimeout(() => {
        const t0 = performance.now(), dur = 1400;
        const tick = now => {
          if (!el.isConnected) return;
          const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
          el.textContent = s.count.f(Math.round(s.count.to * e * 100) / 100);
          if (k < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, delay * 1000);
    }
    if (s.confetti && !calm) setTimeout(() => {
      if (!confetti.isConnected || slides[i] !== s) return;
      const colors = ["#fde68a", "#f9a8d4", "#93c5fd", "#86efac", "#fca5a5", "#c4b5fd"];
      confetti.innerHTML = Array.from({ length: 90 }, () => `<i style="left:${Math.random() * 100}%;background:${colors[Math.floor(Math.random() * colors.length)]};
        --dx:${(Math.random() - 0.5) * 30}vw;--r:${Math.random() * 720}deg;animation-delay:${Math.random() * 0.8}s;animation-duration:${2.8 + Math.random() * 2}s"></i>`).join("");
    }, delay * 1000);
    body.querySelectorAll("[data-wr]").forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (b.dataset.wr === "explore") close(); else show(0);
    });
    if (paused) setPaused(false);
    arm(s.ms);
  }
  const key = e => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowRight") show(i + 1);
    else if (e.key === "ArrowLeft") show(i - 1);
    else if (e.key === " ") { e.preventDefault(); setPaused(!paused); }
  };
  document.addEventListener("keydown", key);
  stage.addEventListener("click", e => {
    const b = e.target.closest("[data-wr]");
    if (b) { if (b.dataset.wr === "close") close(); else if (b.dataset.wr === "pause") setPaused(!paused); return; }
    if (e.target.closest("button, a")) return;
    if (e.clientX < innerWidth * 0.3) show(i - 1); else show(i + 1);
  });
  show(0);
  stage.querySelector('[data-wr="close"]').focus();
}

// ---------------------------------------------------------------- second half
Object.assign(HELP, {
  h2Outlook: "Points a game expected from here, in your league's scoring: the average of a usage model (points, targets and carries so far; backtested on 2016–2025 seasons) and Sleeper's projections for the remaining weeks.",
  h2Gain: "Points a week the team's best lineup would gain with him, over the rest of the regular season. Byes and projected absences count. Below: the same for the fantasy playoff weeks.",
  h2PerK: "Lineup points gained over the rest of the season per 1,000 of dynasty value: how cheaply he helps now.",
  h2Model: "What his volume says: points a game expected from his points so far plus his targets and carries (targets count 1.5). Blank when his role is too small or he has fewer than 3 games.",
});

async function viewSecondHalf(rid) {
  const H = await api(`/api/secondhalf${rid ? `?roster_id=${rid}` : ""}`);
  if (!H.week) return `<div class="card"><h1>Second half</h1><p class="muted">The outlook needs regular-season weeks left to play. Check back next season.</p></div>`;
  setTimeout(() => { const s = $("#h2-team"); if (s) s.onchange = e => { location.hash = `#/secondhalf/${e.target.value}`; }; }, 0);
  const span = ws => ws.length > 1 ? `weeks ${ws[0]}–${ws[ws.length - 1]}` : ws.length ? `week ${ws[0]}` : "none";
  const one = n => (n == null ? "–" : n.toFixed(1));
  const chg = n => (n == null ? "–" : `<span class="${n >= H.move ? "delta-pos" : n <= -H.move ? "delta-neg" : "muted"}">${n > 0 ? "+" : ""}${n.toFixed(1)}</span>`);
  const who = r => `<b>${posBadge(r.pos)} ${playerLink(r.id, r.name)}</b>${r.injury ? ` <span class="badge acc-Possible">${esc(r.injury)}</span>` : ""}
    <div class="muted small">${r.age ? r.age + "y · " : ""}${esc(r.nfl_team || "")}</div>`;
  const owner = r => `<a href="#/team/${r.owner_rid}">${esc(r.owner)}</a> <span class="muted small">${r.owner_odds != null ? r.owner_odds.toFixed(0) + "%" : ""}</span>
    ${r.seller ? '<span class="badge tag">seller</span>' : r.contender ? '<span class="badge res-even">contending</span>' : ""}`;
  const outlook = r => `<b>${one(r.rate)}</b><div class="muted small">so far ${one(r.so_far)}</div>`;
  const dl = H.deadline || {};
  const dlTxt = !dl.week ? "no deadline" : dl.weeks_left == null ? `week ${dl.week}` : dl.weeks_left < 0 ? "passed" : dl.weeks_left === 0 ? "this week" : `${dl.weeks_left} week${dl.weeks_left === 1 ? "" : "s"} away`;
  const targetTable = rows => `<div class="scroll"><table><thead><tr><th>Player</th><th>Owner</th><th class="num">${hint("Outlook", HELP.h2Outlook)}</th>
      <th class="num">${hint("Lineup gain", HELP.h2Gain)}</th><th class="num">Value</th><th class="num">${hint("Pts per 1k", HELP.h2PerK)}</th><th>Why</th>${H.is_me ? "<th></th>" : ""}</tr></thead>
    <tbody>${rows.map(r => `<tr><td>${who(r)}</td><td>${owner(r)}</td><td class="num" data-sort="${r.rate}">${outlook(r)}</td>
      <td class="num" data-sort="${r.gain_week}"><b>+${r.gain_week.toFixed(1)}</b>/wk<div class="muted small">playoffs +${r.gain_po.toFixed(1)}</div></td>
      <td class="num">${fmt(r.value)}</td><td class="num">${r.per_k.toFixed(1)}</td><td class="small">${esc(r.reasons[0] || "")}</td>
      ${H.is_me ? `<td><button class="small" onclick='openInEvaluator(${JSON.stringify({ b: r.owner_rid, aGives: [], bGives: [{ kind: "player", id: r.id }] })})'>Trade for</button></td>` : ""}</tr>`).join("")
      || `<tr><td colspan="8" class="muted">Nobody on another roster would start for this team.</td></tr>`}</tbody></table></div>`;
  const targets = `<div class="card"><h2>Win-now targets for ${esc(H.manager)}</h2>
      <p class="muted small">Players on other rosters who'd raise ${H.is_me ? "your" : "this team's"} best lineup the most from here. Players on teams with ${H.contender_odds}%+ playoff odds are listed last: contenders rarely sell starters.
        Sellers are rebuilding teams or teams under ${H.seller_odds}%.</p>
      <h3>Biggest upgrades</h3>${targetTable(H.biggest)}
      <h3>Best value</h3><p class="muted small">At least 1 point a week, ranked by lineup points per 1,000 of dynasty value: veterans who help now and cost little in a dynasty trade.</p>${targetTable(H.cheap)}</div>`;
  const sell = `<div class="card"><h2>Contenders who'd gain most from ${H.is_me ? "your" : `${esc(H.manager)}'s`} players</h2>
      <p class="muted small">Points a week each team with 50%+ playoff odds would add to its best lineup. These are the players contenders should pay most for before the deadline${H.is_me ? ` (see <a href="#/deadline">Deadline</a> for asking prices)` : ""}.</p>
      <div class="scroll"><table data-nosort><thead><tr><th>Player</th><th class="num">${hint("Outlook", HELP.h2Outlook)}</th><th>Contenders (lineup gain a week)</th><th>Note</th></tr></thead>
      <tbody>${H.sell.map(r => `<tr><td>${who(r)}</td><td class="num">${outlook(r)}</td>
        <td>${r.buyers.map(b => `<div><a href="#/team/${b.roster_id}">${esc(b.manager)}</a> <b>+${b.gain_week.toFixed(1)}</b> <span class="muted small">${b.playoff_pct.toFixed(0)}% playoffs</span>
          ${H.is_me ? `<button class="small" onclick='openInEvaluator(${JSON.stringify({ b: b.roster_id, aGives: [{ kind: "player", id: r.id }], bGives: [] })})'>Shop</button>` : ""}</div>`).join("")}</td>
        <td class="small">${esc(r.reasons[0] || "")}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">No contender would start any of these players.</td></tr>`}</tbody></table></div></div>`;
  const moverTable = rows => `<table data-nosort><tbody>${rows.map(r => `<tr><td>${posBadge(r.pos)} ${playerLink(r.id, r.name)}<div class="muted small">${esc(r.owner)}</div></td>
      <td class="num">${one(r.so_far)} → <b>${one(r.rate)}</b></td><td class="num">${chg(r.change)}</td><td class="small">${esc(r.reasons[0] || "")}</td></tr>`).join("")
      || '<tr><td class="muted">None.</td></tr>'}</tbody></table>`;
  const rebuilding = H.is_me && H.window === "rebuild";
  return `<div class="card"><div class="row spread"><h1>Second half</h1>
      <label class="field">Team<select id="h2-team">${H.teams.map(t => `<option value="${t.roster_id}" ${t.roster_id === H.roster_id ? "selected" : ""}>${esc(t.manager)}${t.window === "contend" ? " (contending)" : ""}</option>`).join("")}</select></label></div>
    <p class="muted">Who should score more or less from here, and which trades help ${H.is_me ? "you" : esc(H.manager)} win now. Left: regular season ${span(H.reg_weeks)}, fantasy playoffs ${span(H.po_weeks)}.
      ${rebuilding ? "You're rebuilding, so the contender sections show what other teams will chase; pick a contender above to see the league through their eyes." : ""}</p>
    <div class="tiles">
      <div class="tile"><div class="k">Games left</div><div class="v">${H.reg_weeks.length}</div><div class="d muted">+ ${H.po_weeks.length} playoff weeks</div></div>
      <div class="tile"><div class="k">Playoff odds</div><div class="v">${H.playoff_pct != null ? H.playoff_pct.toFixed(0) + "%" : "–"}</div><div class="d muted">${esc(H.manager)}</div></div>
      <div class="tile"><div class="k">Lineup a week</div><div class="v">${one(H.base_week)}</div><div class="d muted">best lineup, outlook points</div></div>
      <div class="tile"><div class="k">Trade deadline</div><div class="v">${dl.week || "–"}</div><div class="d muted">${dlTxt}</div></div>
    </div>
    <details class="tableview"><summary>What predicts a second half?</summary>
      <ul class="notes small">
        <li><b>Volume beats points.</b> Targets and carries per game predict RB, WR and TE scoring better than points per game. Players whose points lag their volume tend to catch up, and players scoring above it tend to cool off. When this model and a points-only forecast disagreed by 1.5+ points a game at midseason, the model was right 64–70% of the time (RB 68%, WR 64%, TE 70%). For WRs the edge fades after week 11.</li>
        <li><b>Recent form adds little.</b> The last 3 games and a rising or falling role barely improved on season averages.</li>
        <li><b>Matchups barely carry over.</b> The points a defense allowed by position in weeks 1–8 correlate only 0.18 with what it allows in weeks 9–17. The remaining schedule helped a little for RBs only, and the fantasy-playoff schedule (weeks 15–17) predicted nothing at any position.</li>
        <li><b>QBs regress.</b> Hot and cold starts both drift back toward the middle; volume adds nothing for them.</li>
        <li>Backtest: nflverse weekly stats 2016–2025, players with 3+ games and 5+ PPR points a game, each season predicted from the others. Sleeper's projections are averaged in because they know about injuries, trades and depth charts.</li>
        <li>In trade math, contenders' win-now value moves by up to 15% where the usage model and a points-only forecast disagree (QBs not at all). That counts in a team's real gain, not in what other managers are assumed to see.</li>
      </ul></details></div>
  ${rebuilding ? sell + targets : targets + sell}
  <div class="card"><h2>${H.is_me ? "Your" : `${esc(H.manager)}'s`} players from here</h2>
    <div class="scroll"><table><thead><tr><th>Player</th><th class="num">So far</th><th class="num">${hint("Usage model", HELP.h2Model)}</th><th class="num">Sleeper</th>
      <th class="num">${hint("Outlook", HELP.h2Outlook)}</th><th class="num">Change</th><th class="num">Games left</th><th>Why</th></tr></thead>
    <tbody>${H.mine.map(r => `<tr><td>${who(r)}</td><td class="num">${one(r.so_far)}<div class="muted small">${r.games} g</div></td><td class="num">${one(r.model)}</td><td class="num">${one(r.sleeper)}</td>
      <td class="num"><b>${one(r.rate)}</b></td><td class="num" data-sort="${r.change ?? 0}">${chg(r.change)}</td>
      <td class="num" data-sort="${r.left + r.left_po}">${r.left}/${r.weeks_reg}<div class="muted small">playoffs ${r.left_po}/${r.weeks_po}</div></td>
      <td class="small"><ul class="notes" style="margin:0">${r.reasons.map(x => `<li>${esc(x)}</li>`).join("")}</ul></td></tr>`).join("")}</tbody></table></div></div>
  <div class="grid g2">
    <div class="card"><h2>Risers across the league</h2><p class="muted small">Outlook ${H.move}+ points a game above their pace so far.</p>${moverTable(H.risers)}</div>
    <div class="card"><h2>Fallers across the league</h2><p class="muted small">Outlook ${H.move}+ points a game below their pace so far: sell-high candidates.</p>${moverTable(H.fallers)}</div>
  </div>`;
}

// ---------------------------------------------------------------- track record
Object.assign(HELP, {
  trLineup: "Each completed week replayed with that week's Sleeper projections: the app's lineup is the most projected points from the players the team had that week (taxi players left out), scored with what those players actually scored. Only QB/RB/WR/TE slots count.",
  trMiss: "Average miss in points a game against what players actually scored since the snapshot (players with 2+ games since). Lower is better.",
  trVs: "Median value change vs. players at the same position and value level in the same snapshot, and how many beat them. Positive = did better than similar players.",
});

async function viewTrack() {
  const T = await cachedApi("track", "/api/track-record");
  const L = T.lineups, me = L.teams.find(t => t.is_me);
  const one = n => (n == null ? "–" : n.toFixed(1));
  const sgn = n => `<span class="${signCls(n)}">${n > 0 ? "+" : ""}${one(n)}</span>`;
  const addDays = (d, n) => { const x = new Date(d + "T00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const H = T.h2[0], V = T.values[0], S = T.suggestions;
  const rel = s => (!s || !s.n ? '<span class="muted">–</span>' : `<span class="${signCls(s.median_pct)}">${pct(s.median_pct, 0)}</span> <span class="muted small">${s.beat_pct}% beat · ${s.n}</span>`);
  const names = xs => xs.map(x => `${esc(x.name)} <span class="muted small">(${x.proj != null ? `proj ${x.proj}, ` : ""}scored ${x.pts})</span>`).join(", ");
  const assets = xs => xs.map(a => `${a.pos && a.pos !== "PICK" ? posBadge(a.pos) + " " : ""}${pName(a)}`).join("<br>");
  const waiting = T.first ? `The first snapshot was saved ${shortDate(T.first)}.` : "The first snapshot is saved the next time the app builds the league.";

  const lineupCard = `<div class="card"><h2>${hint("Start/sit", HELP.trLineup)}</h2>
    ${L.mine.length ? `<p class="muted small">Your lineups vs. the app's for weeks ${L.weeks[0]}–${L.weeks[L.weeks.length - 1]}. These are replays: the app's pick uses the projections Sleeper has for that week now, which may differ a little from the ones you saw before kickoff.</p>
    <div class="scroll"><table data-nosort><thead><tr><th>Week</th><th class="num">You</th><th class="num">App</th><th class="num">Best possible</th><th class="num">App − you</th><th>Where you differed</th></tr></thead>
      <tbody>${L.mine.map(r => `<tr><td>${r.week}</td><td class="num">${one(r.you)}</td><td class="num">${one(r.app)}</td><td class="num">${one(r.best)}</td><td class="num">${sgn(r.app - r.you)}</td>
        <td class="small">${r.app_start.length ? `App: ${names(r.app_start)}<br>You: ${names(r.you_start)}` : '<span class="muted">Same lineup</span>'}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No completed weeks yet this season.</p>`}
    ${L.teams.length ? `<h3>Around the league</h3><p class="muted small">Share of the best possible score each manager started, and what the app's lineups would have scored from the same rosters.</p>
    <div class="scroll"><table><thead><tr><th>Manager</th><th class="num">Started</th><th class="num">App</th><th class="num">App − them</th><th class="num">Weeks app did better</th></tr></thead>
      <tbody>${L.teams.map(t => `<tr class="${t.is_me ? "mine" : ""}"><td><a href="#/team/${t.roster_id}">${esc(t.manager)}</a></td><td class="num" data-sort="${t.you_pct}">${one(t.you_pct)}%</td>
        <td class="num" data-sort="${t.app_pct}">${one(t.app_pct)}%</td><td class="num" data-sort="${t.diff}">${sgn(t.diff)}</td><td class="num">${t.app_wins} of ${t.weeks}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${L.error ? `<p class="muted small">Couldn't replay lineups: ${esc(L.error)}</p>` : ""}</div>`;

  const h2Card = `<div class="card"><h2>Second-half outlook</h2>
    ${T.h2.length ? `<p class="muted small">Each weekly snapshot's outlook vs. what players actually scored a game since, next to their pace at the time (points a game so far) and Sleeper's projection. If the outlook misses by less than the pace, it's adding something.</p>
    <div class="scroll"><table data-nosort><thead><tr><th>Snapshot</th><th class="num">Players</th><th class="num">${hint("Outlook miss", HELP.trMiss)}</th><th class="num">Pace miss</th><th class="num">Sleeper miss</th><th class="num">Usage model miss</th><th class="num">Risers/fallers right</th></tr></thead>
      <tbody>${T.h2.map(r => `<tr><td>${shortDate(r.date)} <span class="muted small">wk ${r.week}${r.weeks.length ? `, graded on wks ${r.weeks[0]}–${r.weeks[r.weeks.length - 1]}` : ""}</span></td><td class="num">${r.n}</td>
        <td class="num"><b>${one(r.outlook)}</b></td><td class="num">${one(r.pace)}</td><td class="num">${one(r.sleeper)}</td><td class="num">${one(r.model)}</td>
        <td class="num">${r.movers_hit != null ? `${r.movers_hit}% <span class="muted small">of ${r.movers}</span>` : "–"}</td></tr>`).join("")}</tbody></table></div>
    <h3>Biggest calls from ${shortDate(H.date)}</h3><table data-nosort><thead><tr><th>Player</th><th class="num">Pace then</th><th class="num">Outlook</th><th class="num">Since</th><th></th></tr></thead>
      <tbody>${H.examples.map(x => `<tr><td>${posBadge(x.pos)} ${playerLink(x.id, x.name)}</td><td class="num">${one(x.so_far)}</td><td class="num">${one(x.rate)}</td>
        <td class="num"><b>${one(x.actual)}</b> <span class="muted small">${x.n} g</span></td><td>${x.hit ? '<span class="badge acc-Likely">right way</span>' : '<span class="badge acc-Unlikely">wrong way</span>'}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">${waiting} The outlook is graded once players have played ${T.h2_games} games since a snapshot${T.first ? `, so the first grades arrive about two weeks after ${shortDate(T.first)}` : ""}.</p>`}</div>`;

  const vCard = `<div class="card"><h2>${hint("Value calls", HELP.trVs)}</h2>
    ${T.values.length ? `<p class="muted small">Sell-timing verdicts, the buy-low list and your sell candidates from each snapshot at least ${T.value_days} days old, vs. similar players since. The age-curve backtest found sell verdicts trail similar players by about 10% over a year and rising ones beat them by about 4%; a few weeks is a short look.</p>
    <div class="scroll"><table data-nosort><thead><tr><th>Snapshot</th><th>Sell now</th><th>Sell within a year</th><th>Hold</th><th>Rising</th><th>Buy low</th><th>Your sell list</th></tr></thead>
      <tbody>${T.values.map(r => `<tr><td>${shortDate(r.date)} <span class="muted small">${r.days} days</span></td><td>${rel(r.verdicts.sell)}</td><td>${rel(r.verdicts.soon)}</td>
        <td>${rel(r.verdicts.hold)}</td><td>${rel(r.verdicts.rising)}</td><td>${rel(r.buylow)}</td><td>${rel(r.sell)}</td></tr>`).join("")}</tbody></table></div>`
    : `<p class="muted">${waiting} Value calls are graded after ${T.value_days} days${T.first ? `: the first on ${shortDate(addDays(T.first, T.value_days))}` : ""}.</p>`}</div>`;

  const sCard = `<div class="card"><h2>Trade suggestions</h2>
    ${S.n ? `<p class="muted small">Every suggestion shown in <a href="#/partners">Find trades</a>, and how the two sides' values have moved since (today's values; a used pick counts as the player taken with it). ${S.graded ? `Of ${S.graded} at least ${T.value_days} days old, the side you'd get gained on the side you'd give in <b>${S.beat_pct}%</b> (median ${S.median_change > 0 ? "+" : ""}${fmt(S.median_change)}).` : ""}</p>
    <div class="scroll"><table><thead><tr><th>Shown</th><th>With</th><th>You give</th><th>You get</th><th class="num">Then</th><th class="num">Now</th><th class="num">Since</th><th>Made?</th></tr></thead>
      <tbody>${S.rows.map(r => `<tr><td data-sort="${r.date}">${shortDate(r.date)}</td><td><a href="#/team/${r.partner_rid}">${esc(r.partner)}</a></td><td class="small">${assets(r.give)}</td><td class="small">${assets(r.get)}</td>
        <td class="num">${signed(r.then)}</td><td class="num">${signed(r.now)}</td><td class="num" data-sort="${r.change}">${signed(r.change)}</td>
        <td class="small">${r.made ? `<span class="badge acc-Likely">${r.made === "these players" ? "Yes" : "Traded with them"}</span>` : '<span class="muted">No</span>'}</td></tr>`).join("")}</tbody></table></div>`
    : `<p class="muted">None logged yet. Suggestions are logged when <a href="#/partners">Find trades</a> shows them.</p>`}</div>`;

  return `<div class="card"><h1>Track record</h1>
    <p class="muted">How the app's own calls have turned out in this league. The models were tested on past seasons; this checks them on yours as results come in. A snapshot of the outlooks and value calls is saved once a week while the app is running${T.snapshots.length ? ` (${T.snapshots.length} so far)` : ""}.</p>
    <div class="tiles">
      <div class="tile ${me && me.diff > 0 ? "" : "mine"}"><div class="k">Start/sit</div><div class="v">${me ? sgn(me.diff) : "–"}</div><div class="d muted">${me ? `app vs. your lineups, ${me.weeks} weeks` : "no weeks yet"}</div></div>
      <div class="tile"><div class="k">Second-half miss</div><div class="v">${H ? one(H.outlook) : "–"}</div><div class="d muted">${H ? `pace missed by ${one(H.pace)}` : "not graded yet"}</div></div>
      <div class="tile"><div class="k">Sell calls</div><div class="v">${V && V.verdicts.sell.n ? pct(V.verdicts.sell.median_pct, 0) : "–"}</div><div class="d muted">${V ? "vs. similar players" : "not graded yet"}</div></div>
      <div class="tile"><div class="k">Suggestions logged</div><div class="v">${S.n || 0}</div><div class="d muted">${S.made || 0} made</div></div>
    </div></div>
  ${lineupCard}${h2Card}${vCard}${sCard}`;
}

// ---------------------------------------------------------------- draft day
Object.assign(HELP, {
  ddChance: "Chance he's still on the board when this pick comes up, from 300 mock drafts of the picks in between. Each manager takes the best value adjusted for their draft habits and positional needs, with some randomness.",
  ddRank: "Your order: value adjusted for your roster's long-term needs.",
  ddAfter: "Chance he's still there at your following pick if you take someone else with your next one (300 mock drafts).",
  ddCost: "Difference in market pick value between that pick and yours, by slot (Settings › pick multipliers apply).",
});

async function viewDraftDay(replay, at) {
  const D = await api(`/api/draftday${replay ? `?replay=1${at ? `&at=${at}` : ""}` : ""}`);
  const head = `<div class="card"><div class="row spread"><h1>Draft day${replay ? " · replay" : ""}</h1>
    ${replay ? `<a href="#/draftday">Back to the live draft room</a>` : D.can_replay ? `<a href="#/draftday/replay">Replay last year's draft</a>` : ""}</div>`;
  if (!D.status) return head + `<p class="muted">${replay ? "There's no completed rookie draft to replay yet." :
    "There's no upcoming rookie draft in Sleeper yet. Sleeper creates next year's draft after the league renews; once it exists (and the commissioner sets the order), this page follows it live: the board, your next pick, and what moving up or down costs."}</p>
    ${!replay && D.can_replay ? `<p>Try it on last year's draft: <a href="#/draftday/replay">Replay it pick by pick →</a></p>` : ""}
    <p class="muted small">Until then, <a href="#/draftprep">Upcoming draft</a> has projected pick slots and mock drafts.</p></div>`;
  if (D.poll) state.poll = setTimeout(() => { if (location.hash === "#/draftday") route(); }, 15000);
  const C = D.current, N = D.next, N2 = D.next2;
  const status = { pre_draft: "Not started", drafting: "Live", paused: "Paused", complete: "Complete" }[D.status] || D.status;
  const when = D.start_time ? new Date(D.start_time).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
  const intro = replay
    ? `<p class="muted">Stepping through the ${D.season} rookie draft as if it were live. It uses today's values, so it knows how that class turned out. Manager habits come only from drafts before it.</p>
       <div class="row"><a class="btn" href="#/draftday/replay/${Math.max(1, D.at - 1)}">◀ Pick ${Math.max(1, D.at - 1)}</a>
         <b>Before pick ${D.at} of ${D.total}</b><a class="btn" href="#/draftday/replay/${Math.min(D.total, D.at + 1)}">Pick ${Math.min(D.total, D.at + 1)} ▶</a>
         ${(D.my_nos || []).length ? `<span class="muted small">Your picks:</span> ${D.my_nos.map(n => `<a href="#/draftday/replay/${n}">#${n}</a>`).join(" ")}` : ""}</div>`
    : `<p class="muted">The ${D.season} rookie draft: <b>${status}</b>${when ? ` · ${D.status === "pre_draft" ? "starts" : "started"} ${when}` : ""}${D.poll ? ". This page refreshes every 15 seconds." : "."}</p>
       ${D.order_set ? "" : `<div class="warnbox">Sleeper doesn't have the draft order yet, so picks can't be placed. The board is below.</div>`}`;
  const tiles = C ? `<div class="tiles">
      <div class="tile ${C.is_me ? "mine" : ""}"><div class="k">On the clock</div><div class="v">${esc(C.label)}</div><div class="d muted">${C.is_me ? "<b>You</b>" : esc(C.manager)}</div></div>
      <div class="tile"><div class="k">Your next pick</div><div class="v">${N ? esc(N.label) : "–"}</div><div class="d muted">${N ? (N.away ? `${N.away} pick${N.away === 1 ? "" : "s"} away` : "now") : "none left"}</div></div>
      <div class="tile"><div class="k">After that</div><div class="v">${N2 ? esc(N2.label) : "–"}</div><div class="d muted">${(D.my_picks || []).length} picks left</div></div>
      <div class="tile"><div class="k">Your pick's value</div><div class="v">${D.pick_value ? fmt(D.pick_value) : "–"}</div><div class="d muted">market price of the slot</div></div>
    </div>` : D.status === "complete" ? `<p>The draft is complete.</p>` : "";
  const onClock = C && C.is_me && D.board.length ? (() => {
    const top = [...D.board].sort((a, b) => a.rank - b.rank).slice(0, 3);
    return `<div class="warnbox"><b>You're on the clock.</b> Your top three: ${top.map(b => `<b>${pName(b)}</b> (${b.pos}, ${fmt(b.value)}${N2 && b.after != null ? `; ${b.after}% to last until ${esc(N2.label)} if you pass` : ""})`).join(", ")}.
      ${N2 ? " If two are close, take the one less likely to be there at your next pick." : ""}</div>`;
  })() : "";
  const showNext = N && N.away > 0;
  const board = `<div class="card"><h2>Best available</h2>
    <div class="scroll"><table><thead><tr><th class="num">${hint("For you", HELP.ddRank)}</th><th>Player</th><th class="num">NFL pick</th><th class="num">Starter / bust</th><th class="num">Value</th>
      ${showNext ? `<th class="num">${hint(`At ${esc(N.label)}`, HELP.ddChance)}</th>` : ""}${N2 ? `<th class="num">${hint(`At ${esc(N2.label)}`, HELP.ddAfter)}</th>` : ""}${showNext ? "<th>Likely taken by</th>" : ""}</tr></thead>
      <tbody>${D.board.map(b => `<tr><td class="num">${b.rank ?? "–"}</td><td>${posBadge(b.pos)} ${playerLink(b.id, b.name)} <span class="muted small">${esc(b.nfl_team || "")}</span></td>
        <td class="num">${b.nfl_pick ?? "–"}</td><td class="num">${b.hit != null ? `${Math.round(b.hit)}% / ${Math.round(b.bust)}%` : "–"}</td><td class="num">${fmt(b.value)}</td>
        ${showNext ? `<td class="num" data-sort="${b.next}">${b.next}%</td>` : ""}${N2 ? `<td class="num" data-sort="${b.after ?? -1}">${b.after != null ? b.after + "%" : "–"}</td>` : ""}
        ${showNext ? `<td class="small">${b.likely_by ? `${esc(b.likely_by)} <span class="muted">${b.likely_pct}%</span>` : ""}</td>` : ""}</tr>`).join("")
        || '<tr><td colspan="8" class="muted">No rookies with values left on the board.</td></tr>'}</tbody></table></div>
    <p class="muted small">Rookies not yet taken, by dynasty value. Starter / bust: how often players taken around their NFL draft slot had a starter season in their first three years, or never did (<a href="#/hitrates">Hit rates</a>).</p></div>`;
  const tg = D.targets || [];
  const chanceCells = xs => xs.map(c => `<td class="num">${c != null ? c + "%" : "–"}</td>`).join("");
  const tgHead = tg.map(t => `<th class="num">${esc(t.name.split(" ").slice(-1)[0])} there</th>`).join("");
  const moves = N && tg.length ? `<div class="grid g2">
    <div class="card"><h2>Moving up</h2>${D.up.length ? `<p class="muted small">Picks before yours: what each costs in pick value, and the chance your top targets (${tg.map(t => pName(t)).join(", ")}) are still there when it comes up. At your own pick: ${tg.map(t => `${t.next}%`).join(", ")}.</p>
      <div class="scroll"><table data-nosort><thead><tr><th>Pick</th><th>Owner</th><th class="num">${hint("Costs", HELP.ddCost)}</th>${tgHead}</tr></thead>
        <tbody>${D.up.map(u => `<tr><td>${esc(u.label)}</td><td><a href="#/team/${u.roster_id}">${esc(u.manager)}</a></td><td class="num">${fmt(u.cost)}</td>${chanceCells(u.chances)}</tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">You're on the clock: nothing to move up to.</p>`}</div>
    <div class="card"><h2>Moving down</h2>${D.down.length ? `<p class="muted small">Picks just after yours: what you'd gain in pick value, and the chance each target lasts that long if your pick goes to another team.</p>
      <div class="scroll"><table data-nosort><thead><tr><th>Pick</th><th>Owner</th><th class="num">${hint("You gain", HELP.ddCost)}</th>${tgHead}</tr></thead>
        <tbody>${D.down.map(u => `<tr><td>${esc(u.label)}</td><td><a href="#/team/${u.roster_id}">${esc(u.manager)}</a></td><td class="num">${fmt(u.gain)}</td>${chanceCells(u.chances)}</tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">No other team's picks right after yours.</p>`}</div>
  </div>
  ${(D.ref || []).length ? `<p class="muted small">For scale: ${D.ref.map(r => `${pName(r)} ${fmt(r.value)}`).join(" · ")}.</p>` : ""}` : "";
  const recent = (D.recent || []).length ? `<div class="card"><h2>Latest picks</h2><table data-nosort><tbody>${D.recent.map(r => `<tr class="${r.mine ? "mine" : ""}"><td>${esc(r.label)}</td><td>${esc(r.manager)}</td>
      <td>${r.pos ? posBadge(r.pos) + " " : ""}${playerLink(r.id, r.name)}</td><td class="num">${fmt(r.value)}</td></tr>`).join("")}</tbody></table></div>` : "";
  return head + intro + tiles + `</div>` + onClock + board + moves + recent;
}

// ---------------------------------------------------------------- offseason checklist
async function viewOffseason() {
  const O = await cachedApi("offseason", "/api/offseason");
  const head = `<div class="card"><h1>Offseason checklist</h1>
    <p class="muted">What to do between the championship and next season, in order, with the players and picks each step is about. Dates marked "around" are estimates. Tick items off as you go (saved in this browser).</p>`;
  if (!O.phases.length) return head + `<p class="muted">Your username wasn't found in the league; check Settings.</p></div>`;
  const key = `offseason:${state.ov?.config?.league_id || ""}:${O.season}`;
  let done = {};
  try { done = JSON.parse(localStorage.getItem(key) || "{}"); } catch { /* private mode: ticks last until reload */ }
  const items = O.phases.flatMap(p => p.items);
  const n = items.filter(i => done[i.id]).length;
  setTimeout(() => $$("[data-oc]").forEach(cb => cb.onchange = () => {
    done[cb.dataset.oc] = cb.checked;
    try { localStorage.setItem(key, JSON.stringify(done)); } catch { /* ignore */ }
    cb.closest(".oc-item").classList.toggle("muted", cb.checked);
    $("#oc-count").textContent = `${items.filter(i => done[i.id]).length} of ${items.length}`;
  }), 0);
  const asset = a => `<div>${a.kind === "player" ? posBadge(a.pos) + " " + playerLink(a.id, a.name) : esc(a.name)} <span class="muted small">${fmt(a.value)}${a.note ? ` · ${esc(a.note)}` : ""}</span></div>`;
  return head + `<div class="tiles"><div class="tile"><div class="k">Done</div><div class="v" id="oc-count">${n} of ${items.length}</div><div class="d muted">${O.season} offseason</div></div>
      <div class="tile"><div class="k">Next rookie draft</div><div class="v">${O.next_draft}</div><div class="d muted"><a href="#/draftday">Draft day</a></div></div></div></div>
  ${O.phases.map(p => `<div class="card"><h2>${esc(p.title)} <span class="muted small">${p.date ? `${p.approx ? "around " : ""}${shortDate(p.date)}` : ""}</span></h2>
    ${p.items.map(i => `<div class="oc-item row ${done[i.id] ? "muted" : ""}" style="align-items:flex-start;gap:12px;margin:12px 0">
      <input type="checkbox" data-oc="${esc(i.id)}" ${done[i.id] ? "checked" : ""} aria-label="Done: ${esc(i.title)}" style="margin-top:4px">
      <div style="flex:1"><b>${esc(i.title)}</b><div class="small">${esc(i.text)}${i.link ? ` <a href="${i.link}">Open →</a>` : ""}</div>
        ${i.assets.length ? `<div class="small" style="margin-top:6px">${i.assets.map(asset).join("")}</div>` : ""}</div></div>`).join("")}</div>`).join("")}`;
}

// ---------------------------------------------------------------- live matchup
Object.assign(HELP, {
  muWin: "Points so far plus each starter's projection for the part of his game still to play, with the usual week-to-week spread for what's left. Kickers and defenses use Sleeper's projected points.",
  muInjClip: "Opens X's latest video posts naming the player with the word injury, from any account: official accounts rarely post injuries, but reporters and fans often do.",
  muClip: "Free clip finder: opens X's latest video posts naming the player from the NFL's and his team's official accounts, where big plays usually appear within a few minutes.",
});
// What you had open survives each 30-second refresh: bench sections and where the plays list was scrolled.
state.mu = { seen: null, sel: null, side: "all", starters: false, pts: {}, bench: {}, listTop: 0 };

async function viewMatchup(rid, week) {
  const M = await api(`/api/matchup${rid || week ? `?${rid ? `roster_id=${rid}` : ""}${rid && week ? "&" : ""}${week ? `week=${week}` : ""}` : ""}`);
  if (!M.week) return `<div class="card"><h1>Matchup</h1><p class="muted">There's no week to show right now. Check back once the season starts.</p></div>`;
  if (!M.me) return `<div class="card"><h1>Matchup</h1><p class="muted">No matchup for this team in week ${M.week}.</p></div>`;
  const S = state.mu, A = M.me, B = M.opp;
  const list0 = $(".mu-list");
  if (list0) S.listTop = list0.scrollTop;  // the old page is still on screen while this one builds
  const mine = (await overview()).me === M.roster_id;
  const sideName = side => side === "me" ? (mine ? `You (${A.manager})` : A.manager) : B ? B.manager : "";
  const ctx = `${M.roster_id}:${M.week}`;
  if (S.ctx !== ctx) { S.ctx = ctx; S.seen = null; S.sel = null; S.pts = {}; S.listTop = 0; }
  // New big plays since the last refresh get a toast; the first load just remembers them.
  const keys = M.plays.map(p => p.key);
  if (S.seen) {
    const fresh = M.plays.filter(p => !S.seen.has(p.key));
    if (fresh.length) toast(`${fresh[0].kind === "injury" ? "Injury" : "Big play"}: ${fresh[0].name}, ${fresh[0].headline}${fresh[0].points != null ? ` (${fresh[0].points > 0 ? "+" : ""}${fresh[0].points.toFixed(1)})` : ""}${fresh.length > 1 ? ` and ${fresh.length - 1} more` : ""}`);
  }
  S.seen = new Set(keys);
  if (M.poll) state.poll = setTimeout(() => { if (location.hash.startsWith("#/matchup")) route(); }, 30000);
  const go = (r, w) => `#/matchup/${r}${w && w !== M.weeks[M.weeks.length - 1] ? `/${w}` : ""}`;
  setTimeout(() => {
    const t = $("#mu-team"), w = $("#mu-week");
    if (t) t.onchange = e => { location.hash = go(e.target.value, M.week); };
    if (w) w.onchange = e => { location.hash = go(M.roster_id, +e.target.value); };
    $$("[data-play]").forEach(el => { el.onclick = () => { S.sel = el.dataset.play; route(); }; el.onkeydown = e => { if (e.key === "Enter") el.onclick(); }; });
    $$("[data-muside]").forEach(el => el.onclick = () => { S.side = el.dataset.muside; S.sel = null; route(); });
    const st = $("#mu-starters"); if (st) st.onchange = e => { S.starters = e.target.checked; S.sel = null; route(); };
    $$("[data-mubench]").forEach(d => d.ontoggle = () => { S.bench[d.dataset.mubench] = d.open; });
    const l = $(".mu-list"); if (l) { l.scrollTop = S.listTop; l.onscroll = () => { S.listTop = l.scrollTop; }; }
  }, 0);

  const prevPts = S.pts; S.pts = {};
  const status = p => {
    const g = p.game;
    if (!g) return '<span class="muted small">no game</span>';
    const live = g.state === "in";
    const where = `${g.home ? "vs" : "@"} ${esc(g.opp)}`;
    const out = p.hurt && p.hurt.status === "Out";  // "has the ball" means nothing for a player ruled out
    return `<span class="small ${live ? "" : "muted"}">${live ? `<b>${esc(g.detail)}</b> ${where}${g.possession && !out ? ` ·<span class="${g.red_zone ? "delta-neg" : ""}">${g.red_zone ? "red zone" : "has the ball"}</span>` : ""}`
      : g.state === "post" ? `${esc(g.detail)} ${where}` : `${where} · ${esc((g.detail || "").replace(/^\d+\/\d+ - /, ""))}`}</span>`;
  };
  const hurtTag = p => p.hurt ? `<span class="badge acc-Unlikely">${esc(p.hurt.status === "Injured" ? "Injured" : p.hurt.status)}${p.hurt.part ? ` · ${esc(p.hurt.part)}` : ""}</span> ` : "";
  // Hover (or tap) a player's points: each scored stat × your league's points for it.
  const num = n => Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "");
  const ptsBreakdown = p => p.breakdown.map(([label, v, mult, pts]) => `${label}: ${num(v)} × ${num(mult)} = ${pts > 0 ? "+" : ""}${pts.toFixed(2)}`).join("\n")
    + (() => {
      const sum = p.breakdown.reduce((t, b) => t + b[3], 0);
      return `\nTotal: ${sum.toFixed(2)}` + (Math.abs(sum - p.points) >= 0.05 ? ` (Sleeper's score, ${p.points.toFixed(2)}, catches up within a minute)` : "");
    })();
  const row = (p, slot, who) => {
    const k = `${who}:${p.id}`, prev = prevPts[k];
    S.pts[k] = p.points;
    const up = prev != null && p.points > prev + 0.001;
    return `<tr class="${up ? "changed" : ""}">${slot !== undefined ? `<td class="small">${esc((slot || "").replace("SUPER_FLEX", "SF").replace("_", " "))}</td>` : ""}
      <td>${posBadge(p.pos)} ${["K", "DEF"].includes(p.pos) ? esc(p.name) : playerLink(p.id, p.name)}<div>${hurtTag(p)}${status(p)}</div>${p.line ? `<div class="small">${esc(p.line)}</div>` : ""}</td>
      <td class="num">${p.breakdown && p.breakdown.length ? `<b class="has-tip" ${tipAttr(ptsBreakdown(p))}>${p.points.toFixed(2)}</b>` : `<b>${p.points.toFixed(2)}</b>`}${up ? ` <span class="delta-pos small">+${(p.points - prev).toFixed(1)}</span>` : ""}<div class="muted small">${p.game && p.game.state !== "post" ? `proj ${p.proj.toFixed(1)}` : ""}</div></td></tr>`;
  };
  const lineupCard = (T, who) => T ? `<div class="card mu-team ${who}"><div class="row spread"><h2><span class="mu-dot ${who}"></span> ${esc(sideName(who))}</h2><span class="muted small">${T.to_play ? `${T.to_play} still to play` : "all done"}</span></div>
    <table data-nosort><tbody>${T.starters.map(p => row(p, p.slot, who)).join("")}</tbody></table>
    <details class="tableview" data-mubench="${who}" ${S.bench[who] ? "open" : ""}><summary>Bench (${T.bench.length})</summary><table data-nosort><tbody>${T.bench.map(p => row(p, undefined, who)).join("")}</tbody></table></details></div>` : "";

  // Big plays: a viewer for the selected one, and the full list to flip through.
  const shown = M.plays.filter(p => (S.side === "all" || p.side === S.side) && (!S.starters || p.starter));
  let i = Math.max(0, shown.findIndex(p => p.key === S.sel));
  const cur = shown[i];
  const tag = p => `<span class="mu-chip ${p.side}"><i></i>${esc(sideName(p.side))}${p.starter ? "" : " · bench"}</span>`;
  const ptsTxt = p => p.points == null ? "" : `<b class="${p.points > 0 ? "delta-pos" : p.points < 0 ? "delta-neg" : ""}">${p.points > 0 ? "+" : ""}${p.points.toFixed(1)}</b>`;
  const injTag = p => p.kind === "injury" ? '<span class="badge acc-Unlikely">Injury</span> ' : "";
  const when = p => p.period ? `Q${p.period} ${esc(p.clock || "")}` : "";
  const segBtn = (v, l) => `<button data-muside="${v}" class="${S.side === v ? "on" : ""}">${v === "all" ? "" : `<span class="mu-dot ${v}"></span> `}${l}</button>`;
  const viewer = cur ? `<div class="mu-play ${cur.side}">
      <div class="row spread"><div>${tag(cur)}</div><div class="small muted">${when(cur)}${cur.period ? " · " : ""}${esc(cur.nfl_team)} vs ${esc(cur.opp)}</div></div>
      <div class="mu-head">${injTag(cur)}${posBadge(cur.pos)} ${playerLink(cur.pid, cur.name)}: ${esc(cur.headline)} ${ptsTxt(cur)}</div>
      <p class="small">${esc(cur.text)}</p>
      <div class="row"><a class="btn" href="${esc(cur.x_url)}" target="_blank" rel="noopener" ${tipAttr(cur.kind === "injury" ? HELP.muInjClip : HELP.muClip)}>${cur.kind === "injury" ? "Find injury clip on X" : "Find clip on X"} ↗</a>
        ${cur.game_over ? `<a class="btn" href="${esc(cur.yt_url)}" target="_blank" rel="noopener">Game highlights on YouTube ↗</a>` : ""}
        <span style="flex:1"></span>
        <button data-play="${esc((shown[i - 1] || cur).key)}" ${i > 0 ? "" : "disabled"}>◀ Newer</button>
        <span class="small muted">${i + 1} of ${shown.length}</span>
        <button data-play="${esc((shown[i + 1] || cur).key)}" ${i < shown.length - 1 ? "" : "disabled"}>Older ▶</button></div></div>`
    : `<p class="muted">${M.plays.length ? "No big plays for this filter." : M.live ? "No big plays yet. They show up here as they happen: touchdowns, turnovers, 20+ yard plays, 5+ point plays and injuries for anyone on either roster." : "No big plays this week."}</p>`;
  const list = shown.length ? `<div class="mu-list">${shown.map(p => `<div class="mu-item ${p.side} ${p.key === (cur || {}).key ? "on" : ""}" data-play="${esc(p.key)}" tabindex="0">
      ${tag(p)} <span class="muted small">${when(p)}</span> ${injTag(p)}${posBadge(p.pos)} <b>${pName(p)}</b> ${esc(p.headline)} ${ptsTxt(p)}</div>`).join("")}</div>` : "";

  const win = M.win_pct;
  const score = (T, cls, who) => `<div style="text-align:${cls}"><div class="small"><span class="mu-dot ${who}"></span> <b>${esc(sideName(who))}</b></div><div class="mu-score">${T.points.toFixed(2)}</div><div class="muted small">projected ${T.final.toFixed(1)}</div></div>`;
  return `<div class="card"><div class="row spread"><h1>Matchup · week ${M.week}</h1>
      <div class="row"><label class="field">Team<select id="mu-team">${M.teams.map(t => `<option value="${t.roster_id}" ${t.roster_id === M.roster_id ? "selected" : ""}>${esc(t.manager)}</option>`).join("")}</select></label>
        <label class="field">Week<select id="mu-week">${M.weeks.map(w => `<option value="${w}" ${w === M.week ? "selected" : ""}>${w}</option>`).join("")}</select></label></div></div>
    <div class="row spread" style="align-items:flex-end">${score(A, "left", "me")}${B ? `<div class="muted">vs</div>${score(B, "right", "opp")}` : ""}</div>
    ${win != null ? `<div class="probbar" style="margin-top:10px"><i style="flex:${win}"></i><i style="flex:${100 - win}"></i></div>
      <p class="small">${hint("Win chance", HELP.muWin)}: <b>${win.toFixed(0)}%</b> ${esc(A.manager)}, ${(100 - win).toFixed(0)}% ${esc(B.manager)}.</p>` : ""}
    <p class="muted small">${M.poll ? `Live: refreshes every 30 seconds${M.games_on ? ` · ${M.games_on} game${M.games_on === 1 ? "" : "s"} on now` : ""}.` : M.live ? "All games are final." : "Final."} Points from Sleeper, game clocks and plays from ESPN.</p></div>
  <div class="card"><div class="row spread"><h2>Big plays</h2>
      <div class="row"><span class="seg">${segBtn("all", "Both teams")}${segBtn("me", esc(sideName("me")))}${B ? segBtn("opp", esc(sideName("opp"))) : ""}</span>
        <label class="small"><input type="checkbox" id="mu-starters" ${S.starters ? "checked" : ""}> Starters only</label></div></div>
    ${viewer}${list}</div>
  <div class="grid g2">${lineupCard(A, "me")}${lineupCard(B, "opp")}</div>`;
}
