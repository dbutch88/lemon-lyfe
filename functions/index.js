/* Lemon Lyfe server: runs each game's night on Firebase instead of on a player's phone.
   - When a player sends orders, check whether everyone is in; if so, run the night.
   - Every minute, run any game whose turn timer has run out.
   Game docs live at games/<CODE>/..., each storing its JSON in field "j" (see ll_backend.js). */
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions, logger } = require('firebase-functions/v2');
const admin = require('firebase-admin');
const { nextState, dueAt } = require('./night');

setGlobalOptions({ region: 'northamerica-northeast1', maxInstances: 10 }); // same region as the Firestore database (Montreal)
admin.initializeApp();
const db = admin.firestore();

const read = snap => (snap.exists ? JSON.parse(snap.data().j) : null);
const wrap = obj => {
  const d = { j: JSON.stringify(obj), t: Date.now() };
  const due = dueAt(obj);
  if (due != null) d.due = due;
  return d;
};

async function runNight(code, force = false) {
  const stateRef = db.doc(`games/${code}/game/state`);
  return db.runTransaction(async tx => {
    const snap = await tx.get(stateRef);
    const state = read(snap);
    if (!state) return false;
    const q = await tx.get(db.collection(`games/${code}/orders`));
    const orders = q.docs.map(d => ({ id: d.id, obj: JSON.parse(d.data().j) }));
    const r = nextState(state, orders, Date.now(), force);
    if (!r) {
      // Keep the scheduler's field in step with the state the players wrote.
      const due = dueAt(state);
      if ((snap.data().due ?? null) !== due) tx.update(stateRef, { due: due ?? admin.firestore.FieldValue.delete() });
      return false;
    }
    tx.set(db.doc(`games/${code}/game/prev`), wrap({ state: r.prev }));
    tx.set(stateRef, wrap(r.next));
    logger.info('night', { code, day: r.prev.day, status: r.next.status });
    return true;
  });
}

exports.onOrders = onDocumentWritten('games/{code}/orders/{uid}', async ev => {
  if (!ev.data || !ev.data.after.exists) return;
  await runNight(ev.params.code);
});

// A player's phone saw the turn timer hit zero: run the night now rather than at the next minute check.
// runNight checks the timer itself, so an early or repeated nudge does nothing.
exports.onPoke = onDocumentWritten('games/{code}/pokes/{uid}', async ev => {
  if (!ev.data || !ev.data.after.exists) return;
  await runNight(ev.params.code);
});

// Players' phones write the state when a game starts; tag it so the scheduler can find it.
exports.onState = onDocumentWritten('games/{code}/game/state', async ev => {
  const after = ev.data && ev.data.after;
  if (!after || !after.exists) return;
  const state = read(after), due = dueAt(state), have = after.data().due ?? null;
  if (due !== have) await after.ref.update({ due: due ?? admin.firestore.FieldValue.delete() });
});

exports.tick = onSchedule({ schedule: 'every 1 minutes', timeoutSeconds: 120 }, async () => {
  const now = Date.now();
  const q = await db.collectionGroup('game').where('due', '<=', now).limit(200).get();
  for (const d of q.docs) {
    if (d.id !== 'state') continue;
    const code = d.ref.parent.parent.id;
    try { await runNight(code); } catch (e) { logger.error('tick', { code, e: String(e) }); }
  }
});

module.exports.runNight = runNight;
