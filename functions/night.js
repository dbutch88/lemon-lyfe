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
