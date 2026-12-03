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
