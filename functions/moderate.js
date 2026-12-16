/* Look after nicknames by hand. Run in Google Cloud Shell, in the functions folder (after npm install):
     node moderate.js reports            list reported names, most reported first
     node moderate.js reset "Name"       take the name off that player, and stop anyone using it again
     node moderate.js dismiss "Name"     the name is fine: clear its reports
     node moderate.js unblock "Name"     let a blocked name be picked again
   If it says it can't find credentials, run once: gcloud auth application-default login */
const admin = require('firebase-admin');
const { nickKey } = require('./names');
const { clearNick } = require('./moderation');
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'lemon-lyfe' });
const db = admin.firestore();

async function reportsFor(key) { return (await db.collection('reports').where('key', '==', key).get()).docs; }
async function main([cmd, name]) {
  if (cmd === 'reports') {
    const all = (await db.collection('reports').get()).docs.map(d => d.data()), by = {};
    for (const r of all) (by[r.key] = by[r.key] || { nick: r.nick, n: 0, last: 0 }), by[r.key].n++, by[r.key].last = Math.max(by[r.key].last, r.t);
    const rows = Object.values(by).sort((a, b) => b.n - a.n);
    if (!rows.length) return console.log('No reports.');
    for (const r of rows) console.log(`${String(r.n).padStart(3)} report(s)  ${r.nick.padEnd(18)} last ${new Date(r.last).toLocaleString()}`);
    return;
  }
  if (!name) return console.log('Give the name in quotes, for example: node moderate.js reset "Bad Name"');
  const key = nickKey(name);
  if (cmd === 'reset') {
    const k = await db.doc(`nicknames/${key}`).get();
    if (k.exists) console.log(`Took "${await clearNick(db, k.data().uid, { block: true, why: 'reset by hand' })}" off its player.`);
    else { // already hidden by reports, or nobody has it right now: just block it
      const reps = await reportsFor(key);
      if (reps.length) await clearNick(db, reps[0].data().uid, { why: 'reset by hand' });
      await db.doc(`blockedNames/${key}`).set({ nick: name, t: Date.now(), why: 'reset by hand' });
      console.log(`Nobody holds "${name}" now; it's blocked from being picked again.`);
    }
    for (const d of await reportsFor(key)) await d.ref.delete();
    return;
  }
  if (cmd === 'dismiss') { const r = await reportsFor(key); for (const d of r) await d.ref.delete(); return console.log(`Cleared ${r.length} report(s) for "${name}".`); }
  if (cmd === 'unblock') { await db.doc(`blockedNames/${key}`).delete(); return console.log(`"${name}" can be picked again.`); }
  console.log('Commands: reports, reset "Name", dismiss "Name", unblock "Name"');
}
main(process.argv.slice(2)).then(() => process.exit(0), e => { console.error(e.message || e); process.exit(1); });
