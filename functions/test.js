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
