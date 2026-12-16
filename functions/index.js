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
const { nextState, dueAt, applyAct, staleReason, KEEP_MIN, forgetPlayer, listable, gameRecords, addToTotals, applyNicks, newLobby, applyLobby, LOBBY_KINDS, readyFor } = require('./night');
const { checkNick, cleanNick, nickKey } = require('./names');
const { reportNick } = require('./moderation');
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
  if (obj && obj.gameId && typeof obj.status === 'string') { d.s = obj.status; d.h = obj.hostId || ''; d.c = ctrlMap(obj); d.p = ids(obj); d.lst = listable(obj) ? 1 : 0; } // rules read s, h, c, lst; account deletion finds games by p; the game list finds lobbies by lst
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
      // Players can only read their own orders, so the server lists who is in for everyone's "orders in" marks.
      const readyRef = db.doc(`games/${code}/game/ready`), ready = readyFor(state, orders);
      if (ready) { const cur = await tx.get(readyRef); if ((cur.exists ? cur.data().j : '') !== JSON.stringify(ready)) tx.set(readyRef, { j: JSON.stringify(ready) }); }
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
  if (state && state.gameId && (data.lst | 0) !== (listable(state) ? 1 : 0)) fix.lst = listable(state) ? 1 : 0;
  // nicknames: only the server-approved one may appear on a player's crew
  if (state && state.gameId && state.status !== 'over') {
    const humans = Object.keys(state.players || {}).filter(u => state.players[u] && !state.players[u].bot && !state.players[u].ctrl);
    const profs = await Promise.all(humans.map(u => db.doc(`profiles/${u}`).get()));
    const nicks = {}; humans.forEach((u, i) => { const n = profs[i].exists && profs[i].data().nick; if (n && !checkNick(n)) nicks[u] = n; });
    if (applyNicks(state, nicks)) {
      await db.runTransaction(async tx => {
        const cur = read(await tx.get(after.ref));
        if (cur && cur.gameId === state.gameId && applyNicks(cur, nicks)) tx.set(after.ref, wrap(cur));
      });
      return;
    }
  }
  if (Object.keys(fix).length) await after.ref.update(fix);
  // lifetime stats when a game ends (each player's record is written once)
  const before = ev.data.before && ev.data.before.exists ? read(ev.data.before) : null;
  if (state && state.status === 'over' && (!before || before.status !== 'over')) {
    const recs = gameRecords(state, Date.now());
    for (const u in recs) {
      await db.runTransaction(async tx => {
        const gref = db.doc(`stats/${u}/games/${state.gameId}`), tref = db.doc(`stats/${u}`);
        const [g, t] = await Promise.all([tx.get(gref), tx.get(tref)]);
        if (g.exists) return;
        tx.set(gref, recs[u]);
        tx.set(tref, addToTotals(t.exists ? t.data() : null, recs[u]));
      });
    }
  }
});

// Nicknames: checked for length, characters, bad words, and that nobody else has it.
exports.setNickname = onCall(async req => {
  const uid = req.auth && req.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const raw = req.data && req.data.nick;
  if (raw === null || raw === '') {
    await db.runTransaction(async tx => {
      const pref = db.doc(`profiles/${uid}`), p = await tx.get(pref);
      const old = p.exists && p.data().nick;
      if (old) tx.delete(db.doc(`nicknames/${nickKey(old)}`));
      tx.set(pref, { nick: null, t: Date.now() }, { merge: true });
    });
    return { ok: true, nick: null };
  }
  const err = checkNick(raw);
  if (err) return { ok: false, msg: err };
  const nick = cleanNick(raw), key = nickKey(nick);
  const res = await db.runTransaction(async tx => {
    const kref = db.doc(`nicknames/${key}`), pref = db.doc(`profiles/${uid}`), bref = db.doc(`blockedNames/${key}`);
    const [k, p, b] = await Promise.all([tx.get(kref), tx.get(pref), tx.get(bref)]);
    if (b.exists) return { ok: false, msg: "That name isn't allowed. Try another." };
    if (k.exists && k.data().uid !== uid) return { ok: false, msg: 'Someone already has that name. Try another.' };
    const old = p.exists && p.data().nick;
    if (old && nickKey(old) !== key) tx.delete(db.doc(`nicknames/${nickKey(old)}`));
    tx.set(kref, { uid, t: Date.now() });
    tx.set(pref, { nick, t: Date.now() }, { merge: true });
    return { ok: true, nick };
  });
  if (res.ok) logger.info('nickname set', { uid });
  return res;
});

// "Report name": a player flags someone's nickname. Reports wait in the reports collection
// for you (see moderate.js); 3 different reporters hide the name straight away.
exports.reportName = onCall(async req => {
  const uid = req.auth && req.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const res = await reportNick(db, uid, req.data && req.data.code, req.data && req.data.u);
  if (res.ok) logger.info('name reported', { code: req.data.code });
  return res;
});

// A player's request: lobby setup, alliances, conceding, surrender, and the tester's tools.
// Testers: a testers/<player id> document (added by hand in the Firebase console), or an old beta access-code record.
async function isTester(uid) {
  if ((await db.doc(`testers/${uid}`).get()).exists) return true;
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
  if (LOBBY_KINDS.includes(req.kind)) return lobbyAct(code, uid, req);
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

async function lobbyAct(code, uid, req) {
  const gameRef = db.doc(`games/${code}`), stateRef = db.doc(`games/${code}/game/state`);
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return;
  if (req.kind === 'reset') { // the host wipes the game (cancel a lobby, or clear a finished game for a new one)
    const s = read(await stateRef.get());
    if (s && s.hostId === uid && s.gameId === req.gameId) { await db.recursiveDelete(gameRef); logger.info('game reset', { code }); }
    return;
  }
  await db.runTransaction(async tx => {
    const snap = await tx.get(stateRef), s = read(snap);
    if (req.kind === 'create') {
      if (snap.exists) return; // codes are taken until the host wipes the game
      tx.set(stateRef, wrap(newLobby(req.args, uid, Date.now())));
      return;
    }
    if (!s || s.gameId !== req.gameId) return;
    const ns = applyLobby(s, uid, req.kind, req.args || {}, Date.now());
    if (ns) tx.set(stateRef, wrap(ns));
    else logger.warn('lobby request refused', { code, uid, kind: req.kind });
  });
}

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
  const prof = await db.doc(`profiles/${uid}`).get();
  if (prof.exists && prof.data().nick) await db.doc(`nicknames/${nickKey(prof.data().nick)}`).delete();
  await db.doc(`profiles/${uid}`).delete();
  await db.recursiveDelete(db.doc(`stats/${uid}`));
  await db.doc(`members/${uid}`).delete();
  await admin.auth().deleteUser(uid).catch(e => { if (e.code !== 'auth/user-not-found') throw e; });
  logger.info('account deleted', { games });
  return { ok: true, games };
});
