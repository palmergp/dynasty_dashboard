// Front Office app frame: navigation (sections, tabs and the views inside a tab), the router,
// page titles and breadcrumbs, scroll and focus on navigation, search, and the light/dark
// switch. Loads after app.js, whose views it routes to.

// ---------------------------------------------------------------- navigation
// Six sections by what you're doing. Each has a few tabs, and a tab can hold several related
// views, picked from the pill bar at the top of its page. Every address from before still works
// and lands on the tab it now belongs to.
const ICONS = {
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  trade: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  players: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  draft: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/>',
  league: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 6h2a2 2 0 0 1 0 4h-2M7 6H5a2 2 0 0 0 0 4h2"/>',
  history: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
};
const svgIcon = (name, cls = "ico") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

// [address, label, what it's for (search shows it)]
const NAV = [
  { id: "home", label: "Home", tabs: [
    { id: "week", label: "This week", modes: [
      ["#/", "Overview", "What to do next, your matchup, your season and what's coming up"],
      ["#/matchup", "Live matchup", "Scores, win chance and every big play as it happens"],
      ["#/lineup", "Lineup", "The lineup with the best chance to win, and what to change in Sleeper"],
      ["#/calendar", "Calendar", "Key dates through next year's rookie draft, and what to do at each"]] },
    { id: "offseason", label: "Offseason", modes: [
      ["#/offseason", "Checklist", "What to do between the championship and next season, in order"],
      ["#/roster", "Roster room", "Next offseason's roster crunch: rookies coming in, taxi moves and cuts"]] },
  ] },
  { id: "trade", label: "Trade", tabs: [
    { id: "find", label: "Find", modes: [
      ["#/partners", "Best partners", "Teams ranked by fit, with packages to offer each"],
      ["#/deadline", "Sell before the deadline", "Your players to sell while contenders are buying"],
      ["#/buylow", "Buy low", "Players whose price dipped while their role held"],
      ["#/breakouts", "Breakouts", "Players whose role is about to grow before the market notices"],
      ["#/secondhalf", "Second half", "Who adds the most to a lineup for the rest of the season"]] },
    { id: "evaluate", label: "Evaluate", modes: [["#/trade", "Evaluate", "Build any trade and see who wins it and whether they'd accept"]] },
    { id: "plan", label: "Plan", modes: [["#/plan", "Plan", "Several trades together, or a plan proposed for your goal"]] },
  ] },
  { id: "players", label: "Players", tabs: [
    { id: "all", label: "Players", modes: [["#/players", "Rostered players", "Every rostered player's value from each source, with your overrides and notes"]] },
    { id: "fa", label: "Free agents", modes: [["#/pickups", "Free agents", "Who to add, who to drop and what to bid"]] },
  ] },
  { id: "draft", label: "Draft", tabs: [
    { id: "rookie", label: "Rookie draft", modes: [
      ["#/draftprep", "Prep", "Your picks, where they'll land, the board and future classes"],
      ["#/draftday", "Live", "The draft room: who's on the clock and who to take"]] },
    { id: "hits", label: "Hit rates", modes: [["#/hitrates", "Hit rates", "How often rookie picks become starters or busts, by round, slot and position"]] },
  ] },
  { id: "league", label: "League", tabs: [
    { id: "standings", label: "Standings", modes: [
      ["#/rankings", "Now", "Franchise rankings: every team's players and picks against the league"],
      ["#/season", "This season", "Playoff, bye and title odds from simulating the rest of the season"],
      ["#/future", "Years ahead", "Every team's projected lineup, in points a week, one, two and three years out"]] },
    { id: "managers", label: "Managers", modes: [["#/team", "Managers", "Every manager: needs, how they trade, how they draft and their pickups"]] },
    { id: "recaps", label: "Recaps", modes: [
      ["#/recap", "Weekly recap", "Scores, awards, standings and next week's preview"],
      ["#/wrapped", "Wrapped", "A season's story, played as a full-screen recap"]] },
  ] },
  { id: "history", label: "History", tabs: [
    { id: "records", label: "Record book", modes: [["#/records", "Record book", "All-time records: champions, scores, fleeces, drafts and pickups"]] },
    { id: "trades", label: "Trades", modes: [
      ["#/history", "Trade history", "Who won every trade, by total return"],
      ["#/offers", "Offer log", "Offers Sleeper doesn't show: turned down, countered or pending"],
      ["#/prices", "League prices", "What this league actually pays for each position, pick and age"]] },
    { id: "drafts", label: "Drafts", modes: [["#/drafts", "Past drafts", "Every draft class's value over time, and who drafts best"]] },
    { id: "pickups", label: "Pickups", modes: [["#/waivers", "Pickup history", "Every waiver claim and free-agent add, and how it turned out"]] },
    { id: "track", label: "Track record", modes: [["#/track", "Track record", "How the app's own calls have turned out in this league"]] },
  ] },
];
// A shared snapshot keeps only its own pages in the menus, and turns links to the rest into
// plain text.
const snap = STATIC ? { players: new Set(STATIC.players || []), trees: new Set(STATIC.trees || []) } : null;
function snapAllowed(h) {
  if (!STATIC) return true;
  const m = String(h || "").match(/^#\/([\w-]+)(?:\/([\w-]+))?/);
  if (!m) return false;
  if (m[1] === "player") return snap.players.has(m[2]);
  if (m[1] === "tree") return snap.trees.has(m[2]);
  return STATIC.pages.includes(`#/${m[1]}`);
}
if (STATIC) {
  for (const s of NAV) {
    for (const t of s.tabs) t.modes = t.modes.filter(([href]) => STATIC.pages.includes(href));
    s.tabs = s.tabs.filter(t => t.modes.length);
  }
  NAV.splice(0, NAV.length, ...NAV.filter(s => s.tabs.length));
}

// Pages that belong to a tab without being one of its views.
const DEEP = [
  [/^#\/player\//, "players", "all"],
  [/^#\/(team|drafts|waivers)\/\d+/, "league", "managers"],
  [/^#\/tree\//, "history", "trades"],
];
const navTab = (s, t) => { const sec = NAV.find(x => x.id === s); return [sec, sec.tabs.find(x => x.id === t)]; };

function locate(h) {
  for (const [re, s, t] of DEEP) if (re.test(h)) { const [sec, tab] = navTab(s, t); return { sec, tab, mode: null, deep: true }; }
  for (const sec of NAV) for (const tab of sec.tabs) for (const mode of tab.modes)
    if (h === mode[0] || (mode[0] !== "#/" && h.startsWith(mode[0] + "/"))) return { sec, tab, mode, deep: h !== mode[0] };
  return { sec: null, tab: null, mode: null, deep: false };
}

const lastPage = {};  // section -> last address visited there, so a section returns you to it
const lastMode = {};  // section/tab -> last view used in that tab
const tabHref = (sec, tab) => lastMode[`${sec.id}/${tab.id}`] || tab.modes[0][0];

function renderNav(h, L) {
  if (L.sec) lastPage[L.sec.id] = h;
  if (L.mode) lastMode[`${L.sec.id}/${L.tab.id}`] = h;
  $("#nav").innerHTML = NAV.map(s => `<a href="${lastPage[s.id] || s.tabs[0].modes[0][0]}" class="${s === L.sec ? "active" : ""}"${s === L.sec ? ' aria-current="true"' : ""}>
    ${svgIcon(s.id)}<span>${s.label}</span></a>`).join("");
  const sub = $("#subnav");
  sub.hidden = !L.sec;
  sub.innerHTML = L.sec ? L.sec.tabs.map(t => {
    const on = t === L.tab;
    return `<a href="${tabHref(L.sec, t)}" class="${on ? "active" : ""}"${on ? ' aria-current="page"' : ""}>${t.label}</a>`;
  }).join("") : "";
  const act = $("#subnav a.active");  // on phones the tabs can scroll sideways; keep the current one in view
  if (act && sub.scrollWidth > sub.clientWidth) sub.scrollLeft = act.offsetLeft - 40;
  $("#gear").classList.toggle("active", h === "#/settings");
}

// The top of every page: breadcrumbs on pages inside a tab (a player, a manager, a trade tree),
// and the tab's views as pills when it has more than one.
function pageTop(L) {
  if (!L.sec) return "";
  let crumbs = "";
  if (L.deep && state.crumb) {
    const trail = [[L.sec.label, lastPage[L.sec.id] && !locate(lastPage[L.sec.id]).deep ? lastPage[L.sec.id] : L.sec.tabs[0].modes[0][0]]];
    if (L.tab.label !== L.sec.label) trail.push([L.tab.label, tabHref(L.sec, L.tab)]);
    for (const c of state.crumb) trail.push(Array.isArray(c) ? c : [c]);
    crumbs = `<nav class="crumbs" aria-label="Breadcrumb"><ol>${trail.map(([label, href], i) =>
      `<li>${href && i < trail.length - 1 ? `<a href="${href}">${esc(label)}</a>` : `<span${i === trail.length - 1 ? ' aria-current="page"' : ""}>${esc(label)}</span>`}</li>`).join("")}</ol></nav>`;
  }
  const modes = L.tab.modes.length > 1 ? `<nav class="modes" aria-label="${esc(L.tab.label)}">${L.tab.modes.map(([href, label]) => {
    const on = L.mode && L.mode[0] === href;
    return `<a href="${href}" class="mode${on ? " on" : ""}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
  }).join("")}</nav>` : "";
  return crumbs || modes ? `<div class="pagetop">${crumbs}${modes}</div>` : "";
}

function pageTitle(L, h) {
  if (h === "#/settings") return "Settings";
  if (!L.sec) return "";
  const last = state.crumb && state.crumb.length ? state.crumb[state.crumb.length - 1] : null;
  if (last) return Array.isArray(last) ? last[0] : last;
  return L.tab.modes.length > 1 && L.mode ? `${L.mode[1]} · ${L.tab.label}` : L.tab.label;
}

// ---------------------------------------------------------------- router
const ROUTES = [
  [/^#?\/?$/, viewHome], [/^#\/partners$/, viewPartners], [/^#\/trade$/, viewTrade],
  [/^#\/team$/, viewManagers], [/^#\/team\/(\d+)(?:\/(trading|trades))?$/, viewTeam],
  [/^#\/players$/, viewPlayers], [/^#\/history$/, viewHistory],
  [/^#\/drafts$/, viewDrafts], [/^#\/drafts\/(\d+)$/, viewDraftTeam],
  [/^#\/waivers$/, viewWaivers], [/^#\/waivers\/(\d+)$/, viewWaiverTeam],
  [/^#\/rankings$/, viewRankings], [/^#\/records$/, viewRecords], [/^#\/season$/, viewSeason], [/^#\/player\/(\w+)$/, viewPlayer],
  [/^#\/draftprep$/, viewDraftPrep], [/^#\/pickups$/, viewPickups], [/^#\/breakouts$/, viewBreakouts],
  [/^#\/deadline$/, viewDeadline], [/^#\/buylow$/, viewBuyLow], [/^#\/future$/, viewFuture], [/^#\/prices$/, viewPrices],
  [/^#\/recap(?:\/(\d+))?$/, viewRecap], [/^#\/roster$/, viewRoster], [/^#\/hitrates$/, viewHitRates], [/^#\/calendar$/, viewCalendar],
  [/^#\/lineup(?:\/(\d+))?$/, viewLineup], [/^#\/secondhalf(?:\/(\d+))?$/, viewSecondHalf], [/^#\/plan$/, viewPlan],
  [/^#\/track$/, viewTrack], [/^#\/draftday(\/replay)?(?:\/(\d+))?$/, viewDraftDay], [/^#\/offseason$/, viewOffseason],
  [/^#\/matchup(?:\/(\d+))?(?:\/(\d+))?$/, viewMatchup],
  [/^#\/wrapped(?:\/(\d+))?$/, viewWrapped],
  [/^#\/offers$/, viewOffers],
  [/^#\/tree\/([\w-]+)$/, viewTree],
  [/^#\/settings$/, viewSettings],
];
const SKELETON = `<div class="skel-page" aria-busy="true" aria-label="Loading"><div class="skel skel-h"></div><div class="skel-card"><div class="skel skel-line w60"></div><div class="skel skel-line"></div><div class="skel skel-line w80"></div></div>
  <div class="skel-card"><div class="skel skel-line w40"></div><div class="skel skel-line"></div><div class="skel skel-line w70"></div><div class="skel skel-line w90"></div></div></div>`;
const nav = { stack: [], token: 0, ready: false };

async function route() {
  const h = location.hash || "#/";
  clearTimeout(state.poll);  // a live page's refresh stops when you leave it
  closeSearch(false);
  hidePcard();
  if (STATIC && !snapAllowed(h)) {  // a snapshot opens on its home page; other pages it doesn't have say so
    if (/^#?\/?$/.test(h)) { location.replace(STATIC.home); return; }
    renderNav(h, locate(h));
    const home = locate(STATIC.home);
    $("#view").innerHTML = `<div class="card empty"><h1>Not in this snapshot</h1>
      <p class="muted">This is a read-only copy of Front Office for ${esc(STATIC.league || "the league")}, with the league's pages. The page at <code>${esc(h)}</code> isn't part of it.</p>
      <p><a class="btn primary" href="${esc(STATIC.home)}">${esc(home.mode ? home.mode[1] : "Go back")}</a></p></div>`;
    document.title = "Not in this snapshot · Front Office";
    document.body.dataset.page = h;
    return;
  }
  const L = locate(h);
  renderNav(h, L);
  // A new page starts at the top; going back to the page before returns to where you were.
  // The same page again (a refresh, or a filter that re-renders) stays put.
  const st = nav.stack, top = st[st.length - 1];
  const fresh = !top || top.h !== h;
  let restoreY = null;
  if (top) top.y = scrollY;
  if (fresh) {
    if (st.length > 1 && st[st.length - 2].h === h) { st.pop(); restoreY = st[st.length - 1].y; }
    else { st.push({ h, y: 0 }); if (st.length > 60) st.shift(); }
  }
  if (fresh && typeof _resize === "function") { window.removeEventListener("resize", _resize); clearTimeout(_resizeT); }  // nor a redraw it left pending
  const view = $("#view");
  const hit = ROUTES.map(([re, fn]) => [h.match(re), fn]).find(([m]) => m);
  if (!hit) {
    view.innerHTML = `<div class="empty"><h1>Page not found</h1><p class="muted">Nothing lives at <code>${esc(h)}</code>. Try <a href="#/">Home</a> or search (press <kbd>/</kbd>).</p></div>`;
    document.title = "Not found · Front Office";
    document.body.dataset.page = h;
    return;
  }
  const [m, fn] = hit;
  const token = ++nav.token;
  let skel = null;
  if (fresh) {
    // Show a placeholder only if the page takes a moment, so quick pages don't flash.
    skel = setTimeout(() => { if (nav.token === token) { state.crumb = null; view.innerHTML = pageTop(L) + SKELETON; } }, 140);
    if (restoreY == null) window.scrollTo(0, 0);
  }
  state.crumb = null;
  let html;
  try { html = await fn(...m.slice(1)); }
  catch (e) { html = `<div class="warnbox load-error"><b>This page didn't load.</b> ${esc(e.message)} <button type="button" onclick="route()">Try again</button></div>`; }
  clearTimeout(skel);
  if (nav.token !== token) return;  // you moved on while this page was loading
  view.classList.toggle("enter", fresh);  // a new page fades in; a refresh of the same one doesn't
  fold.page = foldPage(h);
  view.innerHTML = pageTop(L) + html;
  makeSortable(view);
  enhanceView();
  onPageBar(view);
  foldIntro(view, L.mode ? L.mode[0] : h.replace(/\/\d+.*$/, ""));
  const modes = view.querySelector(".modes"), onMode = modes && modes.querySelector(".mode.on");
  if (onMode && modes.scrollWidth > modes.clientWidth) modes.scrollLeft = onMode.offsetLeft - modes.offsetLeft - 12;  // phones: the current view's pill in sight
  if (fresh) {
    if (restoreY != null) window.scrollTo(0, restoreY);
    if (nav.ready) view.focus({ preventScroll: true });  // screen readers and keyboards start at the new page
  }
  nav.ready = true;
  document.body.dataset.page = h;  // which page is on screen (tests wait for it)
  const t = pageTitle(L, h);
  document.title = t ? `${t} · Front Office` : "Front Office";
  try {
    const ov = await overview();
    $("#league-name").textContent = `${ov.league.name} ${ov.league.season}`;
    $("#league-name").title = "Switch leagues in Settings";
  } catch { /* the page itself shows the error */ }
}

// A page's opening explanation folds to two lines once it runs longer; "More" opens it, and the
// page remembers that you opened it.
function foldIntro(view, key) {
  const h1 = view.querySelector(".card h1");
  const card = h1 && h1.closest(".card");
  const p = card && [...card.children].find(el => el.matches("p.muted") && el.textContent.trim().length > 200);
  if (!p) return;
  let open = false;
  try { open = localStorage.getItem(`intro:${key}`) === "1"; } catch { /* private mode */ }
  p.classList.add("intro");
  const b = document.createElement("button");
  b.type = "button"; b.className = "intro-more";
  const set = o => {
    p.classList.toggle("clamped", !o);
    b.textContent = o ? "Show less" : "More about this page";
    b.setAttribute("aria-expanded", String(o));
  };
  set(open);
  requestAnimationFrame(() => {
    if (!open && p.scrollHeight <= p.clientHeight + 2) { p.classList.remove("clamped"); return; }  // fits in two lines anyway
    p.after(b);
  });
  b.onclick = () => {
    open = !open; set(open);
    try { localStorage.setItem(`intro:${key}`, open ? "1" : "0"); } catch { /* ignore */ }
  };
}

// ---------------------------------------------------------------- folding cards and long tables
// Any card with a heading folds: its arrow (or a click on its title) hides everything but the
// header. What you fold or open is remembered per page; some pages start with their reference
// cards folded, so the answers come first. Long tables show their top rows until you ask for all.
const FOLD_DEFAULTS = {  // page → titles (lowercase) that start folded
  "#/": [/^sell candidates/, /^positional outlook/],
  "#/pickups": [/^available players: upside/],
  "#/breakouts": [/^breakout score vs/, /^contract-year backups/, /^depth-chart shake-ups/, /^model check/],
  "#/deadline": [/^when players are worth the most/, /^how reliable are the sell verdicts/],
  "#/buylow": [/^does buying the dip work/],
  "#/secondhalf": [/^risers across/, /^fallers across/],
  "#/drafts": [/^biggest risers/, /^biggest fallers/, /^roster construction/, /^draft picks by team/],
  "#/drafts/n": [/^roster construction/],
  "#/draftprep": [/^pick capital/, /^when to sell picks/, /^how each manager drafts/],
  "#/recap": [/^next week/, /^biggest waiver bids/, /^dynasty value movers/, /^for the league chat/],
  "#/hitrates": [/^early or late/, /^by nfl draft capital/, /^how long value lasts/, /^every pick/],
  "#/rankings": [/^what each franchise/, /^roster value over time/, /^positional strength/, /^age structure/],
  "#/wrapped": [/^games$/, /^best pickup by team/, /^biggest bids/, /draft$/],
};
const NO_FOLD = new Set(["#/settings", "#/trade"]);  // forms: nothing to fold
// Pages that also list their cards as jump links at the top.
const ON_PAGE = new Set(["#/records", "#/wrapped", "#/drafts", "#/recap", "#/draftprep", "#/deadline", "#/hitrates", "#/rankings"]);
const TRUNC_OVER = 30, TRUNC_SHOW = 25;  // tables longer than this show their top 25 rows (the CSS rule matches)
const fold = { page: "#/", saved: null };

// Which page a fold choice belongs to: a player's page is one page, a manager's draft page another.
function foldPage(h) {
  h = h || "#/";
  if (/^#\/(player|tree)\//.test(h)) return h.replace(/^(#\/\w+)\/.*/, "$1");
  if (/^#\/(drafts|waivers|team)\/\d+/.test(h)) return h.replace(/\/\d+/, "/n");
  return h.replace(/\/\d+/g, "") || "#/";
}
function foldSaved() {
  if (!fold.saved) { try { fold.saved = JSON.parse(localStorage.getItem("folds") || "{}"); } catch { fold.saved = {}; } }
  return fold.saved;
}
const foldTitle = h2 => h2.textContent.replace(/\s+/g, " ").trim();
const foldKey = (card, h2) => card.id || foldTitle(h2).toLowerCase().replace(/\d+/g, "#").replace(/[^a-z#&' ]/g, "").replace(/\s+/g, " ").trim();
// A card folds if it has its own heading (an h2 in its header) and isn't a page's opening card.
function foldHead(card) {
  if (card.tagName === "DETAILS" || card.classList.contains("record") || "nofold" in card.dataset || card.querySelector("h1")) return null;
  const head = card.firstElementChild;
  if (!head || card.children.length < 2) return null;
  return head.matches("h2") ? head : head.querySelector("h2");
}
function setFold(card, folded, save) {
  card.classList.toggle("folded", folded);
  const h2 = foldHead(card), b = h2 && h2.querySelector(":scope > .fold-btn");
  if (b) b.setAttribute("aria-expanded", String(!folded));
  if (save && h2) {
    delete card.dataset.foldAuto;  // your choice now, not the page's default
    const s = foldSaved(), pg = (s[fold.page] = s[fold.page] || {});
    pg[foldKey(card, h2)] = folded ? 1 : 0;
    try { localStorage.setItem("folds", JSON.stringify(s)); } catch { /* private mode */ }
  }
}
function foldCard(card) {
  const h2 = foldHead(card);
  if (!h2) { card.classList.remove("foldable", "folded"); return; }
  if (!h2.querySelector(":scope > .fold-btn")) {  // a card that re-renders its header gets the arrow back
    const b = document.createElement("button");
    b.type = "button"; b.className = "fold-btn";
    b.setAttribute("aria-label", foldTitle(h2));
    b.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    h2.prepend(b);
    h2.classList.add("fold-h");
  }
  card.classList.add("foldable");
  if (!("fold" in card.dataset)) {  // first sighting: your saved choice, else the page's default
    card.dataset.fold = "";
    fold.fresh = true;
    const mine = (foldSaved()[fold.page] || {})[foldKey(card, h2)];
    const t = foldTitle(h2).toLowerCase();
    const auto = mine == null && (FOLD_DEFAULTS[fold.page] || []).some(re => re.test(t));
    if (auto) card.dataset.foldAuto = "1";
    setFold(card, mine != null ? !!mine : auto, false);
  } else setFold(card, card.classList.contains("folded"), false);
}
// Folding one of two cards side by side saves no room, so a card folded only by default opens
// when a card beside it is open (on phones every card is its own row, so the defaults hold).
function foldRows(view) {
  const cards = [...view.querySelectorAll(".card")].filter(c => !c.parentElement.closest(".card") && c.getClientRects().length);
  const auto = cards.filter(c => c.dataset.foldAuto === "1" && c.classList.contains("folded"));
  if (!auto.length) return;
  const box = new Map(cards.map(c => [c, c.getBoundingClientRect()]));
  for (const c of auto) {
    const r = box.get(c);
    const open = cards.some(o => o !== c && !o.classList.contains("folded") && Math.abs(box.get(o).top - r.top) < 2
      && (box.get(o).left >= r.right - 1 || box.get(o).right <= r.left + 1));
    if (open) { delete c.dataset.foldAuto; setFold(c, false, false); }
  }
}
function truncTable(t) {
  const body = t.tBodies[0];
  if (!body || t.closest("[data-notrunc]")) return;
  const n = body.rows.length, host = t.closest(".scroll") || t;
  let b = host.nextElementSibling && host.nextElementSibling.classList.contains("trunc-more") ? host.nextElementSibling : null;
  if (n <= TRUNC_OVER) { t.classList.remove("trunc"); if (b) b.remove(); return; }
  const open = t.dataset.open === "1";
  t.classList.toggle("trunc", !open);
  if (!b) { b = document.createElement("button"); b.type = "button"; b.className = "trunc-more"; host.after(b); }
  const txt = open ? `Show the top ${TRUNC_SHOW}` : `Show all ${n} rows`;
  if (b.textContent !== txt) b.textContent = txt;  // only real changes, or the observer below would loop
  b.setAttribute("aria-expanded", String(open));
}
function enhanceView() {
  const view = $("#view");
  if (!view) return;
  fold.fresh = false;
  if (!NO_FOLD.has(fold.page)) for (const c of view.querySelectorAll(".card")) if (!c.parentElement.closest(".card")) foldCard(c);
  if (fold.fresh) foldRows(view);
  for (const t of view.querySelectorAll("table")) truncTable(t);
  if (STATIC) snapLinks(view);
}
function snapLinks(root) {  // links to pages a snapshot doesn't have: buttons go, text stays
  for (const a of root.querySelectorAll('a[href^="#/"]')) {
    if (snapAllowed(a.getAttribute("href"))) continue;
    if (a.classList.contains("btn")) { a.remove(); continue; }
    a.removeAttribute("href");
    a.classList.add("snap-off");
  }
}
// "On this page": the page's cards (or record sections) as jump links, for the longest pages.
function onPageBar(view) {
  if (!ON_PAGE.has(fold.page)) return;
  const cards = [...view.querySelectorAll(".card.foldable")].filter(c => !c.parentElement.closest(".card"));
  if (cards.length < 5) return;
  const nav = document.createElement("nav");
  nav.className = "onpage"; nav.setAttribute("aria-label", "On this page");
  nav.innerHTML = `<span class="flabel">On this page</span>` + cards.map((c, i) => {
    c.dataset.sec = i;
    const h2 = foldHead(c), label = c.dataset.chip || foldTitle(h2).replace(/\s*·.*$/, "");
    return `<a href="#" data-jump="${i}">${esc(label.length > 34 ? label.slice(0, 32) + "…" : label)}</a>`;
  }).join("");
  cards[0].before(nav);
}
document.addEventListener("click", e => {
  const jump = e.target.closest("[data-jump]");
  if (jump) {
    e.preventDefault();
    const c = document.querySelector(`#view .card[data-sec="${jump.dataset.jump}"]`);
    if (!c) return;
    if (c.classList.contains("folded")) { setFold(c, false, true); foldRows($("#view")); }
    c.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    const b = c.querySelector(".fold-btn");
    if (b) b.focus({ preventScroll: true });
    return;
  }
  const more = e.target.closest(".trunc-more");
  if (more) {
    const host = more.previousElementSibling, t = host && (host.matches("table") ? host : host.querySelector("table"));
    if (!t) return;
    const open = t.dataset.open !== "1";
    t.dataset.open = open ? "1" : "";
    truncTable(t);
    if (!open && host.getBoundingClientRect().top < 0) host.scrollIntoView({ block: "start" });
    return;
  }
  const btn = e.target.closest(".fold-btn");
  const h2 = btn ? btn.parentElement : e.target.closest(".fold-h");
  if (!h2 || (!btn && e.target.closest("a, button, input, select, label, [data-tip]"))) return;
  const card = h2.closest(".card.foldable");
  if (!card) return;
  setFold(card, !card.classList.contains("folded"), true);
  foldRows($("#view"));  // opening one of a folded pair opens its partner too
});
// Cards that load after the page (or redraw their header) get the same treatment.
(function watchView() {
  const view = $("#view");
  if (!view) return;
  let raf = 0;
  new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; enhanceView(); }); }).observe(view, { childList: true, subtree: true });
})();

// Back to the top on long pages.
(function backToTop() {
  const b = document.createElement("button");
  b.type = "button"; b.className = "to-top"; b.hidden = true;
  b.setAttribute("aria-label", "Back to top"); b.title = "Back to top";
  b.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  b.onclick = () => { window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); $("#view").focus({ preventScroll: true }); };
  document.body.append(b);
  let raf = 0;
  window.addEventListener("scroll", () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; b.hidden = scrollY < 1400; });
  }, { passive: true });
})();

// ---------------------------------------------------------------- light / dark
// Follows the device unless you pick one; the choice is saved in this browser.
const themeQuery = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => (document.documentElement.dataset.theme || (themeQuery.matches ? "dark" : "light")) === "dark";
function setTheme(t) {  // "light", "dark", or null to follow the device
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  try { if (t) localStorage.setItem("theme", t); else localStorage.removeItem("theme"); } catch { /* private mode: lasts until reload */ }
  syncTheme();
}
function syncTheme() {
  const dark = isDark(), b = $("#theme-btn");
  if (b) {
    b.innerHTML = svgIcon(dark ? "sun" : "moon");
    b.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    b.title = dark ? "Light mode" : "Dark mode";
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? "#141821" : "#ffffff";
}
themeQuery.addEventListener?.("change", syncTheme);

// ---------------------------------------------------------------- search
// "/" or Ctrl+K (⌘K) anywhere: players, managers, pages and a few actions in one box.
const PAGE_WORDS = {
  "#/": "home dashboard today todo do this next overview",
  "#/matchup": "live score scores scoreboard plays game",
  "#/lineup": "start sit start/sit lineup optimizer bench",
  "#/calendar": "dates schedule deadline when",
  "#/offseason": "checklist offseason todo",
  "#/roster": "roster crunch cuts taxi room spots",
  "#/partners": "find trades trade partners suggestions packages",
  "#/deadline": "trade deadline sell sell list contenders",
  "#/buylow": "buy low dips targets",
  "#/breakouts": "breakout sleepers role",
  "#/secondhalf": "second half rest of season playoffs contend win now",
  "#/trade": "evaluate trade calculator analyzer builder compare",
  "#/plan": "plan propose goal rebuild compete",
  "#/players": "players rostered values overrides notes",
  "#/pickups": "free agents waivers waiver wire faab adds bids fa",
  "#/draftprep": "rookie draft upcoming picks board mock prep",
  "#/draftday": "draft day live draft room on the clock",
  "#/hitrates": "hit rates bust rates rookie picks odds",
  "#/rankings": "standings rankings power franchise",
  "#/season": "playoff odds playoffs simulation title odds standings",
  "#/future": "timeline future rebuild years ahead",
  "#/team": "managers teams owners profiles",
  "#/recap": "weekly recap awards scoreboard",
  "#/wrapped": "wrapped season recap story",
  "#/records": "record book records all time champions fleece",
  "#/history": "trade history past trades grades winners",
  "#/offers": "offer log offers declined rejected countered",
  "#/prices": "league prices market",
  "#/drafts": "past drafts draft history drafter rankings grades",
  "#/waivers": "pickup history waiver history claims",
  "#/track": "track record accuracy calls",
};
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
function matchScore(q, text) {
  if (!q || !text) return 0;
  const qc = q.replace(/ /g, ""), tc = text.replace(/ /g, "");
  if (tc === qc) return 120;
  if (tc.startsWith(qc)) return 100;
  const words = text.split(" ");
  if (words.some(w => w.startsWith(qc))) return 85;
  const qw = q.split(" ");
  if (qw.length > 1 && qw.every(x => words.some(w => w.startsWith(x)))) return 80;
  if (tc.includes(qc)) return 60;
  if (qc.length >= 3) {  // letters in order: "jsn" finds Jaxon Smith-Njigba
    const inits = words.map(w => w[0]).join("");
    if (inits.startsWith(qc)) return 70;
    let i = 0;
    for (const ch of tc) if (ch === qc[i]) i++;
    if (i === qc.length) return 20;
  }
  return 0;
}

const search = { index: null, opts: [], active: 0, prevFocus: null };
async function searchIndex() {
  const ov = await overview();  // a new league (or refreshed data) brings a new overview, so the index is rebuilt
  if (search.index && search.ov === ov) return search.index;
  search.ov = ov;
  let A = { players: [], picks: [] };
  if (!STATIC) try { A = await cachedApi("offer-assets", "/api/offers/assets"); } catch { /* players come from the rostered list instead */ }
  if (!A.players.length) try { A.players = (await api("/api/players")).map(p => ({ ...p, team: p.nfl_team, on: (ov.teams.find(t => t.roster_id === p.roster_id) || {}).manager })); } catch { /* pages and managers still work */ }
  const myName = (ov.teams.find(t => t.is_me) || {}).manager;
  const ridOf = Object.fromEntries(ov.teams.map(t => [t.manager, t.roster_id]));
  const pages = [];
  for (const s of NAV) for (const t of s.tabs) for (const [href, label, what] of t.modes) {
    const name = t.modes.length > 1 ? label : t.label;
    pages.push({ kind: "page", label: name, sub: what, where: t.modes.length > 1 ? `${s.label} › ${t.label}` : s.label, href,
      key: norm(`${name} ${t.label}`), words: norm(`${s.label} ${t.label} ${label} ${PAGE_WORDS[href] || ""}`) });
  }
  if (!STATIC) pages.push({ kind: "page", label: "Settings", sub: "Your leagues, valuation weights, phone address and data health", where: "Settings", href: "#/settings",
    key: "settings", words: norm("settings config configuration leagues add league switch league weights phone data health") });
  const managers = ov.teams.map(t => ({ kind: "manager", label: t.manager, sub: `${t.team_name || ""}${t.team_name ? " · " : ""}${t.wins}-${t.losses}${t.is_me ? " · you" : ""}`,
    rid: t.roster_id, is_me: t.is_me, href: `#/team/${t.roster_id}`, key: norm(`${t.manager} ${t.team_name || ""}`) }));
  const players = A.players.map(p => ({ kind: "player", label: p.name, id: p.id, pos: p.pos, value: p.value, nfl: p.team,
    owner: p.on, mine: p.on && p.on === myName, rid: p.on ? ridOf[p.on] : null, href: `#/player/${p.id}`, key: norm(p.name) }))
    .filter(p => snapAllowed(p.href));
  const picks = A.picks.filter(p => p.value > 0 && p.on && ridOf[p.on] != null).map(p => ({ kind: "pick", label: p.name, id: p.id, value: p.value,
    owner: p.on, mine: p.on === myName, rid: ridOf[p.on], key: norm(p.name) }));
  const actions = [
    { kind: "action", label: "Refresh the data", sub: "Reload values, rosters and stats now", key: "refresh data reload update", run: refreshData },
    { kind: "action", label: "Dark mode", sub: "Switch the app's colors", key: "dark mode theme night colors", run: () => setTheme("dark") },
    { kind: "action", label: "Light mode", sub: "Switch the app's colors", key: "light mode theme day colors", run: () => setTheme("light") },
    { kind: "action", label: "Match my device's theme", sub: "Light or dark, following your system setting", key: "auto theme system device colors", run: () => setTheme(null) },
    { kind: "action", label: "Switch league", sub: "Open another saved league, or add one", key: "switch league change league add league", href: "#/settings" },
  ].filter(x => !STATIC || x.run !== refreshData && x.href !== "#/settings");
  return (search.index = { pages, managers, players, picks, actions, myName });
}
async function refreshData() {
  toast("Refreshing the data…");
  try { await api("/api/refresh", { method: "POST" }); invalidate(); search.index = null; await route(); toast("Data refreshed"); }
  catch (e) { toast(`Refresh failed: ${e.message}`); }
}

function evalWith(o) {  // open the evaluator with a player or pick on the right side
  const a = { kind: o.kind, id: o.id };
  if (o.mine) openInEvaluator({ b: null, aGives: [a], bGives: [] });
  else openInEvaluator({ b: o.rid, aGives: [], bGives: [a] });
}

function searchResults(qRaw) {
  const I = search.index, q = norm(qRaw);
  const groups = [];
  const recent = loadRecent().filter(r => !r.href || snapAllowed(r.href));
  if (!q) {
    if (recent.length) groups.push(["Recent", recent.map(r => ({ ...r, recent: true }))]);
    groups.push(["Jump to", (STATIC ? STATIC.pages.slice(0, 6) : ["#/", "#/partners", "#/trade", "#/pickups", "#/rankings", "#/records"]).map(h => I.pages.find(p => p.href === h)).filter(Boolean)]);
    return groups;
  }
  const rank = (xs, extra = () => 0, n = 6) => xs.map(x => ({ x, s: Math.max(matchScore(q, x.key), x.words ? matchScore(q, x.words) * 0.85 : 0) }))
    .filter(r => r.s > 0).sort((a, b) => b.s - a.s || extra(b.x) - extra(a.x)).slice(0, n);
  let P = rank(I.players, x => x.value || 0, 6);
  let M = rank(I.managers, () => 0, 4);
  let G = rank(I.pages, () => 0, 6);
  const looksLikePick = /\b(20\d\d|1st|2nd|3rd|4th|pick|picks)\b/.test(q);
  let K = looksLikePick ? rank(I.picks, x => x.value || 0, 6) : [];
  let X = rank(I.actions, () => 0, 3);
  const best = Math.max(0, ...[P, M, G, K, X].map(xs => xs.length ? xs[0].s : 0));
  if (best >= 80) [P, M, G, K, X] = [P, M, G, K, X].map(xs => xs.filter(r => r.s >= 50));
  const out = [];
  if (P.length) {
    const top = P[0].x, items = P.map(r => r.x);
    // A clear top player gets his actions right under him.
    const acts = [];
    if (!STATIC && P[0].s >= 80 && (P.length === 1 || P[0].s > P[1].s || q.length >= 5)) {
      if (top.mine) acts.push({ kind: "action", label: `Shop ${top.label}`, sub: "Open him in the trade evaluator, on your side", run: () => evalWith(top) });
      else if (top.rid != null) acts.push({ kind: "action", label: `Trade for ${top.label}`, sub: `Open the evaluator with ${top.owner}, him on their side`, run: () => evalWith(top) });
      else acts.push({ kind: "page", label: "Free agents", sub: `${top.label} is a free agent: see the bid and who to drop`, href: "#/pickups" });
    }
    out.push([P[0].s, "Players", [items[0], ...acts, ...items.slice(1)]]);
  }
  if (M.length) {
    const top = M[0].x, acts = [];
    if (M[0].s >= 85) {
      if (!top.is_me && !STATIC) acts.push({ kind: "action", label: `Trade with ${top.label}`, sub: "Open the evaluator with their roster", run: () => openInEvaluator({ b: top.rid, aGives: [], bGives: [] }) });
      acts.push({ kind: "page", label: `How ${top.label} trades`, sub: "Their tendencies, offers and trades", href: `#/team/${top.rid}/trading` });
      acts.push({ kind: "page", label: `${top.label}'s drafting`, sub: "Draft grade, every pick and how it turned out", href: `#/drafts/${top.rid}` });
      if (STATIC) acts.splice(0, acts.length, ...acts.filter(x => snapAllowed(x.href)));
    }
    out.push([M[0].s, "Managers", [top, ...acts, ...M.slice(1).map(r => r.x)]]);
  }
  if (K.length) out.push([K[0].s + 5, "Picks", K.map(r => ({ ...r.x, sub: `${r.x.mine ? "Yours" : `Owned by ${r.x.owner}`} · ${fmt(r.x.value)} · opens the evaluator`, run: () => evalWith(r.x) }))]);
  if (G.length) out.push([G[0].s + 1, "Pages", G.map(r => r.x)]);
  if (X.length) out.push([X[0].s - 10, "Actions", X.map(r => r.x)]);
  out.sort((a, b) => b[0] - a[0]);
  return out.map(([, label, xs]) => [label, xs]);
}

function loadRecent() { try { return JSON.parse(localStorage.getItem("search:recent") || "[]"); } catch { return []; } }
function saveRecent(o) {
  if (!o.href) return;
  const r = { kind: o.kind, label: o.label, sub: o.sub || "", href: o.href, pos: o.pos, value: o.value, owner: o.owner, mine: o.mine };
  const xs = [r, ...loadRecent().filter(x => x.href !== r.href)].slice(0, 6);
  try { localStorage.setItem("search:recent", JSON.stringify(xs)); } catch { /* ignore */ }
}

function optHTML(o, i) {
  let lead = "", meta = "", main = esc(o.label);
  if (o.kind === "player") {
    lead = headshot(o.id || String(o.href || "").split("/").pop(), o.label, "hs-sr");
    meta = `${o.nfl ? esc(o.nfl) + " · " : ""}${o.mine ? "your roster" : o.owner ? esc(o.owner) : "free agent"}`;
    return `<div class="sr-opt" role="option" id="sr-o${i}" data-i="${i}">${lead}<span class="sr-main">${posBadge(o.pos)} <b>${main}</b> <span class="muted">${meta}</span></span><span class="sr-val">${fmt(o.value)}</span></div>`;
  }
  if (o.kind === "manager") lead = `<span class="sr-ico">${svgIcon("players")}</span>`;
  else if (o.kind === "pick") lead = posBadge("PICK");
  else if (o.kind === "action") lead = `<span class="sr-ico sr-act">→</span>`;
  else lead = `<span class="sr-ico">${svgIcon(sectionIcon(o.href))}</span>`;
  const where = o.kind === "page" && o.where ? `<span class="sr-where">${esc(o.where)}</span>` : "";
  return `<div class="sr-opt" role="option" id="sr-o${i}" data-i="${i}">${lead}<span class="sr-main"><b>${main}</b>${o.sub ? `<span class="sr-sub">${esc(o.sub)}</span>` : ""}</span>${where}</div>`;
}
const sectionIcon = href => (locate(href || "#/").sec || NAV[0]).id;

function renderSearch() {
  const list = $("#sr-list"), q = $("#sr-q").value;
  if (!search.index) { list.innerHTML = `<p class="sr-empty muted">Loading…</p>`; return; }
  const groups = searchResults(q);
  search.opts = [];
  const html = groups.map(([label, xs]) => `<div class="sr-group" role="group" aria-label="${esc(label)}"><div class="sr-glabel" aria-hidden="true">${esc(label)}</div>
    ${xs.map(o => { search.opts.push(o); return optHTML(o, search.opts.length - 1); }).join("")}</div>`).join("");
  list.innerHTML = html || `<p class="sr-empty muted">Nothing matches "${esc(q)}". Try a player's last name, a manager, or a page like <i>waivers</i> or <i>record book</i>.</p>`;
  search.active = 0;
  markActive();
}
function markActive() {
  $$("#sr-list .sr-opt").forEach(el => el.classList.toggle("on", +el.dataset.i === search.active));
  const el = $(`#sr-o${search.active}`), input = $("#sr-q");
  if (el) { input.setAttribute("aria-activedescendant", el.id); el.scrollIntoView({ block: "nearest" }); }
  else input.removeAttribute("aria-activedescendant");
}
function choose(i) {
  const o = search.opts[i];
  if (!o) return;
  saveRecent(o);
  closeSearch(false);
  if (o.run) o.run();
  else if (o.href) { if (location.hash === o.href) route(); else location.hash = o.href; }
}

function buildSearch() {
  const el = document.createElement("div");
  el.id = "sr"; el.className = "sr"; el.hidden = true;
  el.innerHTML = `<div class="sr-back" data-close></div>
    <div class="sr-box" role="dialog" aria-modal="true" aria-label="Search">
      <div class="sr-in">${svgIcon("search")}
        <input id="sr-q" type="text" role="combobox" aria-expanded="true" aria-controls="sr-list" aria-autocomplete="list" autocomplete="off" spellcheck="false"
          placeholder="Search players, managers, pages…" aria-label="Search players, managers and pages">
        <button type="button" class="sr-esc" data-close aria-label="Close search">Esc</button></div>
      <div id="sr-list" class="sr-list" role="listbox" aria-label="Results"></div>
      <div class="sr-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span><span class="sr-hide-sm"><kbd>/</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd> from anywhere</span></div>
    </div>`;
  document.body.append(el);
  el.addEventListener("click", e => {
    if (e.target.closest("[data-close]")) return closeSearch(true);
    const o = e.target.closest(".sr-opt");
    if (o) choose(+o.dataset.i);
  });
  el.addEventListener("mousemove", e => {
    const o = e.target.closest(".sr-opt");
    if (o && +o.dataset.i !== search.active) { search.active = +o.dataset.i; markActive(); }
  });
  const input = $("#sr-q");
  input.addEventListener("input", renderSearch);
  input.addEventListener("keydown", e => {
    const n = search.opts.length;
    if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); if (n) { search.active = (search.active + 1) % n; markActive(); } }
    else if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) { e.preventDefault(); if (n) { search.active = (search.active - 1 + n) % n; markActive(); } }
    else if (e.key === "Enter") { e.preventDefault(); choose(search.active); }
    else if (e.key === "Escape") { e.preventDefault(); closeSearch(true); }
  });
}
async function openSearch(initial = "") {
  const el = $("#sr");
  if (!el.hidden) { $("#sr-q").focus(); return; }
  hidePcard();
  search.prevFocus = document.activeElement;
  el.hidden = false;
  document.body.classList.add("sr-open");
  const input = $("#sr-q");
  input.value = initial;
  input.focus();
  renderSearch();
  try { await searchIndex(); } catch (e) { $("#sr-list").innerHTML = `<div class="warnbox">${esc(e.message)}</div>`; return; }
  if (!el.hidden) renderSearch();
}
function closeSearch(restoreFocus) {
  const el = $("#sr");
  if (!el || el.hidden) return;
  el.hidden = true;
  document.body.classList.remove("sr-open");
  if (restoreFocus && search.prevFocus && document.contains(search.prevFocus)) search.prevFocus.focus();
}
const typing = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); openSearch(); return; }
  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(document.activeElement) && !$(".wr-stage")) { e.preventDefault(); openSearch(); }
});

// ---------------------------------------------------------------- player hover cards
// Resting the mouse on a player's name shows his last five weeks and last three seasons. Touch
// screens skip it (a tap opens his page, which has all of this and more). The card stays open
// while the pointer is on it; leaving it, Esc, scrolling or a click closes it.
const pcard = { data: new Map(), ov: null, el: null, link: null, pid: null, showT: 0, hideT: 0, preT: 0 };
const PLAYER_HREF = /^#\/player\/(\d+)$/;

function pcardFetch(pid) {
  if (pcard.ov !== state.ov) { pcard.data.clear(); pcard.ov = state.ov; }  // fresh numbers after a rebuild
  let p = pcard.data.get(pid);
  if (!p) {
    p = api(`/api/player/${pid}/card`);
    pcard.data.set(pid, p);
    p.then(C => { p.value = C; }, () => pcard.data.delete(pid));
  }
  return p;
}
function pcardWeeks(recent) {  // newest first; a run of missed weeks folds into one row
  const out = [];
  for (const g of recent) {
    const last = out[out.length - 1];
    if (g.status !== "played" && last && last.status === g.status) last.first = g.week;
    else out.push({ ...g, first: g.week });
  }
  return out;
}
function pcardHTML(C) {
  const rk = n => n ? `${esc(C.pos)}${n}` : "–";
  const years = C.years_exp == null ? "" : C.years_exp === 0 ? "rookie" : `year ${C.years_exp + 1}`;
  const meta = [C.nfl_team && C.nfl_team !== "FA" ? esc(C.nfl_team) : "", C.age != null ? `age ${C.age}` : "", years].filter(Boolean).join(" · ");
  const where = C.mine ? "On your roster" : C.owner ? `On ${esc(C.owner)}'s roster` : "Free agent";
  const weeks = pcardWeeks(C.recent || []).map(g => {
    const wk = `<span class="pc-wk">Wk ${g.first === g.week ? g.week : `${g.first}–${g.week}`}</span>`;
    return g.status === "played"
      ? `<li>${wk}<span class="pc-opp">${g.opp ? `vs ${esc(g.opp)}` : ""}</span><b class="pc-pts">${g.pts.toFixed(1)}</b><span class="pc-rk${g.rank <= 12 ? " top" : ""}">${rk(g.rank)}</span>${g.line ? `<span class="pc-line">${esc(g.line)}</span>` : ""}</li>`
      : `<li class="off">${wk}<span class="pc-opp">${GAME_STATUS[g.status] || esc(g.status)}</span></li>`;
  }).join("");
  const seasons = (C.seasons || []).map(s => s.gp
    ? `<tr><td><b>${s.season}</b>${s.team ? ` <span class="pc-team">${esc(s.team)}</span>` : ""}${s.in_progress ? ' <span class="pc-team">so far</span>' : ""}</td>
        <td class="num">${s.gp}</td><td class="num">${s.pts.toFixed(1)}</td><td class="num">${s.ppg.toFixed(1)}</td><td class="num pc-rk${s.pts_rank <= 12 ? " top" : ""}">${rk(s.pts_rank)}</td></tr>
       ${s.line ? `<tr class="pc-sline"><td colspan="5">${esc(s.line)}</td></tr>` : ""}`
    : `<tr class="off"><td><b>${s.season}</b></td><td colspan="4">${s.in_progress ? "Hasn't played yet" : "Didn't play"}</td></tr>`).join("");
  return `<div class="pc-head">${headshot(C.id || pcard.pid, C.name, "hs-pc")}<div class="pc-id"><div class="pc-name">${posBadge(C.pos)} ${esc(C.name)}</div><div class="pc-meta">${meta}</div></div>
      <div class="pc-val"><b>${fmt(C.value)}</b><span>value</span></div></div>
    <div class="pc-own">${where}${C.injury ? ` · <span class="delta-neg">${esc(C.injury)}</span>` : ""}${C.contract ? ` · ${esc(C.contract)}` : ""}</div>
    ${weeks ? `<div class="pc-sec"><div class="pc-h">Last ${C.recent.length} weeks · ${C.season}</div><ul class="pc-weeks">${weeks}</ul></div>` : ""}
    <div class="pc-sec"><div class="pc-h">Last three seasons</div>${seasons
      ? `<table class="pc-seasons"><thead><tr><th>Season</th><th class="num">Games</th><th class="num">Pts</th><th class="num">Per game</th><th class="num">Finish</th></tr></thead><tbody>${seasons}</tbody></table>`
      : `<p class="pc-none">${C.years_exp === 0 ? "Rookie: no NFL games yet." : "No NFL games in the last three seasons."}</p>`}</div>
    <div class="pc-foot">Points in your league's scoring. Finish is his rank among ${esc(C.pos)}s.</div>`;
}
// Under the name if it fits, else over it, else beside it; never on top of the name itself, so it
// can still be clicked. In a window too small for any of those, the roomier side scrolls.
function placePcard() {
  const el = pcard.el, a = pcard.link;
  if (!el || !a || !a.isConnected) return hidePcard();
  el.style.maxHeight = "";
  const r = a.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, m = 8, gap = 6, side = 14;
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const below = vh - m - r.bottom - gap, above = r.top - gap - m;
  const clampX = x => Math.max(m, Math.min(x, vw - m - w));
  let top, left;
  if (h <= below || h <= above) {
    top = h <= below ? r.bottom + gap : r.top - gap - h;
    left = clampX(r.left);
  } else if (vw - m - r.right - side >= w || r.left - side - m >= w) {
    left = vw - m - r.right - side >= w ? r.right + side : r.left - side - w;
    top = Math.max(m, Math.min(r.top + r.height / 2 - h / 2, vh - m - h));
  } else {
    const room = Math.max(below, above);
    el.style.maxHeight = `${Math.max(120, room)}px`;
    top = below >= above ? r.bottom + gap : r.top - gap - Math.min(h, room);
    left = clampX(r.left);
  }
  el.style.top = `${Math.round(top)}px`;
  el.style.left = `${Math.round(left)}px`;
}
function showPcard(a) {
  const m = (a.getAttribute("href") || "").match(PLAYER_HREF);
  if (!m || !a.isConnected) return;
  const pid = m[1];
  if (!pcard.el) {
    pcard.el = document.createElement("div");
    pcard.el.id = "pcard"; pcard.el.className = "pcard"; pcard.el.hidden = true;
    pcard.el.setAttribute("role", "tooltip");
    document.body.append(pcard.el);
  }
  const el = pcard.el, name = esc(a.textContent.trim());
  if (pcard.link && pcard.link !== a) pcard.link.removeAttribute("aria-describedby");
  pcard.link = a; pcard.pid = pid;
  a.setAttribute("aria-describedby", "pcard");
  const p = pcardFetch(pid);
  el.innerHTML = p.value ? pcardHTML(p.value)
    : `<div class="pc-head"><div class="pc-id"><div class="pc-name">${name}</div><div class="pc-meta">Loading his stats…</div></div></div>
       <div class="pc-sec"><div class="skel skel-line w70"></div><div class="skel skel-line"></div><div class="skel skel-line w40"></div></div>`;
  el.hidden = false;
  placePcard();
  if (p.value) return;
  const fill = html => { if (pcard.pid === pid && !el.hidden) { el.innerHTML = html; placePcard(); } };
  p.then(C => fill(pcardHTML(C)), e => fill(`<div class="pc-name">${name}</div><p class="pc-none">Couldn't load his stats. ${esc(e.message)}</p>`));
}
function hidePcard() {
  clearTimeout(pcard.showT); clearTimeout(pcard.hideT); clearTimeout(pcard.preT);
  if (pcard.link) pcard.link.removeAttribute("aria-describedby");
  pcard.link = pcard.pid = null;
  if (pcard.el) pcard.el.hidden = true;
}
(function wirePcards() {
  const linkAt = t => {
    const a = t instanceof Element ? t.closest('a[href^="#/player/"]') : null;
    return a && !a.closest(".pcard, #sr, .wr-stage") ? a : null;
  };
  const isOpen = () => pcard.el && !pcard.el.hidden;
  document.addEventListener("pointerover", e => {
    if (e.pointerType !== "mouse" || e.buttons) return;  // not on touch, and not while dragging or selecting
    if (isOpen() && pcard.el.contains(e.target)) { clearTimeout(pcard.hideT); return; }
    const a = linkAt(e.target);
    clearTimeout(pcard.showT); clearTimeout(pcard.preT);
    if (a && a === pcard.link && isOpen()) { clearTimeout(pcard.hideT); return; }
    if (a) {
      clearTimeout(pcard.hideT);
      // Start loading once the pointer settles on the name, so the card usually opens complete.
      const m = (a.getAttribute("href") || "").match(PLAYER_HREF);
      if (m) pcard.preT = setTimeout(() => pcardFetch(m[1]), 130);
      pcard.showT = setTimeout(() => showPcard(a), isOpen() ? 120 : 420);
      return;
    }
    if (isOpen()) { clearTimeout(pcard.hideT); pcard.hideT = setTimeout(hidePcard, 220); }  // moved off: a short grace to reach the card
  });
  document.addEventListener("pointerout", e => { if (!e.relatedTarget) { clearTimeout(pcard.showT); clearTimeout(pcard.preT); if (isOpen()) pcard.hideT = setTimeout(hidePcard, 220); } });  // left the window
  document.addEventListener("pointerdown", e => { if (isOpen() && !pcard.el.contains(e.target)) hidePcard(); }, true);
  document.addEventListener("scroll", e => { if (isOpen() && !(e.target instanceof Node && pcard.el.contains(e.target))) hidePcard(); }, { capture: true, passive: true });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && isOpen()) hidePcard(); });
  window.addEventListener("blur", hidePcard);
})();

// ---------------------------------------------------------------- start
(function start() {
  buildSearch();
  $("#search-btn").onclick = () => openSearch();
  $("#theme-btn").onclick = () => setTheme(isDark() ? "light" : "dark");
  const skip = $("#skip");
  if (skip) skip.onclick = e => { e.preventDefault(); $("#view").focus(); };
  syncTheme();
  window.addEventListener("hashchange", route);
  route();
})();
