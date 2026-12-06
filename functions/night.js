/* One night for one game, with no database code: given the current state and the
   players' orders, return the next state, or null when it isn't time yet.
   Mirrors doResolve() in the game file. */
const eng = require('./engine');
const clone = o => JSON.parse(JSON.stringify(o));

function nextState(state, orderDocs, now, force) {
  if (!state) return null;
  const cur = clone(eng.normalizeNames(clone(state)));
  if (cur.status !== 'setup' && cur.status !== 'active') return null;
  const om = {};
  for (const { id, obj } of orderDocs) {
    if (obj && obj.uid === id && obj.gameId === cur.gameId && obj.day === cur.day) om[id] = obj;
  }
  const humans = eng.humansAlive(cur);
  const all = humans.length > 0 && humans.every(u => om[u]);
  const due = !cur.paused && now >= (cur.nextResolveAt || Infinity);
  if (!force && !due && !all) return null;
  for (const u of eng.aliveUids(cur)) {
    if (eng.isCpu(cur.players[u])) { const o = eng.botOrders(cur, u); if (o) om[u] = o; }
  }
  return { prev: cur, next: clone(eng.resolveDay(cur, om)) };
}

/* When the scheduler should next look at this game (null = never). */
function dueAt(state) {
  if (!state || (state.status !== 'setup' && state.status !== 'active') || state.paused) return null;
  return typeof state.nextResolveAt === 'number' ? state.nextResolveAt : null;
}

module.exports = { nextState, dueAt };

/* Players' in-game requests (alliances, conceding, surrender, tester tools).
   Mirrors the action handlers in the game file; returns the new state or null if not allowed. */
function applyAct(state, actor, kind, args, tester) {
  const st = clone(state), P = st.players || {}, me = P[actor], u = args && args.u, day = st.day;
  if (!me) return null;
  const set = (id, patch) => { P[id] = Object.assign({}, P[id], patch); };
  const offers = (id, k, v) => { P[id] = Object.assign({}, P[id], { offers: Object.assign({}, P[id].offers, { [k]: v }) }); };
  switch (kind) {
    case 'ally-propose': if (!eng.canAlly(st, actor, u)) return null; offers(u, actor, day); break;
    case 'ally-cancel': if (!P[u]) return null; offers(u, actor, 0); break;
    case 'ally-decline': if (!P[u]) return null; offers(actor, u, 0); break;
    case 'ally-accept': {
      if (!eng.canAlly(st, actor, u) || !eng.offerFrom(st, actor, u)) return null;
      const T = eng.ALLY_TURNS, Q = P[u];
      set(actor, { ally: u, allyFrom: day + 1, allyUntil: day + T, allyCount: (me.allyCount | 0) + 1, allyNote: true });
      set(u, { ally: actor, allyFrom: day + 1, allyUntil: day + T, allyCount: (Q.allyCount | 0) + 1 });
      offers(actor, u, 0); offers(u, actor, 0); break;
    }
    case 'concede': if (st.status !== 'active') return null; set(actor, { cpu: 'conceded', cpuNote: true, style: me.style || 'turtle' }); break;
    case 'reclaim': set(actor, { cpu: null, missed: 0 }); break;
    case 'sur-decline': set(actor, { declinedSurrender: true }); break;
    case 'sur-accept': if (!eng.surrenderAvail(st, actor)) return null; Object.assign(st, { status: 'over', winner: actor, endReason: 'surrender' }); break;
    case 'pause': {
      if (!tester || st.hostId !== actor) return null;
      if (st.paused) Object.assign(st, { paused: false, pauseLeft: null, nextResolveAt: Date.now() + Math.max(5000, st.pauseLeft || st.turnMs || 300000) });
      else Object.assign(st, { paused: true, pauseLeft: Math.max(0, st.nextResolveAt - Date.now()) });
      break;
    }
    case 'start': if (st.hostId !== actor || st.status !== 'lobby') return null; return clone(eng.startFrom(st));
    case 'news': if (!tester || st.hostId !== actor) return null; st.news = st.news === false; break;
    default: return null;
  }
  st.players = P;
  return st;
}

module.exports.applyAct = applyAct;

/* Which games the daily cleanup removes. s = stored status, t = last write (ms). */
const DAY = 864e5;
const KEEP = { lobby: 7 * DAY, setup: 7 * DAY, over: 30 * DAY, active: 30 * DAY };
function staleReason(s, t, now) {
  const age = now - (t || 0), keep = KEEP[s] || 30 * DAY;
  return age > keep ? `${s || 'unknown'} game untouched for ${Math.floor(age / DAY)} days` : null;
}
module.exports.staleReason = staleReason;
module.exports.KEEP_MIN = Math.min(...Object.values(KEEP));

/* Account deletion: take a player out of one game. Returns the new state, or 'delete' to remove the game. */
const GONE = 'Former player';
function forgetPlayer(state, uid) {
  const st = clone(state), P = st.players || {};
  const mine = Object.keys(P).filter(k => k === uid || (P[k] && P[k].ctrl === uid));
  if (!mine.length) return null;
  if (st.status === 'lobby') {
    if (st.hostId === uid) return 'delete';
    mine.forEach(k => delete P[k]);
  } else {
    mine.forEach(k => {
      const p = Object.assign({}, P[k], { name: GONE, ctrl: null });
      if (st.status !== 'over' && p.alive !== false && !p.bot) Object.assign(p, { cpu: 'conceded', style: p.style || 'turtle' });
      P[k] = p;
    });
  }
  st.players = P;
  return st;
}
module.exports.forgetPlayer = forgetPlayer;

/* Public game list: a lobby is listed while it is open to anyone and has a free seat. */
function listable(st) {
  return !!(st && st.status === 'lobby' && st.pub !== false && Object.keys(st.players || {}).length < (st.seats || 6));
}

/* Lifetime stats: one record per human player when a game ends. */
function gameRecords(st, now) {
  const P = st.players || {}, all = Object.keys(P);
  const pts = st.target ? eng.ptsOf(st) : null;
  const score = u => pts ? (pts[u] ? pts[u].total : 0) : eng.cornersOf(st, u).length;
  const order = all.slice().sort((a, b) => (b === st.winner) - (a === st.winner) || score(b) - score(a));
  const out = {};
  for (const u of all) {
    const p = P[u];
    if (!p || p.bot || p.ctrl || p.name === GONE) continue;
    out[u] = {
      gameId: st.gameId, endedAt: now, won: st.winner === u, rank: order.indexOf(u) + 1, of: all.length,
      char: p.char || null, conceded: p.cpu === 'conceded', mode: st.target ? 'points' : 'lcs', len: st.lenSet || null,
      days: Math.max(0, (st.day | 0) - 1), score: score(u), ally: p.allyCount | 0, loan: !!(p.loan || p.loanUsed),
    };
  }
  return out;
}
function addToTotals(t, r) {
  t = Object.assign({ played: 0, wins: 0, top2: 0, conceded: 0, alliances: 0, loans: 0, streak: 0, bestStreak: 0, bestRank: 0, chars: {} }, t || {});
  t.played++; if (r.won) t.wins++; if (r.rank <= 2) t.top2++; if (r.conceded) t.conceded++;
  t.alliances += r.ally; if (r.loan) t.loans++;
  t.streak = r.won ? t.streak + 1 : 0; t.bestStreak = Math.max(t.bestStreak, t.streak);
  t.bestRank = t.bestRank ? Math.min(t.bestRank, r.rank) : r.rank;
  if (r.char) t.chars[r.char] = (t.chars[r.char] | 0) + 1;
  t.lastAt = r.endedAt;
  return t;
}

/* Put each player's approved nickname on their crew (and remove any the player typed in themselves). */
function applyNicks(st, nicks) {
  let changed = false;
  const P = st.players || {};
  for (const u in P) {
    const p = P[u]; if (!p || p.bot || p.ctrl) continue;
    const want = nicks[u] || null, have = p.nick || null;
    if (want !== have) { changed = true; if (want) p.nick = want; else delete p.nick; }
  }
  return changed;
}
module.exports.listable = listable;
module.exports.gameRecords = gameRecords;
module.exports.addToTotals = addToTotals;
module.exports.applyNicks = applyNicks;
