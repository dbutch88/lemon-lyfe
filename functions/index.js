/* Lemon Lyfe server: runs each game's night on Firebase instead of on a player's phone.
   - When a player sends orders, check whether everyone is in; if so, run the night.
   - Every minute, run any game whose turn timer has run out.
   - Every night, delete abandoned lobbies and long-finished games.
   Game docs live at games/<CODE>/..., each storing its JSON in field "j" (see ll_backend.js). */
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions, logger } = require('firebase-functions/v2');
const admin = require('firebase-admin');
const { nextState, dueAt, applyAct, staleReason, KEEP_MIN, forgetPlayer } = require('./night');
const eng = require('./engine');
const crypto = require('crypto');

setGlobalOptions({ region: 'northamerica-northeast1', maxInstances: 10 }); // same region as the Firestore database (Montreal)
admin.initializeApp();
const db = admin.firestore();

const read = snap => (snap.exists ? JSON.parse(snap.data().j) : null);
const ids = o => { const s = new Set(); for (const k in o.players || {}) { s.add(k); if (o.players[k] && o.players[k].ctrl) s.add(o.players[k].ctrl); } return [...s]; };
const ctrlMap = o => { const c = {}; for (const k in o.players || {}) if (o.players[k] && o.players[k].ctrl) c[k] = o.players[k].ctrl; return c; };
const wrap = obj => {
  const d = { j: JSON.stringify(obj), t: Date.now() };
  const due = dueAt(obj);
  if (due != null) d.due = due;
  if (obj && obj.gameId && typeof obj.status === 'string') { d.s = obj.status; d.h = obj.hostId || ''; d.c = ctrlMap(obj); d.p = ids(obj); } // the database rules read s, h, c; account deletion finds games by p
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
  const state = read(after), due = dueAt(state), data = after.data(), fix = {};
  if (due !== (data.due ?? null)) fix.due = due ?? admin.firestore.FieldValue.delete();
  if (state && state.status && data.s !== state.status) fix.s = state.status;
  if (state && state.gameId && data.h !== (state.hostId || '')) fix.h = state.hostId || '';
  if (state && state.gameId && JSON.stringify(data.p || []) !== JSON.stringify(ids(state))) fix.p = ids(state);
  if (Object.keys(fix).length) await after.ref.update(fix);
});

// A player's in-game request: alliances, conceding, surrender, and the tester's tools.
async function isTester(uid) {
  const m = await db.doc(`members/${uid}`).get();
  const k = m.exists ? String(m.data().k || '') : '';
  return !!k && crypto.createHash('sha256').update(k).digest('hex') === eng.TESTER_HASH;
}

exports.onAct = onDocumentWritten('games/{code}/acts/{uid}', async ev => {
  const after = ev.data && ev.data.after;
  if (!after || !after.exists) return;
  const { code, uid } = ev.params, req = JSON.parse(after.data().j || 'null');
  if (!req || !req.kind) return;
  const tester = ['force', 'undo', 'pause', 'news'].includes(req.kind) ? await isTester(uid) : false;
  const stateRef = db.doc(`games/${code}/game/state`), prevRef = db.doc(`games/${code}/game/prev`);
  if (req.kind === 'force') {
    const s = read(await stateRef.get());
    if (tester && s && s.hostId === uid && s.gameId === req.gameId) await runNight(code, true);
    return;
  }
  await db.runTransaction(async tx => {
    const s = read(await tx.get(stateRef));
    if (!s || s.gameId !== req.gameId || s.day !== req.day) return;
    if (req.kind === 'undo') {
      if (!tester || s.hostId !== uid) return;
      const pv = read(await tx.get(prevRef));
      if (!pv || !pv.state) return;
      tx.set(stateRef, wrap(pv.state)); tx.delete(prevRef);
      return;
    }
    const ns = applyAct(s, uid, req.kind, req.args || {}, tester);
    if (ns) tx.set(stateRef, wrap(ns));
    else logger.warn('act refused', { code, uid, kind: req.kind });
  });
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

// Daily cleanup: lobbies nobody started (7 days), finished games (30 days),
// and games nobody has touched in 30 days (for example, left paused).
exports.cleanup = onSchedule({ schedule: '15 4 * * *', timeZone: 'America/Toronto', timeoutSeconds: 540 }, async () => {
  const now = Date.now();
  const q = await db.collectionGroup('game').where('t', '<', now - KEEP_MIN).limit(400).get();
  let n = 0;
  for (const d of q.docs) {
    if (d.id !== 'state' || n >= 150) continue;
    const why = staleReason(d.data().s, d.data().t, now);
    if (!why) continue;
    const gameRef = d.ref.parent.parent; // games/<CODE>
    await db.recursiveDelete(gameRef);
    logger.info('removed game', { code: gameRef.id, why });
    n++;
  }
  logger.info('cleanup done', { removed: n });
});

// "Delete my account": take the player out of every game, delete their own documents, then the account itself.
exports.deleteAccount = onCall(async req => {
  const uid = req.auth && req.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const q = await db.collectionGroup('game').where('p', 'array-contains', uid).get();
  let games = 0;
  for (const d of q.docs) {
    if (d.id !== 'state') continue;
    const gameRef = d.ref.parent.parent, code = gameRef.id;
    const gone = await db.runTransaction(async tx => {
      const s = read(await tx.get(d.ref));
      if (!s) return [];
      const r = forgetPlayer(s, uid);
      if (r === 'delete') return 'delete';
      if (r) tx.set(d.ref, wrap(r));
      return Object.keys(s.players || {}).filter(k => k === uid || (s.players[k] && s.players[k].ctrl === uid));
    });
    if (gone === 'delete') { await db.recursiveDelete(gameRef); games++; continue; }
    for (const k of gone) for (const sub of ['orders', 'acts', 'pokes', 'reacts']) await db.doc(`games/${code}/${sub}/${k}`).delete();
    games++;
  }
  await db.doc(`members/${uid}`).delete();
  await admin.auth().deleteUser(uid).catch(e => { if (e.code !== 'auth/user-not-found') throw e; });
  logger.info('account deleted', { games });
  return { ok: true, games };
});
