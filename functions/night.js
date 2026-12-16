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

/* ---------- lobbies (players can no longer write the game themselves) ----------
   Opening, joining and setting up a lobby are requests the server checks, like in-game ones.
   Mirrors the lobby handlers in the game file. */
const crewName = c => eng.CHAR_BY[c].name + "'s Crew";
const okChar = c => typeof c === 'string' && Object.prototype.hasOwnProperty.call(eng.CHAR_BY, c);
const LEVELS = ['easy', 'normal', 'hard'];
const rid = p => p + Math.random().toString(36).slice(2, 10);
const intIn = (v, lo, hi, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };

/* A new lobby from the settings a player picked. Every field is checked; anything odd falls back to the default. */
// The lobby's daily turn time ("8:00 PM"): the phone's own wording if it's only a time, otherwise built here,
// so nobody can put other words in it.
function timeLabel(lab, min) {
  lab = String(lab || '');
  if (/^[0-9:.\s\u00a0\u202fapmAPM]{1,12}$/.test(lab) && /[0-9]/.test(lab)) return lab;
  const m = intIn(min, 0, 1439, 1200), h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
function newLobby(args, actor, now) {
  const a = args || {}, mode = a.mode === 'campaign' ? 'campaign' : 'game', gm = mode === 'game', lcs = gm && !!a.lcs;
  const lenSet = gm && !lcs && Object.prototype.hasOwnProperty.call(eng.LEN_BACKSTOP, a.lenSet) ? a.lenSet : (gm && !lcs ? 'std' : null);
  const char = okChar(a.char) ? a.char : eng.CHARS[0].id;
  const maxDays = lcs ? 0 : lenSet ? eng.LEN_BACKSTOP[lenSet] : intIn(a.maxDays, eng.LEN_MIN, eng.CAMP_MAX, 20);
  return {
    gameId: rid(''), status: 'lobby', hostId: actor, mode, lcs, basic: !!a.basic,
    sudden: lcs && eng.SUDDEN_OPTS.includes(a.sudden) ? a.sudden : 0, lenSet, news: a.news !== false,
    turnMs: gm ? intIn(a.turnMs / 60000, 1, lcs ? 1440 : 720, 5) * 60000 : 0,
    resolveMin: intIn(a.resolveMin, 0, 1439, 1200), resolveLabel: timeLabel(a.resolveLabel, a.resolveMin),
    maxDays, seats: intIn(a.seats, 2, 6, 4), pub: a.pub !== false, createdAt: now,
    players: { [actor]: { name: crewName(char), seat: now, char } },
  };
}

/* A lobby request from player `actor`; returns the new state, or null if not allowed. */
function applyLobby(state, actor, kind, args, now) {
  const st = clone(state), P = st.players || {}, a = args || {}, host = st.hostId === actor, lobby = st.status === 'lobby';
  switch (kind) {
    case 'join': {
      if (!lobby || P[actor] || Object.keys(P).length >= (st.seats || 6) || !okChar(a.char)) return null;
      P[actor] = { name: crewName(a.char), seat: now, char: a.char }; break;
    }
    case 'set-char': {
      if (st.status === 'over' || !P[actor] || P[actor].bot || !okChar(a.char)) return null;
      Object.assign(P[actor], { char: a.char, name: crewName(a.char) }); break;
    }
    case 'add-bot': case 'fill-bots': {
      if (!host || !lobby) return null;
      const ids = Object.keys(P), room = Math.max(ids.length, st.seats || 6) - ids.length, n = kind === 'fill-bots' ? room : Math.min(1, room);
      if (n < 1) return null;
      const used = Object.values(P).map(p => p.name), styles = Object.keys(eng.BOT_STYLES), taken = new Set(Object.values(P).map(p => p.char).filter(Boolean));
      let nb = Object.values(P).filter(p => p.bot).length;
      for (let k = 0; k < n; k++) {
        const name = eng.BOT_NAMES.find(x => !used.includes(x)) || 'Computer crew', fc = (eng.CHARS.find(c => !taken.has(c.id)) || {}).id || null;
        used.push(name); if (fc) taken.add(fc);
        P[rid('b')] = { name, seat: now + k, bot: true, level: st.botLevel || 'normal', style: styles[nb++ % styles.length], char: fc };
      }
      break;
    }
    case 'add-test': {
      if (!host || !lobby || Object.keys(P).length >= (st.seats || 6)) return null;
      const n = Object.values(P).filter(p => p.ctrl).length + 1, taken = new Set(Object.values(P).map(p => p.char).filter(Boolean));
      P[rid('t')] = { name: 'Test crew ' + n, seat: now, ctrl: actor, char: (eng.CHARS.find(c => !taken.has(c.id)) || {}).id || null }; break;
    }
    case 'bot-skill': if (!host || !P[a.u] || !P[a.u].bot || !LEVELS.includes(a.l)) return null; P[a.u].level = a.l; break;
    case 'rm-bot': if (!host || !lobby || !P[a.u] || !P[a.u].bot) return null; delete P[a.u]; break;
    case 'bot-lvl': if (!host || !LEVELS.includes(a.l)) return null; st.botLevel = a.l; break;
    default: return null;
  }
  st.players = P;
  return st;
}
const LOBBY_KINDS = ['create', 'reset', 'join', 'set-char', 'add-bot', 'fill-bots', 'add-test', 'bot-skill', 'rm-bot', 'bot-lvl'];

/* Who has sent orders for today, for everyone's "orders in" marks (players can only read their own orders). */
function readyFor(state, orderDocs) {
  if (!state || (state.status !== 'setup' && state.status !== 'active')) return null;
  const u = orderDocs.filter(({ id, obj }) => obj && obj.uid === id && obj.gameId === state.gameId && obj.day === state.day).map(o => o.id).sort();
  return { gameId: state.gameId, day: state.day, u };
}
module.exports.newLobby = newLobby;
module.exports.applyLobby = applyLobby;
module.exports.LOBBY_KINDS = LOBBY_KINDS;
module.exports.readyFor = readyFor;
