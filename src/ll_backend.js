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
  /* ---------- title screen ---------- */
  const HERO=`<svg class="tt-hero" viewBox="0 0 360 250" role="img" aria-label="A lemonade stand with a pitcher of lemonade, cups, lemons and stacks of cash"><defs><pattern id="tt-stripe" width="36" height="10" patternUnits="userSpaceOnUse"><rect width="18" height="10" fill="#f7d538"/><rect x="18" width="18" height="10" fill="#fffaf0"/></pattern></defs><ellipse cx="180" cy="236" rx="160" ry="11" fill="#141414" opacity=".12"/><rect x="74" y="40" width="10" height="150" fill="#b9773e" stroke="#141414" stroke-width="3"/><rect x="276" y="40" width="10" height="150" fill="#b9773e" stroke="#141414" stroke-width="3"/><path d="M58 44h244l14 30H44z" fill="url(#tt-stripe)" stroke="#141414" stroke-width="3" stroke-linejoin="round"/><path d="M44 74q15 14 30 0q15 14 30 0q15 14 30 0q15 14 30 0q15 14 30 0q15 14 30 0q15 14 30 0q15 14 30 0q15 14 32 0" fill="#f7d538" stroke="#141414" stroke-width="3" stroke-linejoin="round"/><rect x="50" y="22" width="260" height="24" rx="5" fill="#2c8a4f" stroke="#141414" stroke-width="3"/><text x="180" y="40" text-anchor="middle" font-family="Bungee, 'Arial Black', sans-serif" font-size="17" fill="#fff" stroke="#141414" stroke-width="1" paint-order="stroke">FRESH LEMONADE</text><rect x="56" y="148" width="248" height="86" rx="4" fill="#d79a5a" stroke="#141414" stroke-width="3"/><g stroke="#141414" stroke-width="2" opacity=".35"><path d="M58 176h244M58 205h244"/></g><rect x="46" y="138" width="268" height="14" rx="4" fill="#b9773e" stroke="#141414" stroke-width="3"/><g transform="rotate(-3 180 190)"><rect x="118" y="164" width="124" height="44" rx="6" fill="#fff6c2" stroke="#141414" stroke-width="3"/><text x="180" y="185" text-anchor="middle" font-family="Bungee, 'Arial Black', sans-serif" font-size="15" fill="#141414">LEMONADE</text><text x="180" y="202" text-anchor="middle" font-family="Bungee, 'Arial Black', sans-serif" font-size="12" fill="#c2372f">25¢</text></g><g class="tt-pitcher"><path d="M96 84h46l-4 54H100z" fill="#e8f6ff" fill-opacity=".85" stroke="#141414" stroke-width="3" stroke-linejoin="round"/><path d="M98 100h42l-3 37h-36z" fill="#f7d538"/><path d="M142 92q16 2 14 18t-16 16" fill="none" stroke="#141414" stroke-width="3"/><circle cx="111" cy="112" r="4" fill="#fffbe0" opacity=".9"/><circle cx="124" cy="124" r="3" fill="#fffbe0" opacity=".9"/><circle cx="132" cy="92" r="9" fill="#fff6c2" stroke="#141414" stroke-width="2.5"/><path d="M132 83v18M123 92h18M126 86l12 12M138 86l-12 12" stroke="#e0b417" stroke-width="1.5"/></g><g><path d="M166 112h20l-3 26h-14z" fill="#fff" stroke="#141414" stroke-width="3" stroke-linejoin="round"/><path d="M168 120h16l-2 17h-12z" fill="#f7d538"/><path d="M194 116h20l-3 22h-14z" fill="#fff" stroke="#141414" stroke-width="3" stroke-linejoin="round"/><path d="M196 123h16l-2 14h-12z" fill="#f7d538"/><path d="M206 116l6-14" stroke="#c2372f" stroke-width="3" stroke-linecap="round"/></g><g class="tt-cash"><g transform="translate(226 118)"><rect x="0" y="12" width="52" height="10" rx="2" fill="#7cc576" stroke="#141414" stroke-width="2.5"/><rect x="2" y="4" width="52" height="10" rx="2" fill="#8fd488" stroke="#141414" stroke-width="2.5"/><rect x="-2" y="-4" width="52" height="10" rx="2" fill="#7cc576" stroke="#141414" stroke-width="2.5"/><rect x="18" y="-5" width="10" height="28" fill="#f7d538" stroke="#141414" stroke-width="2"/><text x="40" y="5" font-family="Bungee, 'Arial Black', sans-serif" font-size="8" fill="#1f5c2e">$</text></g><g transform="translate(240 92) rotate(-8)"><rect x="0" y="8" width="44" height="9" rx="2" fill="#8fd488" stroke="#141414" stroke-width="2.5"/><rect x="2" y="0" width="44" height="9" rx="2" fill="#7cc576" stroke="#141414" stroke-width="2.5"/><rect x="16" y="-1" width="9" height="19" fill="#f7d538" stroke="#141414" stroke-width="2"/></g></g><g class="tt-coins"><ellipse cx="292" cy="136" rx="9" ry="4" fill="#f2c230" stroke="#141414" stroke-width="2"/><ellipse cx="292" cy="131" rx="9" ry="4" fill="#ffd84d" stroke="#141414" stroke-width="2"/><ellipse cx="292" cy="126" rx="9" ry="4" fill="#f2c230" stroke="#141414" stroke-width="2"/></g><g><rect x="300" y="196" width="50" height="36" rx="3" fill="#c98a4b" stroke="#141414" stroke-width="3"/><path d="M302 210h46" stroke="#141414" stroke-width="2" opacity=".4"/><ellipse cx="312" cy="194" rx="10" ry="8" fill="#f7d538" stroke="#141414" stroke-width="2.5"/><ellipse cx="330" cy="192" rx="10" ry="8" fill="#f7d538" stroke="#141414" stroke-width="2.5"/><ellipse cx="321" cy="184" rx="10" ry="8" fill="#f7d538" stroke="#141414" stroke-width="2.5"/><ellipse cx="340" cy="196" rx="8" ry="7" fill="#f7d538" stroke="#141414" stroke-width="2.5"/></g><g><ellipse cx="28" cy="224" rx="12" ry="9" fill="#f7d538" stroke="#141414" stroke-width="2.5" transform="rotate(-20 28 224)"/><path d="M30 214q4-8 12-8q-2 8-12 8z" fill="#5aa13a" stroke="#141414" stroke-width="2"/></g></svg>`;
  function landing(){
    return new Promise(resolve=>{
      const app=document.getElementById('app'),last=clean(store.get(LAST));let page='menu',msg='',joinVal='';
      const done=()=>{window.LL_TITLE=null;app.removeEventListener('click',onClick);app.classList.remove('ttapp');resolve()};
      const back=`<button class="btn ttback" data-ll="tt-menu">‹ Main menu</button>`;
      const draw=()=>{window.LL_TITLE=page;app.classList.add('ttapp');
        if(page==='rules'){app.innerHTML=back+(window.rulesView?window.rulesView():'');return}
        app.innerHTML=page==='join'?`${back}<div class="panel llland"><h2>Join a game</h2><p class="muted">Type the code your friend sent you.</p>
            <div class="row" style="flex-wrap:nowrap"><input id="ll-code" class="llcode" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="ABCDE" value="${esc(joinVal)}"><button class="btn primary" data-ll="join">Join</button></div>${msg?`<p class="llmsg" role="status">${esc(msg)}</p>`:''}</div>`
          :page==='account'?`${back}<div class="panel llland"><h2>My account</h2>${acctHTML(true)}</div>`
          :`<div class="ttwrap"><div class="tthero">${window.titleHero?window.titleHero():HERO}</div><h1 class="tttitle">Lemon Lyfe</h1><p class="ttsub">Life gives you lemons. You get the juice.</p>
            <nav class="ttmenu" aria-label="Main menu">
              ${last?`<button class="ttbtn go" data-ll="cont">▶ Continue</button>`:''}
              <button class="ttbtn ${last?'':'go'}" data-ll="new">New Game</button>
              <button class="ttbtn" data-ll="tt-join">Join Game</button>
              <button class="ttbtn" data-ll="tut">Tutorial</button>
              <button class="ttbtn" data-ll="tt-rules">How to Play</button>
              <button class="ttbtn" data-ll="tt-account">My Account</button>
            </nav></div>`;
        if(page==='join'){const i=document.getElementById('ll-code');if(i)i.focus()}};
      window.LL_TITLE_DRAW=draw;
      draw();
      const onClick=async e=>{const b=e.target.closest('[data-ll]');if(!b||!app.contains(b))return;const a=b.dataset.ll;if(/^acct-/.test(a))return;
        if(a==='tt-menu'){page='menu';msg='';return draw()}
        if(a==='tt-join'){page='join';msg='';return draw()}
        if(a==='tt-account'){page='account';return draw()}
        if(a==='tt-rules'){if(window.rulesReset)window.rulesReset();page='rules';return draw()}
        if(a==='tut'){try{Object.keys(localStorage).filter(k=>k.includes('tutorial-1')).forEach(k=>localStorage.removeItem(k));sessionStorage.setItem('ll-tut','1')}catch(x){}location.reload();return}
        if(a==='new'){go(newCode());done()}
        else if(a==='cont'){go(last);done()}
        else if(a==='join'){joinVal=document.getElementById('ll-code').value;const c=clean(joinVal);if(c.length<4){msg='Type the code your friend sent you.';return draw()}
          code=c;const R=raw;let ok=false;try{ok=!!(await R.get('game/state'))}catch(x){}
          if(!ok){code='';msg='No game with that code. Check it and try again.';return draw()}
          go(c);done()}};
      app.addEventListener('click',onClick);
      app.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='ll-code'){const b=app.querySelector('[data-ll="join"]');if(b)b.click()}});
    });
  }



  /* ---------- account box (start screen and new-game screen) ---------- */
  let acctMsg='',acctDel=false,acctOpen=false;
  const G_SVG='<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M45 24.5c0-1.6-.1-2.8-.4-4H24v7.6h11.8c-.5 3-2.6 5.6-5.8 7.3l6.5 5C40.6 36.5 45 31.1 45 24.5z"/><path fill="#34A853" d="M24 46c5.9 0 10.9-2 14.5-5.4l-6.5-5c-1.8 1.2-4.3 2.1-8 2.1-6.1 0-11.2-4-13-9.6l-6.8 5.2C7.8 40.6 15.3 46 24 46z"/><path fill="#FBBC05" d="M11 28.1c-.5-1.3-.7-2.7-.7-4.1s.3-2.8.7-4.1l-6.8-5.2C2.8 17.6 2 20.7 2 24s.8 6.4 2.2 9.3z"/><path fill="#EA4335" d="M24 10.3c3.9 0 6.5 1.7 8 3.1l5.9-5.7C34.9 4.9 29.9 2 24 2 15.3 2 7.8 7.4 4.2 14.7l6.8 5.2c1.8-5.6 6.9-9.6 13-9.6z"/></svg>';
  function acctHTML(open){if(!acct)return'';const i=acct.info();
    const head=i.signedIn?`👤 Signed in as ${esc(i.name||i.email)}`:'👤 Playing as a guest';
    const body=(i.signedIn?`<span class="small">${i.email?`<span class="muted">${esc(i.email)}</span>`:''}</span><button class="linkbtn small" data-ll="acct-out">Sign out</button>`
        :`<span class="small"><span class="muted">Sign in to keep your games on any phone.</span></span><button class="btn gbtn" data-ll="acct-in">${G_SVG}Sign in with Google</button>`)
      +(acctMsg?`<p class="small bad" role="status">${esc(acctMsg)}</p>`:'')
      +(acctDel?`<div class="concede-box acctdel"><p class="small"><strong>Delete your account?</strong> This removes you from all your games and deletes your data. Computer players take over your crews in games still running. This can't be undone.</p><div class="row"><button class="btn danger" data-ll="acct-del-yes" ${acctDel==='busy'?'disabled':''}>${acctDel==='busy'?'Deleting…':'Delete my account'}</button><button class="btn" data-ll="acct-del-no">Cancel</button></div></div>`
        :`<button class="linkbtn small acctdel-link" data-ll="acct-del">Delete my account…</button>`);
    return `<details class="llacct" ${acctOpen||open?'open':''}><summary>${head}</summary><div class="acctrow">${body}</div></details>`}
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
  .llland .row .btn[data-ll="acc"]{flex:0 0 auto;padding-inline:22px}
  .ttwrap{display:flex;flex-direction:column;align-items:center;gap:4px;padding:0 0 8px}
  .tthero{position:relative;width:100%;max-width:max(220px,min(360px,calc((100dvh - 446px) * 1.3)))}.ttcrew{position:absolute;left:0;right:0;bottom:3%;display:flex;justify-content:center;z-index:1}.ttcrew::after{content:'';position:absolute;left:2%;right:2%;bottom:-3%;height:9%;background:#d9d5cc;border:3px solid #141414;border-radius:8px;z-index:2}.ttboss{position:relative;z-index:1;width:19%;height:auto;margin:0 -1.6%;filter:drop-shadow(0 2px 0 rgba(0,0,0,.15))}.ttboss:nth-child(odd){transform:translateY(6%)}@media (prefers-reduced-motion:no-preference){.ttboss{animation:ttbob 2.6s calc(var(--k)*-.45s) ease-in-out infinite}}.tt-hero{display:block;width:100%;height:auto}
  .tttitle{font-family:var(--display,inherit);font-weight:900;font-synthesis:none;font-size:clamp(30px,9.5vw,42px);line-height:1;margin:0;color:var(--lemon,#f7d538);-webkit-text-stroke:2px #141414;paint-order:stroke fill;text-shadow:3px 3px 0 #141414;letter-spacing:.02em;text-align:center}
  .ttsub{margin:0 0 4px;color:var(--ink);opacity:.75;font-weight:700;font-size:15px;text-align:center}
  .ttmenu{display:flex;flex-direction:column;gap:7px;width:100%;max-width:340px}
  .ttbtn{font:inherit;font-family:var(--display,inherit);font-weight:900;font-synthesis:none;font-size:16px;letter-spacing:.02em;min-height:44px;border:3px solid #141414;border-radius:14px;background:var(--surface,#fff);color:#141414;box-shadow:3px 3px 0 #141414;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;transition:transform .08s}
  .ttbtn span{font-family:var(--body,inherit);font-size:12px;font-weight:700;opacity:.7;letter-spacing:0}
  .ttbtn.go{background:var(--lemon,#f7d538)}.ttbtn:active{transform:translate(2px,2px);box-shadow:1px 1px 0 #141414}
  .ttbtn:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
  @media (prefers-color-scheme:dark){:root:not([data-theme=light]) .ttbtn:not(.go){background:#2a312c;color:var(--ink)}}
  .ttback{align-self:flex-start}
  @media (prefers-reduced-motion:no-preference){.tt-pitcher{animation:ttbob 3s ease-in-out infinite}.tt-cash{animation:ttbob 3s .4s ease-in-out infinite}}
  .tt-sign{transform-origin:170px 190px}
  @media (prefers-reduced-motion:no-preference){.tt-sign{animation:ttsign 11s ease-in-out infinite}}
  @keyframes ttsign{0%,34%{transform:none;opacity:1}
    38%{transform:rotate(32deg);animation-timing-function:ease-out}41%{transform:rotate(18deg)}44%{transform:rotate(28deg)}47%{transform:rotate(22deg)}50%,64%{transform:rotate(25deg)}
    66%{transform:rotate(29deg)}68%{transform:rotate(25deg)}
    70%{transform:rotate(27deg);animation-timing-function:cubic-bezier(.5,0,1,1)}
    80%{transform:translate(6px,84px) rotate(78deg);opacity:1}83%{transform:translate(6px,78px) rotate(84deg)}86%{transform:translate(6px,84px) rotate(90deg);opacity:1}
    92%{transform:translate(6px,84px) rotate(90deg);opacity:0}95%{transform:none;opacity:0}100%{transform:none;opacity:1}}
  @keyframes ttbob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}`;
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
