/* Offline check: play a short game through night.js with no database. node test.js */
const eng = require('./engine'), { nextState, dueAt } = require('./night');
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
const lob = { gameId: 'T1', status: 'lobby', hostId: 'h', mode: 'game', basic: false, lenSet: 'std', turnMs: 3600e3, createdAt: 1,
  players: { h: { name: "Zuri's Crew", seat: 1, char: 'zuri' }, a: { name: 'Bot A', seat: 2, bot: true, style: 'turtle' }, b: { name: 'Bot B', seat: 3, bot: true, style: 'shark' } } };
let st = JSON.parse(JSON.stringify(eng.startFrom(lob)));
assert(st.status === 'setup', 'starts in setup');
assert(nextState(st, [], Date.now(), false) === null, 'waits for orders before the timer');
assert(dueAt(st) === st.nextResolveAt, 'due field matches the timer');
// human sends placement -> everyone in -> night runs
let r = nextState(st, [{ id: 'h', obj: { uid: 'h', gameId: 'T1', day: 0, place: {} } }], Date.now(), false);
assert(r && r.next.status === 'active' && r.next.day === 1, 'setup night runs when the human is in');
st = r.next;
let nights = 0;
while (st.status === 'active' && nights < 80) {
  // half the turns the human sends nothing and the timer runs out instead
  const ords = nights % 2 ? [] : [{ id: 'h', obj: { uid: 'h', gameId: 'T1', day: st.day, attacks: [], buy: {} } }];
  r = nextState(st, ords, nights % 2 ? st.nextResolveAt + 1 : Date.now(), false);
  assert(r, 'night runs on day ' + st.day);
  assert(r.next.day === st.day + 1 || r.next.status !== 'active', 'day advances');
  st = r.next; nights++;
}
console.log('ok:', nights, 'nights, status', st.status, 'winner', st.winner || '-');
// stale orders from an earlier day are ignored
const s2 = JSON.parse(JSON.stringify(eng.startFrom(lob)));
assert(nextState(s2, [{ id: 'h', obj: { uid: 'h', gameId: 'T1', day: 5 } }], Date.now(), false) === null, 'stale orders ignored');
assert(nextState(Object.assign({}, s2, { paused: true }), [], s2.nextResolveAt + 1, false) === null, 'paused games wait');
console.log('all checks passed');
// in-game requests
{
  const { applyAct } = require('./night');
  const lob4 = { gameId: 'T2', status: 'lobby', hostId: 'h', mode: 'game', basic: false, lenSet: 'std', turnMs: 3600e3, createdAt: 1,
    players: { h: { name: 'H', seat: 1 }, a: { name: 'A', seat: 2, bot: true }, b: { name: 'B', seat: 3, bot: true }, c: { name: 'C', seat: 4 } } };
  assert(applyAct(lob4, 'c', 'start', {}, false) === null, 'only the host starts');
  let s = applyAct(lob4, 'h', 'start', {}, false);
  assert(s && s.status === 'setup', 'host starts the game');
  const both = d => ['h', 'c'].map(id => ({ id, obj: { uid: id, gameId: 'T2', day: d, place: {}, attacks: [], buy: {} } }));
  for (let i = 0; i < 3; i++) s = nextState(s, both(s.day), Date.now(), false).next;
  assert(s.status === 'active' && s.day >= 3, 'game running');
  const p1 = applyAct(s, 'h', 'ally-propose', { u: 'c' }, false);
  assert(p1 && p1.players.c.offers.h === s.day, 'offer recorded');
  const p2 = applyAct(p1, 'c', 'ally-accept', { u: 'h' }, false);
  assert(p2 && p2.players.c.ally === 'h' && p2.players.h.ally === 'c', 'alliance formed');
  assert(applyAct(s, 'c', 'ally-accept', { u: 'h' }, false) === null, 'no accepting an offer that was never made');
  assert(applyAct(s, 'h', 'pause', {}, false) === null, 'non-testers cannot pause');
  assert(applyAct(s, 'h', 'pause', {}, true).paused === true, 'tester host can pause');
  assert(applyAct(s, 'zz', 'concede', {}, false) === null, 'strangers refused');
  assert(applyAct(s, 'c', 'concede', {}, false).players.c.cpu === 'conceded', 'concede');
  console.log('requests ok');
}

// cleanup ages
{
  const { staleReason } = require('./night'), D = 864e5, now = Date.now();
  assert(staleReason('lobby', now - 8 * D, now), 'old lobby removed');
  assert(!staleReason('lobby', now - 6 * D, now), 'recent lobby kept');
  assert(!staleReason('over', now - 20 * D, now), 'recent finished game kept');
  assert(staleReason('over', now - 31 * D, now), 'old finished game removed');
  assert(!staleReason('active', now - 10 * D, now), 'running game kept');
  assert(staleReason(undefined, now - 40 * D, now), 'very old unlabelled game removed');
  console.log('cleanup ok');
}

// account deletion
{
  const { forgetPlayer } = require('./night');
  const base = { gameId: 'D', hostId: 'h', players: { h: { name: 'H' }, x: { name: 'X' }, b1: { name: 'B', bot: true, ctrl: 'x' } } };
  const lob = forgetPlayer(Object.assign({}, base, { status: 'lobby' }), 'x');
  assert(lob && !lob.players.x && !lob.players.b1 && lob.players.h, 'lobby: player and their test crew removed');
  assert(forgetPlayer(Object.assign({}, base, { status: 'lobby' }), 'h') === 'delete', 'lobby: host deleting removes the lobby');
  const act = forgetPlayer(Object.assign({}, base, { status: 'active' }), 'x');
  assert(act.players.x.cpu === 'conceded' && act.players.x.name === 'Former player' && !act.players.b1.ctrl, 'active: crew handed to the computer and renamed');
  assert(forgetPlayer(Object.assign({}, base, { status: 'over' }), 'x').players.x.name === 'Former player', 'over: renamed');
  assert(forgetPlayer(Object.assign({}, base, { status: 'active' }), 'zz') === null, 'not in game');
  console.log('deletion ok');
}
// game list, stats, nicknames
{
  const { listable, gameRecords, addToTotals, applyNicks, applyAct } = require('./night');
  const { checkNick } = require('./names');
  const lob = { gameId: 'L', status: 'lobby', seats: 4, players: { h: {}, b: { bot: true } } };
  assert(listable(lob), 'open lobby listed');
  assert(!listable(Object.assign({}, lob, { pub: false })), 'invite-only not listed');
  assert(!listable(Object.assign({}, lob, { seats: 2 })), 'full lobby not listed');
  assert(!listable(Object.assign({}, lob, { status: 'active' })), 'started game not listed');
  // play a game to the end and record it
  const g = { gameId: 'S1', status: 'lobby', hostId: 'h', mode: 'game', basic: false, lenSet: 'std', turnMs: 3600e3, createdAt: 1, seats: 4,
    players: { h: { name: 'H', seat: 1, char: 'zuri' }, a: { name: 'A', seat: 2, bot: true }, b: { name: 'B', seat: 3, bot: true }, c: { name: 'C', seat: 4, char: 'liam' } } };
  let s = applyAct(g, 'h', 'start', {}, false);
  for (let i = 0; i < 200 && s.status !== 'over'; i++) s = nextState(s, [], s.nextResolveAt + 1, true).next;
  assert(s.status === 'over', 'game ended');
  const recs = gameRecords(s, 5);
  assert(recs.h && recs.c && !recs.a, 'records for humans only');
  assert(recs.h.rank >= 1 && recs.h.of === 4, 'rank recorded');
  assert(Object.values(recs).filter(r => r.rank === 1).length <= 1, 'one first place');
  let t = addToTotals(null, Object.assign({}, recs.h, { won: true, rank: 1 }));
  t = addToTotals(t, Object.assign({}, recs.h, { won: false, rank: 3 }));
  assert(t.played === 2 && t.wins === 1 && t.bestStreak === 1 && t.streak === 0 && t.chars.zuri === 2, 'totals add up');
  const st2 = { players: { h: { nick: 'Typed' }, c: {}, b: { bot: true } } };
  assert(applyNicks(st2, { c: 'Kenji Fan' }) && !st2.players.h.nick && st2.players.c.nick === 'Kenji Fan', 'only approved nicknames shown');
  assert(!applyNicks(st2, { c: 'Kenji Fan' }), 'no change when already right');
  assert(checkNick('Lemon_Lord') === '' && checkNick('ab') && checkNick('f4ck_you') && checkNick('Admin') && checkNick('12345') && checkNick('Lemon<b>'), 'nickname rules');
  console.log('list/stats/nicks ok');
}
// lobbies run on the server
{
  const { newLobby, applyLobby, readyFor } = require('./night');
  const L = newLobby({ mode: 'game', lenSet: 'long', seats: 3, char: 'liam', turnMs: 600000, pub: true, players: { evil: {} }, hostId: 'evil', status: 'active' }, 'h', 10);
  assert(L.status === 'lobby' && L.hostId === 'h' && Object.keys(L.players).join() === 'h' && L.players.h.char === 'liam', 'new lobby built by the server only');
  assert(L.seats === 3 && L.lenSet === 'long' && L.turnMs === 600000 && L.maxDays === eng.LEN_BACKSTOP.long, 'settings kept');
  const W = newLobby({ seats: 99, turnMs: -5, char: '<b>', resolveLabel: 'x'.repeat(50), mode: 'campaign', maxDays: 1e9 }, 'h', 10);
  assert(W.seats === 6 && W.turnMs === 0 && W.players.h.char === eng.CHARS[0].id && W.resolveLabel === '8:00 PM' && W.maxDays === eng.CAMP_MAX, 'odd settings clamped');
  let s = applyLobby(L, 'c', 'join', { char: 'zuri' }, 11);
  assert(s && s.players.c.name === "Zuri's Crew", 'join');
  assert(applyLobby(s, 'c', 'join', { char: 'zuri' }, 11) === null, 'no joining twice');
  assert(applyLobby(L, 'c', 'join', { char: 'nope' }, 11) === null, 'bad character refused');
  assert(applyLobby(s, 'c', 'add-bot', {}, 11) === null, 'only the host adds bots');
  assert(applyLobby(s, 'c', 'bot-lvl', { l: 'hard' }, 11) === null, 'only the host sets bot level');
  const f = applyLobby(s, 'h', 'fill-bots', {}, 11);
  assert(f && Object.keys(f.players).length === 3, 'fill to seats');
  assert(applyLobby(f, 'd', 'join', { char: 'kenji' }, 11) === null, 'full lobby refused');
  const bot = Object.keys(f.players).find(u => f.players[u].bot);
  assert(applyLobby(f, 'h', 'rm-bot', { u: 'c' }, 11) === null, 'host cannot kick a human with rm-bot');
  assert(!applyLobby(f, 'h', 'rm-bot', { u: bot }, 11).players[bot], 'host removes a bot');
  assert(applyLobby(f, 'c', 'set-char', { char: 'liam' }, 11).players.c.char === 'liam', 'change own character');
  assert(applyLobby(f, 'h', 'set-char', { char: 'liam', u: 'c' }, 11).players.c.char === 'zuri', 'cannot change someone else');
  assert(applyLobby(Object.assign({}, f, { status: 'active' }), 'x', 'join', { char: 'zuri' }, 11) === null, 'no joining a started game');
  const g = JSON.parse(JSON.stringify(eng.startFrom(f)));
  const rd = readyFor(g, [{ id: 'c', obj: { uid: 'c', gameId: g.gameId, day: g.day } }, { id: 'h', obj: { uid: 'x', gameId: g.gameId, day: g.day } }, { id: 'z', obj: { uid: 'z', gameId: 'old', day: g.day } }]);
  assert(rd.u.join() === 'c' && rd.day === g.day, 'ready list has only valid orders, no contents');
  console.log('lobby ok');
}
// nicknames: word list, allow list, and the lobby's time label
{
  const { checkNick } = require('./names'), { newLobby } = require('./night');
  for (const n of ['fuck', 'f.u.c.k', 'phuck', 'HeilHitler', 'n4zi', 'kkk', 'x1488x', 'k y s', 'kill_your_self', 'wetback', 'p3do', 'sh1t'])
    assert(checkNick(n), 'blocks ' + n);
  for (const n of ['Dickson', 'Analise', 'Scunthorpe', 'Spice', 'Raccoon', 'Torpedo', 'Jazz', 'Phoenix', 'Nazir', 'Pakistan', 'Hancock', 'Lemon_Queen'])
    assert(!checkNick(n), 'allows ' + n);
  assert(newLobby({ resolveLabel: 'kys loser', resolveMin: 75 }, 'h', 1).resolveLabel === '1:15 AM', 'time label rebuilt when it has words');
  assert(newLobby({ resolveLabel: '8:00 p.m.', resolveMin: 1200 }, 'h', 1).resolveLabel === '8:00 p.m.', 'phone time label kept');
  console.log('nickname checks ok');
}
