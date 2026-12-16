/* Nickname moderation: reports from players, and taking a bad name off a player.
   Used by the Cloud Functions (index.js) and by the moderate.js script you run by hand. */
const { cleanNick, nickKey } = require('./names');
const AUTO_HIDE = 3; // this many different players report a name -> it's taken off until you look at it

// Take a player's nickname off: their profile, the name list, and every game they're still in.
// block: true also stops anyone picking that name again.
async function clearNick(db, uid, { block = false, why = '' } = {}) {
  const pref = db.doc(`profiles/${uid}`);
  const old = await db.runTransaction(async tx => {
    const p = await tx.get(pref), nick = p.exists && p.data().nick;
    if (nick) tx.delete(db.doc(`nicknames/${nickKey(nick)}`));
    if (nick && block) tx.set(db.doc(`blockedNames/${nickKey(nick)}`), { nick, t: Date.now(), why });
    tx.set(pref, { nick: null, t: Date.now(), cleared: why || 'cleared' }, { merge: true });
    return nick || null;
  });
  const q = await db.collectionGroup('game').where('p', 'array-contains', uid).get();
  for (const d of q.docs) {
    if (d.id !== 'state') continue;
    await db.runTransaction(async tx => {
      const snap = await tx.get(d.ref), s = snap.exists ? JSON.parse(snap.data().j) : null;
      const pl = s && s.players && s.players[uid];
      if (!pl || !pl.nick) return;
      delete pl.nick;
      tx.update(d.ref, { j: JSON.stringify(s), t: Date.now() });
    });
  }
  return old;
}

// A player reports someone's nickname in a lobby or the Join Game list.
// One report per reporter per name; AUTO_HIDE different reporters hide the name until you decide.
async function reportNick(db, reporter, code, u) {
  if (typeof code !== 'string' || !/^[A-Z0-9]{4,8}$/.test(code) || typeof u !== 'string' || !u || u === reporter) return { ok: false };
  const snap = await db.doc(`games/${code}/game/state`).get();
  const s = snap.exists ? JSON.parse(snap.data().j) : null, nick = s && s.players && s.players[u] && s.players[u].nick;
  if (!nick) return { ok: false };
  const key = nickKey(cleanNick(nick)), rref = db.doc(`reports/${key}_${reporter}`);
  if ((await rref.get()).exists) return { ok: true };
  await rref.set({ nick, key, uid: u, by: reporter, code, t: Date.now() });
  const all = await db.collection('reports').where('uid', '==', u).get();
  const n = new Set(all.docs.filter(d => d.data().key === key).map(d => d.data().by)).size;
  if (n >= AUTO_HIDE) await clearNick(db, u, { why: `${n} reports` });
  return { ok: true };
}
module.exports = { clearNick, reportNick, AUTO_HIDE };
