/* Lemon Lyfe standalone backend: game codes + Firebase (Firestore, anonymous sign-in).
   Exposes the same small storage API the game used inside Claude:
   db.doc(path) -> {get,set,update(deep merge),delete,onSnapshot,acquire}
   db.collection(path) -> {where(f,'==',v)...get(), onSnapshot}
   Everything for one game lives under games/<CODE>/... ; each doc stores its JSON in field "j"
   (Firestore can't hold nested arrays, which the game state uses).
   ?mock=1 swaps Firebase for a localStorage backend, for testing on one machine. */
window.LL=(()=>{
  const FB='https://www.gstatic.com/firebasejs/13.1.0/';
  const qs=new URLSearchParams(location.search),MOCK=qs.has('mock');
  const ALPH='ABCDEFGHJKMNPQRSTUVWXYZ23456789',clean=s=>(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,8);
  let code=clean(qs.get('g')),raw=null,uid=null,acct=null;
  const LAST='ll-last-game';
  const store={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
  const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
  const isObj=o=>o&&typeof o==='object'&&!Array.isArray(o);
  function merge(a,b){const r=isObj(a)?{...a}:{};for(const k of Object.keys(b)){r[k]=isObj(b[k])&&isObj(r[k])?merge(r[k],b[k]):clone(b[k])}return r}

  /* ---------- raw backends: path is relative to the game ---------- */
  async function firebaseRaw(){
    const cfg=window.LL_FIREBASE;if(!cfg)throw new Error('Firebase is not set up yet');
    const [A,Au,F]=await Promise.all([import(FB+'firebase-app.js'),import(FB+'firebase-auth.js'),import(FB+'firebase-firestore.js')]);
    const appRef={};
    const app=A.initializeApp(cfg),auth=Au.getAuth(app);appRef.app=app;
    await auth.authStateReady();
    if(!auth.currentUser)await Au.signInAnonymously(auth);
    uid=auth.currentUser.uid;
    /* Google sign-in: linking keeps the same player id, so every game this device has played carries over. */
    const who=()=>{const u=auth.currentUser,g=u&&u.providerData.find(x=>x.providerId==='google.com');return g?{signedIn:true,name:g.displayName||u.displayName||'',email:g.email||u.email||''}:{signedIn:false}};
    acct={
      info:who,
      async signIn(){const prov=new Au.GoogleAuthProvider();prov.setCustomParameters({prompt:'select_account'});
        try{await Au.linkWithPopup(auth.currentUser,prov);await auth.currentUser.reload();return{ok:true}}
        catch(e){const c=e&&e.code||'';
          if(c==='auth/credential-already-in-use'||c==='auth/email-already-in-use'){
            const cred=Au.GoogleAuthProvider.credentialFromError(e);if(!cred)return{ok:false,msg:'That Google account is already in use. Try again.'};
            if(!confirm("This Google account already has Lemon Lyfe games. Switch to it?\n\nGames you've played as a guest on this device won't come with you."))return{ok:false};
            await Au.signInWithCredential(auth,cred);try{localStorage.removeItem(LAST)}catch(x){}location.href=location.pathname;return{ok:true}}
          if(c==='auth/popup-closed-by-user'||c==='auth/cancelled-popup-request')return{ok:false};
          if(c==='auth/popup-blocked')return{ok:false,msg:'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.'};
          if(c==='auth/unauthorized-domain'||c==='auth/operation-not-allowed')return{ok:false,msg:'Google sign-in isn\'t switched on for this site yet.'};
          return{ok:false,msg:'Sign-in didn\'t work. Check your connection and try again.'}}},
      /* Delete my account: the server removes the player from every game, deletes their data and the account. */
      async deleteAccount(){const Fn=await import(FB+'firebase-functions.js');
        await Fn.httpsCallable(Fn.getFunctions(appRef.app,'northamerica-northeast1'),'deleteAccount')();
        try{await Au.signOut(auth)}catch(x){}
        try{Object.keys(localStorage).filter(k=>/^(ll-|sc-|llmock)/.test(k)).forEach(k=>localStorage.removeItem(k))}catch(x){}
        location.href=location.pathname+'?deleted=1'},
      async signOut(){if(!confirm('Sign out? Your games stay with your Google account. Sign in again to get them back.'))return;
        await Au.signOut(auth);try{localStorage.removeItem(LAST);localStorage.removeItem(ACC)}catch(x){}location.href=location.pathname}};
    const fs=F.getFirestore(app);
    const ref=p=>F.doc(fs,'games',code,...p.split('/')),col=p=>F.collection(fs,'games',code,...p.split('/'));
    const val=s=>s.exists()?JSON.parse(s.data().j):null,wrap=o=>{const d={j:JSON.stringify(o),t:Date.now()};if(o&&o.gameId&&typeof o.status==='string'){d.s=o.status;d.h=o.hostId||'';d.c={};const ps=new Set();for(const k in o.players||{}){ps.add(k);if(o.players[k]&&o.players[k].ctrl){d.c[k]=o.players[k].ctrl;ps.add(o.players[k].ctrl)}}d.p=[...ps]}return d};  /* s = game status, h = host, c = test crews and who runs them: the database rules check these */
    return{
      get:async p=>val(await F.getDoc(ref(p))),
      set:(p,o)=>F.setDoc(ref(p),wrap(o)),
      del:p=>F.deleteDoc(ref(p)),
      listen:(p,cb,err)=>F.onSnapshot(ref(p),s=>cb(val(s)),err),
      list:async p=>(await F.getDocs(col(p))).docs.map(d=>({id:d.id,obj:JSON.parse(d.data().j)})),
      listenCol:(p,cb,err)=>F.onSnapshot(col(p),q=>cb(q.docs.map(d=>({id:d.id,obj:JSON.parse(d.data().j)}))),err),
      txn:(p,fn)=>F.runTransaction(fs,async t=>{const s=await t.get(ref(p));const r=fn(val(s));if(r.write!==undefined)t.set(ref(p),wrap(r.write));return r.ret}),
      /* access code: Firestore rules only let this device in once members/<uid> holds the right code */
      member:k=>F.setDoc(F.doc(fs,'members',uid),{k,t:Date.now()})};
  }
  function mockRaw(){
    let id=store.get('llmock-uid');if(!id||qs.has('fresh')){id='m'+Math.random().toString(36).slice(2,9);if(!qs.has('fresh'))store.set('llmock-uid',id)}
    uid=qs.get('as')||id;
    if(qs.has('acct')){let on=false;acct={info:()=>on?{signedIn:true,name:'Test Player',email:'test@example.com'}:{signedIn:false},async signIn(){on=true;return{ok:true}},signOut(){on=false;location.reload()},async deleteAccount(){location.href=location.pathname+'?mock=1&deleted=1'}}}  /* preview the account box in mock mode */
    const K=p=>'llmock:'+code+':'+p,subs=[];
    const read=p=>{const v=store.get(K(p));return v?JSON.parse(v):null};
    const keysUnder=p=>{const pre=K(p)+'/',r=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k.startsWith(pre)&&!k.slice(pre.length).includes('/'))r.push(k)}return r};
    const listOf=p=>keysUnder(p).map(k=>({id:k.slice(K(p).length+1),obj:JSON.parse(localStorage.getItem(k))}));
    const fire=()=>subs.forEach(s=>s());
    addEventListener('storage',e=>{if(e.key&&e.key.startsWith('llmock:'))fire()});
    const later=f=>setTimeout(f,0);
    return{
      get:async p=>read(p),
      set:async(p,o)=>{store.set(K(p),JSON.stringify(o));later(fire)},
      del:async p=>{try{localStorage.removeItem(K(p))}catch(e){}later(fire)},
      listen:(p,cb)=>{let last;const f=()=>{const v=store.get(K(p));if(v!==last){last=v;cb(v?JSON.parse(v):null)}};subs.push(f);later(()=>{last=undefined;f()});return()=>{}},
      list:async p=>listOf(p),
      listenCol:(p,cb)=>{let last;const f=()=>{const l=listOf(p),s=JSON.stringify(l);if(s!==last){last=s;cb(l)}};subs.push(f);later(f);return()=>{}},
      txn:async(p,fn)=>{const r=fn(read(p));if(r.write!==undefined){store.set(K(p),JSON.stringify(r.write));later(fire)}return r.ret}};
  }

  /* ---------- the API the game expects ---------- */
  function makeDb(R){
    const snap=o=>({exists:o!=null,data:()=>clone(o)==null?undefined:clone(o)});
    const docs=l=>({docs:l.map(x=>({id:x.id,data:()=>clone(x.obj)}))});
    return{
      doc:p=>({
        get:async()=>snap(await R.get(p)),
        set:o=>R.set(p,clone(o)),
        update:o=>R.txn(p,cur=>({write:merge(cur||{},o)})),
        delete:()=>R.del(p),
        onSnapshot:(cb,err)=>R.listen(p,o=>cb(snap(o)),err),
        acquire:async({holder,ttlMs})=>({acquired:await R.txn(p,cur=>{const now=Date.now();if(cur&&cur.exp>now&&cur.holder!==holder)return{ret:false};return{write:{holder,exp:now+(ttlMs||20000)},ret:true}})})}),
      collection:p=>{const q=f=>({where:(k,op,v)=>q([...f,[k,v]]),
        get:async()=>docs((await R.list(p)).filter(x=>f.every(([k,v])=>x.obj&&x.obj[k]===v))),
        onSnapshot:(cb,err)=>R.listenCol(p,l=>cb(docs(l)),err)});return q([])}};
  }

  /* ---------- landing: start or join a game ---------- */
  const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const newCode=()=>Array.from({length:5},()=>ALPH[Math.floor(Math.random()*ALPH.length)]).join('');
  const linkFor=c=>location.origin+location.pathname+'?g='+c+(MOCK?'&mock=1':'');
  function go(c){code=c;store.set(LAST,c);const u=new URL(location.href);u.searchParams.set('g',c);history.replaceState(null,'',u)}
  const tutSeen=()=>store.get('sc-tut-done')==='1';
  function landing(){
    return new Promise(resolve=>{
      const app=document.getElementById('app'),last=clean(store.get(LAST));
      const draw=(msg='')=>{app.innerHTML=`<div class="panel llland">
        <h2>Lemon Lyfe</h2><p class="muted">Kid crews, lemonade stands and turf wars.</p>
        ${last?`<div class="row"><button class="btn primary" data-ll="cont">Continue game ${esc(last)}</button></div>`:''}
        <div class="row"><button class="btn ${last?'':'primary'}" data-ll="new">Start a new game</button></div>
        <div class="row"><button class="btn" data-ll="tut">${tutSeen()?'Replay the tutorial':'New here? Take the 5-minute tutorial'}</button></div>
        <div class="field"><label for="ll-code">Join with a game code</label><div class="row" style="flex-wrap:nowrap"><input id="ll-code" class="llcode" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="ABCDE"><button class="btn" data-ll="join">Join</button></div></div>
        ${msg?`<p class="llmsg" role="status">${esc(msg)}</p>`:''}${acctHTML()}</div>`};
      draw();
      const onClick=async e=>{const b=e.target.closest('[data-ll]');if(b&&/^acct-/.test(b.dataset.ll))return;if(!b||!app.contains(b))return;const a=b.dataset.ll;
        if(a==='tut'){try{Object.keys(localStorage).filter(k=>k.includes('tutorial-1')).forEach(k=>localStorage.removeItem(k));sessionStorage.setItem('ll-tut','1')}catch(x){}location.reload();return}
        if(a==='new'){app.removeEventListener('click',onClick);go(newCode());resolve()}
        else if(a==='cont'){app.removeEventListener('click',onClick);go(last);resolve()}
        else if(a==='join'){const c=clean(document.getElementById('ll-code').value);if(c.length<4)return draw('Type the code your friend sent you.');
          code=c;const R=raw;let ok=false;try{ok=!!(await R.get('game/state'))}catch(x){}
          if(!ok){code='';return draw(`No game found with the code ${c}. Check it and try again.`)}
          app.removeEventListener('click',onClick);go(c);resolve()}};
      app.addEventListener('click',onClick);
      app.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='ll-code'){const b=app.querySelector('[data-ll="join"]');if(b)b.click()}});
    });
  }


  /* ---------- account box (start screen and new-game screen) ---------- */
  let acctMsg='',acctDel=false,acctOpen=false;
  const G_SVG='<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M45 24.5c0-1.6-.1-2.8-.4-4H24v7.6h11.8c-.5 3-2.6 5.6-5.8 7.3l6.5 5C40.6 36.5 45 31.1 45 24.5z"/><path fill="#34A853" d="M24 46c5.9 0 10.9-2 14.5-5.4l-6.5-5c-1.8 1.2-4.3 2.1-8 2.1-6.1 0-11.2-4-13-9.6l-6.8 5.2C7.8 40.6 15.3 46 24 46z"/><path fill="#FBBC05" d="M11 28.1c-.5-1.3-.7-2.7-.7-4.1s.3-2.8.7-4.1l-6.8-5.2C2.8 17.6 2 20.7 2 24s.8 6.4 2.2 9.3z"/><path fill="#EA4335" d="M24 10.3c3.9 0 6.5 1.7 8 3.1l5.9-5.7C34.9 4.9 29.9 2 24 2 15.3 2 7.8 7.4 4.2 14.7l6.8 5.2c1.8-5.6 6.9-9.6 13-9.6z"/></svg>';
  function acctHTML(){if(!acct)return'';const i=acct.info();
    const head=i.signedIn?`👤 Signed in as ${esc(i.name||i.email)}`:'👤 Playing as a guest';
    const body=(i.signedIn?`<span class="small">${i.email?`<span class="muted">${esc(i.email)}</span>`:''}</span><button class="linkbtn small" data-ll="acct-out">Sign out</button>`
        :`<span class="small"><span class="muted">Sign in to keep your games on any phone.</span></span><button class="btn gbtn" data-ll="acct-in">${G_SVG}Sign in with Google</button>`)
      +(acctMsg?`<p class="small bad" role="status">${esc(acctMsg)}</p>`:'')
      +(acctDel?`<div class="concede-box acctdel"><p class="small"><strong>Delete your account?</strong> This removes you from all your games and deletes your data. Computer players take over your crews in games still running. This can't be undone.</p><div class="row"><button class="btn danger" data-ll="acct-del-yes" ${acctDel==='busy'?'disabled':''}>${acctDel==='busy'?'Deleting…':'Delete my account'}</button><button class="btn" data-ll="acct-del-no">Cancel</button></div></div>`
        :`<button class="linkbtn small acctdel-link" data-ll="acct-del">Delete my account…</button>`);
    return `<details class="llacct" ${acctOpen?'open':''}><summary>${head}</summary><div class="acctrow">${body}</div></details>`}
  const acctRedraw=()=>{acctOpen=true;document.querySelectorAll('.llacct').forEach(d=>{d.outerHTML=acctHTML()})};
  document.addEventListener('toggle',e=>{if(e.target&&e.target.classList&&e.target.classList.contains('llacct'))acctOpen=e.target.open},true);
  document.addEventListener('click',async e=>{const b=e.target.closest&&e.target.closest('[data-ll^="acct-"]');if(!b||!acct)return;e.preventDefault();e.stopPropagation();const a=b.dataset.ll;
    if(a==='acct-in'){acctMsg='';const r=await acct.signIn();if(r&&r.msg)acctMsg=r.msg;acctRedraw();if(window.render)try{render()}catch(x){}}
    else if(a==='acct-out')acct.signOut();
    else if(a==='acct-del'){acctDel=true;acctMsg='';acctRedraw()}
    else if(a==='acct-del-no'){acctDel=false;acctRedraw()}
    else if(a==='acct-del-yes'&&acctDel!=='busy'){acctDel='busy';acctRedraw();try{await acct.deleteAccount()}catch(x){acctDel=true;acctMsg="Couldn't delete your account. Check your connection and try again.";acctRedraw()}}},true);

  /* ---------- invite box shown in the lobby ---------- */
  let copied=0;
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-ll="share"],[data-ll="switch"]');if(!b)return;
    if(b.dataset.ll==='switch'){location.href=location.pathname+(MOCK?'?mock=1':'');return}
    const url=linkFor(code),text=`Join my Lemon Lyfe game! Code ${code}`;
    if(navigator.share){try{await navigator.share({title:'Lemon Lyfe',text,url});return}catch(x){if(x&&x.name==='AbortError')return}}
    try{await navigator.clipboard.writeText(url);copied=Date.now();b.textContent='Link copied!';setTimeout(()=>{b.textContent='Invite friends'},2200)}
    catch(x){prompt('Copy this link and send it to your friends:',url)}});
  const inviteHTML=()=>code?`<div class="llswitch"><button class="linkbtn small" data-ll="switch">Switch game</button></div>`:'';

  const css=document.createElement('style');
  css.textContent=`.llinvite{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .llbig{font-family:var(--mono,monospace);font-size:26px;font-weight:600;letter-spacing:.12em}
  .llswitch{display:flex;justify-content:flex-end;margin:-4px 0 6px}
  .llbtns{display:flex;flex-direction:column;align-items:flex-end;gap:6px}
  .llland h2{font-family:var(--display,inherit);font-size:30px;margin:4px 0 6px}
  .llland .row .btn{flex:1}
  .llcode{flex:1;min-width:0;font:inherit;font-family:var(--mono,monospace);font-size:20px;letter-spacing:.12em;text-transform:uppercase;padding:10px 12px;border:2px solid var(--line,#ccc);border-radius:12px;background:var(--surface,#fff);color:var(--ink,#111)}
  .llmsg{color:var(--bad,#c2372f);font-weight:700;margin:10px 0 0}
  #ll-acc{text-transform:none;letter-spacing:.02em}
  .llland .row .btn[data-ll="acc"]{flex:0 0 auto;padding-inline:22px}`;
  document.head.appendChild(css);

  /* ---------- access code (friends-only testing) ---------- */
  const ACC='ll-access';
  const denied=e=>/permission/i.test(String(e&&(e.code||e.message)||''));
  function gate(){
    return new Promise(resolve=>{
      const app=document.getElementById('app');
      const draw=(msg='')=>{app.innerHTML=`<div class="panel llland">
        <h2>Lemon Lyfe</h2>${qs.has('deleted')?'<p class="banner" role="status">Your account and data have been deleted.</p>':''}<p class="muted">This game is in testing. Enter the access code you were given.</p>
        <div class="field"><label for="ll-acc">Access code</label><div class="row" style="flex-wrap:nowrap"><input id="ll-acc" class="llcode" autocomplete="off" autocapitalize="none" spellcheck="false"><button class="btn primary" data-ll="acc">Enter</button></div></div>
        ${msg?`<p class="llmsg" role="status">${esc(msg)}</p>`:''}</div>`;const i=document.getElementById('ll-acc');if(i)i.focus()};
      draw();
      let busy=false;
      const tryKey=async()=>{if(busy)return;const k=(document.getElementById('ll-acc').value||'').trim();if(!k)return draw('Type the access code.');
        busy=true;try{await raw.member(k);store.set(ACC,k);off();resolve()}
        catch(e){busy=false;if(denied(e))draw("That code didn't work. Check it and try again.");else draw('Could not check the code. Check your connection and try again.')}};
      const onClick=e=>{if(e.target.closest('[data-ll="acc"]'))tryKey()};
      const onKey=e=>{if(e.key==='Enter'&&e.target.id==='ll-acc')tryKey()};
      const off=()=>{app.removeEventListener('click',onClick);app.removeEventListener('keydown',onKey)};
      app.addEventListener('click',onClick);app.addEventListener('keydown',onKey);
    });
  }
  async function admit(){
    const k=store.get(ACC);
    if(k){try{await raw.member(k);return}catch(e){if(!denied(e))throw e;try{localStorage.removeItem(ACC)}catch(x){}}}
    await gate();
  }

  async function connect(){
    raw=MOCK?mockRaw():await firebaseRaw();
    if(!MOCK)await admit();
    if(!code)await landing();else store.set(LAST,code);
    return{db:makeDb(raw),uid};
  }
  function fail(e){const app=document.getElementById('app'),c=String(e&&(e.code||e.message)||'');
    const msg=/network|offline|unavailable/i.test(c)?'Check your internet connection and reload the page.'
      :/admin-restricted|operation-not-allowed/i.test(c)?'Guest sign-in is switched off in Firebase (Authentication → Sign-in method → Anonymous).'
      :/permission/i.test(c)?(store.get(ACC)?'Your access code no longer works. Reload the page to enter the new one.':'The database rules are blocking the game. Check the Firestore rules were published.')
      :/not set up/i.test(c)?'This copy of the game is not connected to a database yet.':'Something went wrong. Reload the page to try again.';
    if(app)app.innerHTML=`<div class="panel"><h2>Can't reach the game</h2><p class="muted">${esc(msg)}</p><p class="small muted">${esc(c)}</p></div>`}
  // Leave this game: forget it as the last game and go back to the start screen.
  const leave=()=>{try{localStorage.removeItem(LAST)}catch(e){}location.href=location.pathname+(MOCK?'?mock=1':'')};
  return{connect,fail,inviteHTML,leave,code:()=>code,account:()=>acct,acctHTML};
})();
