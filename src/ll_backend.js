/* Lemon Lyfe standalone backend: game codes + Firebase (Firestore, anonymous sign-in).
   Exposes the same small storage API the game used inside Claude:
   db.doc(path) -> {get,set,update(deep merge),delete,onSnapshot,acquire}
   db.collection(path) -> {where(f,'==',v)...get(), onSnapshot}
   Everything for one game lives under games/<CODE>/... ; each doc stores its JSON in field "j"
   (Firestore can't hold nested arrays, which the game state uses).
   ?mock=1 swaps Firebase for a localStorage backend, for testing on one machine. */
window.LL=(()=>{
  const FB='https://www.gstatic.com/firebasejs/13.1.0/';
  const qs=new URLSearchParams(location.search),MOCK=qs.has('mock');let LL_NICK=null;const LL_REPORTED={};
  const ALPH='ABCDEFGHJKMNPQRSTUVWXYZ23456789',clean=s=>(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,8);
  let code=clean(qs.get('g')),raw=null,uid=null,acct=null;
  const LAST='ll-last-game';
  /* The native sign-in plugin, only inside the phone app (Capacitor). */
  const nativeAuth=()=>{const C=window.Capacitor;if(!C||!C.isNativePlatform||!C.isNativePlatform())return null;try{return C.Plugins&&C.Plugins.FirebaseAuthentication||C.registerPlugin('FirebaseAuthentication')}catch(e){return null}};
  const store={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
  const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
  const isObj=o=>o&&typeof o==='object'&&!Array.isArray(o);
  function merge(a,b){const r=isObj(a)?{...a}:{};for(const k of Object.keys(b)){r[k]=isObj(b[k])&&isObj(r[k])?merge(r[k],b[k]):clone(b[k])}return r}


  /* ---------- ads (phone app only; the website shows a placeholder) ----------
     Real AdMob units (account admin@playlemonlyfe.com): halftime interstitial and Scout rewarded video.
     ADS_TEST=true shows Google's test ads in their place (until launch). Before switching it off, register your phone as a test device in AdMob. */
  const ADS_IDS={inter:'ca-app-pub-7758049487287416/4534463066',reward:'ca-app-pub-7758049487287416/3563473819'},ADS_TEST=true;
  const ads=(()=>{let ready=null,privacy=false,lastErr='';const note=(w,e)=>{lastErr=w+': '+String(e&&(e.message||e.code)||e).slice(0,140);console.warn('ads',lastErr)};
    const P=()=>{const C=window.Capacitor;if(!C||!C.isNativePlatform||!C.isNativePlatform())return null;return C.Plugins&&C.Plugins.AdMob||null};
    function start(){if(ready)return ready;const A=P();ready=(async()=>{if(!A)return false;
      /* Wait for the age check (under-16s can't play, so they never get here). */
      await ageP;
      /* Ask about consent first (EU/UK). If Google's consent service can't answer (it often can't for test IDs),
         carry on: outside the EU/UK no consent form is needed. */
      try{let ci=await A.requestConsentInfo();if(ci.isConsentFormAvailable&&ci.status==='REQUIRED')ci=await A.showConsentForm();
        privacy=ci.privacyOptionsRequirementStatus==='REQUIRED';if(!ci.canRequestAds){note('consent','ads not allowed yet');return false}}
      catch(e){note('consent check',e)}
      try{await A.initialize({maxAdContentRating:'Teen'});return true}catch(e){note('start',e);return false}})();return ready}
    /* Wait for the first of these events (or a time limit, so a stuck ad can never trap the player). */
    function once(A,evs,ms){const hs=[];return new Promise(res=>{let done=false;const fin=v=>{if(done)return;done=true;hs.forEach(h=>{try{h.remove()}catch(e){}});res(v)};
      evs.forEach(([n,v])=>Promise.resolve(A.addListener(n,()=>fin(v))).then(h=>{if(done)h.remove();else hs.push(h)}));setTimeout(()=>fin('timeout'),ms)})}
    async function show(kind){const A=P();if(!A||!await start())return{shown:false};
      try{if(kind==='reward'){await A.prepareRewardVideoAd({adId:ADS_IDS.reward,isTesting:ADS_TEST});let got=false;
          const h=await A.addListener('onRewardedVideoAdReward',()=>{got=true});
          const end=once(A,[['onRewardedVideoAdDismissed','closed'],['onRewardedVideoAdFailedToShow','fail']],180000);
          await A.showRewardVideoAd();const r=await end;try{h.remove()}catch(e){}return{shown:r!=='fail',rewarded:got}}
        await A.prepareInterstitial({adId:ADS_IDS.inter,isTesting:ADS_TEST});
        const end=once(A,[['interstitialAdDismissed','closed'],['interstitialAdFailedToShow','fail']],120000);
        await A.showInterstitial();const r=await end;return{shown:r!=='fail'}}
      catch(e){note(kind,e);return{shown:false}}}
    return{available:()=>!!P(),start,show,privacyNeeded:()=>privacy,lastErr:()=>lastErr,
      async privacyForm(){const A=P();if(A)try{await A.showPrivacyOptionsForm()}catch(e){}}}})();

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
      /* In the Android/iPhone app, pop-ups don't work: the phone's own Google account picker gives us a token instead. */
      async signIn(){const N=nativeAuth();let cred=null;
        try{if(N){const r=await N.signInWithGoogle({skipNativeAuth:true});const t=r&&r.credential&&r.credential.idToken;if(!t)return{ok:false,msg:'Sign-in didn\'t work. Try again.'};
              cred=Au.GoogleAuthProvider.credential(t);await Au.linkWithCredential(auth.currentUser,cred)}
            else{const prov=new Au.GoogleAuthProvider();prov.setCustomParameters({prompt:'select_account'});await Au.linkWithPopup(auth.currentUser,prov)}
            await auth.currentUser.reload();return{ok:true}}
        catch(e){const c=e&&e.code||'',m=String(e&&e.message||'');
          if(c==='auth/credential-already-in-use'||c==='auth/email-already-in-use'){
            cred=Au.GoogleAuthProvider.credentialFromError(e)||cred;if(!cred)return{ok:false,msg:'That Google account is already in use. Try again.'};
            if(!confirm("This Google account already has Lemon Lyfe games. Switch to it?\n\nGames you've played as a guest on this device won't come with you."))return{ok:false};
            await Au.signInWithCredential(auth,cred);try{localStorage.removeItem(LAST)}catch(x){}location.href=location.pathname;return{ok:true}}
          if(c==='auth/popup-closed-by-user'||c==='auth/cancelled-popup-request'||/cancel/i.test(m))return{ok:false};
          if(c==='auth/popup-blocked')return{ok:false,msg:'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.'};
          if(c==='auth/unauthorized-domain'||c==='auth/operation-not-allowed')return{ok:false,msg:'Google sign-in isn\'t switched on for this site yet.'};
          if(N&&/no credential/i.test(m))return{ok:false,msg:'Add a Google account to this phone first (Settings > Accounts), then try again.'};
          return{ok:false,msg:'Sign-in didn\'t work. Check your connection and try again.'}}},
      /* Delete my account: the server removes the player from every game, deletes their data and the account. */
      async deleteAccount(){const Fn=await import(FB+'firebase-functions.js');
        await Fn.httpsCallable(Fn.getFunctions(appRef.app,'northamerica-northeast1'),'deleteAccount')();
        try{await Au.signOut(auth)}catch(x){}try{const N=nativeAuth();if(N)await N.signOut()}catch(x){}
        try{Object.keys(localStorage).filter(k=>/^(ll-|sc-|llmock)/.test(k)).forEach(k=>localStorage.removeItem(k))}catch(x){}
        location.href=location.pathname+'?deleted=1'},
      async signOut(){if(!confirm('Sign out? Your games stay with your Google account. Sign in again to get them back.'))return;
        await Au.signOut(auth);try{const N=nativeAuth();if(N)await N.signOut()}catch(x){}try{localStorage.removeItem(LAST);localStorage.removeItem(ACC)}catch(x){}location.href=location.pathname}};
    const fs=F.getFirestore(app);
    const ref=p=>F.doc(fs,'games',code,...p.split('/')),col=p=>F.collection(fs,'games',code,...p.split('/'));
    const val=s=>s.exists()?JSON.parse(s.data().j):null,wrap=o=>{const d={j:JSON.stringify(o),t:Date.now()};if(o&&o.gameId&&typeof o.status==='string'){d.s=o.status;d.h=o.hostId||'';d.c={};const ps=new Set();for(const k in o.players||{}){ps.add(k);if(o.players[k]&&o.players[k].ctrl){d.c[k]=o.players[k].ctrl;ps.add(o.players[k].ctrl)}}d.p=[...ps];d.lst=(o.status==='lobby'&&o.pub!==false&&Object.keys(o.players||{}).length<(o.seats||6))?1:0}return d};  /* s = game status, h = host, c = test crews and who runs them: the database rules check these */
    return{
      get:async p=>val(await F.getDoc(ref(p))),
      set:(p,o)=>F.setDoc(ref(p),wrap(o)),
      del:p=>F.deleteDoc(ref(p)),
      listen:(p,cb,err)=>F.onSnapshot(ref(p),s=>cb(val(s)),err),
      list:async p=>(await F.getDocs(col(p))).docs.map(d=>({id:d.id,obj:JSON.parse(d.data().j)})),
      listenCol:(p,cb,err)=>F.onSnapshot(col(p),q=>cb(q.docs.map(d=>({id:d.id,obj:JSON.parse(d.data().j)}))),err),
      txn:(p,fn)=>F.runTransaction(fs,async t=>{const s=await t.get(ref(p));const r=fn(val(s));if(r.write!==undefined)t.set(ref(p),wrap(r.write));return r.ret}),
      /* tester check: a testers/<uid> record, or the access code saved by the old beta (members/<uid>) */
      testerInfo:async()=>{const r={flag:false,k:null};try{r.flag=(await F.getDoc(F.doc(fs,'testers',uid))).exists()}catch(e){}
        if(!r.flag)try{const m=await F.getDoc(F.doc(fs,'members',uid));r.k=m.exists()&&m.data().k||null}catch(e){}return r},
      /* Join Game list: open lobbies with a free seat */
      openGames:async()=>(await F.getDocs(F.query(F.collectionGroup(fs,'game'),F.where('lst','==',1),F.limit(80)))).docs.filter(d=>d.id==='state').map(d=>({code:d.ref.parent.parent.id,obj:JSON.parse(d.data().j)})),
      /* My Account: lifetime stats (written by the server when games end) and nickname */
      myStats:async()=>{const t=await F.getDoc(F.doc(fs,'stats',uid));const g=await F.getDocs(F.query(F.collection(fs,'stats',uid,'games'),F.orderBy('endedAt','desc'),F.limit(5)));return{totals:t.exists()?t.data():null,recent:g.docs.map(d=>d.data())}},
      myNick:async()=>{const p=await F.getDoc(F.doc(fs,'profiles',uid));return p.exists()?p.data().nick||null:null},
      setNick:async n=>{const Fn=await import(FB+'firebase-functions.js');return(await Fn.httpsCallable(Fn.getFunctions(appRef.app,'northamerica-northeast1'),'setNickname')({nick:n})).data},
      /* "Report name": the server saves it for review */
      reportName:async(c,u)=>{const Fn=await import(FB+'firebase-functions.js');return(await Fn.httpsCallable(Fn.getFunctions(appRef.app,'northamerica-northeast1'),'reportName')({code:c,u})).data}};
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
      txn:async(p,fn)=>{const r=fn(read(p));if(r.write!==undefined){store.set(K(p),JSON.stringify(r.write));later(fire)}return r.ret},
      openGames:async()=>{const r=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i),m=k&&k.match(/^llmock:([A-Z0-9]+):game\/state$/);if(!m)continue;try{const o=JSON.parse(localStorage.getItem(k));if(o&&o.status==='lobby'&&o.pub!==false&&Object.keys(o.players||{}).length<(o.seats||6))r.push({code:m[1],obj:o})}catch(e){}}return r},
      myStats:async()=>qs.has('stats')?{totals:{played:12,wins:5,top2:8,conceded:1,alliances:6,loans:3,streak:2,bestStreak:3,bestRank:1,chars:{zuri:7,liam:3,kenji:2}},recent:[{won:true,rank:1,of:4,char:'zuri',mode:'points',len:'std',endedAt:Date.now()-864e5},{won:false,rank:3,of:4,char:'liam',mode:'points',len:'long',endedAt:Date.now()-3*864e5},{won:false,rank:2,of:3,char:'zuri',mode:'lcs',endedAt:Date.now()-6*864e5}]}:{totals:null,recent:[]},
      myNick:async()=>store.get('llmock-nick')||null,
      reportName:async()=>({ok:true}),
      setNick:async n=>{if(n&&/f.?u.?c.?k|sh.?i.?t/i.test(n))return{ok:false,msg:"That name isn't allowed. Try another."};if(n&&n.trim().length<3)return{ok:false,msg:'Use at least 3 characters.'};store.set('llmock-nick',n||'');return{ok:true,nick:n||null}}};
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
  function landing(){
    return new Promise(resolve=>{
      const app=document.getElementById('app'),last=clean(store.get(LAST));let page='menu',msg='',joinVal='';
      const done=()=>{window.LL_TITLE=null;app.removeEventListener('click',onClick);app.classList.remove('ttapp');resolve()};
      const back=`<button class="btn ttback" data-ll="tt-menu">‹ Main menu</button>`;
      const draw=()=>{window.LL_TITLE=page;app.classList.add('ttapp');
        if(page==='rules'){app.innerHTML=back+(window.rulesView?window.rulesView():'');return}
        app.innerHTML=page==='join'?`${back}${joinPage()}`
          :page==='account'?`${back}${accountPage()}`
          :`<div class="ttwrap">${qs.has('deleted')?'<p class="banner" role="status">Your account and data have been deleted.</p>':''}<div class="tthero">${window.titleHero?window.titleHero():''}</div><h1 class="tttitle">Lemon Lyfe</h1><p class="ttsub">Life gave you lemons. Who's got the juice?</p>
            <nav class="ttmenu" aria-label="Main menu">
              ${last?`<button class="ttbtn go" data-ll="cont">▶ Continue</button>`:''}
              <button class="ttbtn ${last?'':'go'}" data-ll="new">New Game</button>
              <button class="ttbtn" data-ll="tt-join">Join Game</button>
              <button class="ttbtn" data-ll="tut">Tutorial</button>
              <button class="ttbtn" data-ll="tt-rules">How to Play</button>
              <button class="ttbtn" data-ll="tt-account">My Account</button>
            </nav></div>`;
        };
      window.LL_TITLE_DRAW=draw;
      /* ----- Join Game: open lobbies, with filters ----- */
      let games=null,gErr='',showF=false;const filt={crews:'any',type:'any',len:'any',turn:'any',rules:'any'};
      const loadGames=async()=>{games=null;gErr='';draw();try{games=(await raw.openGames()).sort((a,b)=>(b.obj.createdAt||0)-(a.obj.createdAt||0))}catch(e){games=[];gErr="Couldn't load the game list. Check your connection and tap Refresh."}draw()};
      const G=(typeof LEN_NAME!=='undefined')?{len:LEN_NAME,turn:m=>fmtTurn(m),av:(c,s)=>avatar(c,CHAR_BY[c]&&CHAR_BY[c].color,s),boss:c=>CHAR_BY[c]}:{len:{},turn:m=>m+' min',av:()=>'',boss:()=>null};
      const info=o=>{const n=Object.keys(o.players||{}).length,seats=o.seats||6,mins=Math.round((o.turnMs||300000)/60000),h=(o.players||{})[o.hostId]||{};
        return{n,seats,mins,type:o.lenSet?'points':'lcs',len:o.lenSet||null,basic:!!o.basic,news:o.news!==false,host:h,mine:!!(o.players||{})[uid],age:Date.now()-(o.createdAt||Date.now())}};
      const pass=i=>(filt.crews==='any'||i.seats===+filt.crews)&&(filt.type==='any'||i.type===filt.type)&&(filt.len==='any'||i.len===filt.len)
        &&(filt.turn==='any'||(filt.turn==='fast'?i.mins<=5:filt.turn==='mid'?i.mins>5&&i.mins<=30:i.mins>30))&&(filt.rules==='any'||(filt.rules==='basic')===i.basic);
      const ago=ms=>ms<6e4?'just now':ms<36e5?Math.round(ms/6e4)+' min ago':ms<864e5?Math.round(ms/36e5)+' hr ago':Math.round(ms/864e5)+' days ago';
      const fRow=(k,label,opts)=>`<div class="jfrow"><span class="small">${label}</span><div class="seg jfseg">${opts.map(([v,t])=>`<button data-ll="jf" data-k="${k}" data-v="${v}" aria-pressed="${filt[k]===v}">${t}</button>`).join('')}</div></div>`;
      const joinPage=()=>{const nF=Object.values(filt).filter(v=>v!=='any').length,list=(games||[]).map(g=>({g,i:info(g.obj)})),shown=list.filter(x=>pass(x.i));
        return `<div class="panel llland"><div class="jhead"><h2>Join a game</h2><button class="btn lobbtn" data-ll="jrefresh">↻ Refresh</button></div>
          <button class="btn jfbtn ${nF?'on':''}" data-ll="jfilters" aria-expanded="${showF}">Filters${nF?` · ${nF} on`:''} ${showF?'▴':'▾'}</button>
          ${showF?`<div class="jfbox">${fRow('crews','Crews',[['any','Any'],['2','2'],['3','3'],['4','4'],['5','5'],['6','6']])}${fRow('type','Type',[['any','Any'],['points','Points'],['lcs','Last Crew']])}${fRow('len','Length',[['any','Any'],['std',G.len.std||'Standard'],['long',G.len.long||'Long'],['xl',G.len.xl||'XL']])}${fRow('turn','Turn time',[['any','Any'],['fast','≤ 5 min'],['mid','6–30 min'],['slow','30+ min']])}${fRow('rules','Rules',[['any','Any'],['basic','Basic'],['full','Full']])}${nF?`<button class="linkbtn small" data-ll="jclear">Clear filters</button>`:''}</div>`:''}
          ${games===null?'<p class="muted jempty">Looking for open games…</p>':gErr?`<p class="llmsg">${esc(gErr)}</p>`
            :!shown.length?`<div class="jempty"><p><b>${list.length?'No games match your filters.':'No open games right now.'}</b></p><p class="small muted">${list.length?'Try fewer filters, or start your own.':'Start one and others can join it.'}</p><button class="ttbtn go jnew" data-ll="new">New Game</button></div>`
            :`<ul class="jlist">${shown.map(({g,i})=>{const b=G.boss(i.host.char);return `<li class="jgame"><div class="jtop">${G.av(i.host.char,40)}<div class="jwho"><b>${esc(i.host.name||'A crew')}</b><span class="small muted">${i.host.nick?esc(i.host.nick)+' · ':''}opened ${ago(i.age)}${i.host.nick&&!i.mine?(LL_REPORTED[g.code+'/'+g.obj.hostId]?' · Reported':` · <button class="linkbtn jrep" data-ll="jreport" data-c="${esc(g.code)}" data-u="${esc(g.obj.hostId)}">Report</button>`):''}</span></div>
              <button class="btn primary lobbtn" data-ll="jgo" data-c="${esc(g.code)}">${i.mine?'Open':'Join'}</button></div>
              <div class="jtags"><span class="jtag seats">${i.n} of ${i.seats} crews</span><span class="jtag">${i.type==='points'?(G.len[i.len]||'Points'):'Last Crew Standing'}</span><span class="jtag">${esc(G.turn(i.mins))} turns</span><span class="jtag">${i.basic?'Basic':'Full'} rules</span>${i.news?'<span class="jtag">Market Days</span>':''}</div></li>`}).join('')}</ul>`}
          <details class="jcode" ${msg||joinVal?'open':''}><summary class="small">Have an invite code?</summary><div class="row" style="flex-wrap:nowrap"><input id="ll-code" class="llcode" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="ABCDE" value="${esc(joinVal)}"><button class="btn primary" data-ll="join">Join</button></div>${msg?`<p class="llmsg" role="status">${esc(msg)}</p>`:''}</details></div>`};
      /* ----- My Account: nickname, lifetime stats, sign-in ----- */
      let stats=null,nick=undefined,nickMsg='',nickBusy=false;
      const loadAccount=async()=>{stats=null;draw();try{const [s1,n1]=await Promise.all([raw.myStats(),raw.myNick()]);stats=s1;nick=n1}catch(e){stats={totals:null,recent:[],err:1}}draw()};
      const ord=n=>n+(['th','st','nd','rd'][(n%100-20)%10]||['th','st','nd','rd'][n%100]||'th');
      const accountPage=()=>{const t=stats&&stats.totals,fav=t&&Object.entries(t.chars||{}).sort((a,b)=>b[1]-a[1])[0];
        const tile=(v,l)=>`<div class="sttile"><b>${v}</b><span>${l}</span></div>`;
        return `<div class="panel llland"><h2>My account</h2>
          <div class="nickbox"><label class="small" for="ll-nick"><b>Nickname</b> <span class="muted">· shown next to your crew</span></label>
            <div class="row" style="flex-wrap:nowrap"><input id="ll-nick" maxlength="16" autocomplete="off" placeholder="${nick===undefined?'Loading…':'Pick a nickname'}" value="${esc(nick||'')}"><button class="btn primary" data-ll="nicksave" ${nickBusy?'disabled':''}>${nickBusy?'Saving…':'Save'}</button></div>
            ${nickMsg?`<p class="small ${/saved|removed/i.test(nickMsg)?'ok':'bad'}" role="status">${esc(nickMsg)}</p>`:'<p class="small muted">3–16 letters or numbers. Names are checked for bad words, and each one can only be used by one player.</p>'}</div>
          <h3 class="sthead">Lifetime stats</h3>
          ${stats===null?'<p class="muted">Loading your stats…</p>':!t?`<p class="small muted">${stats.err?"Couldn't load your stats right now.":'Finish a game and your stats will show up here.'}</p>`
          :`<div class="sttiles">${tile(t.played,'Games')}${tile(t.wins,'Wins')}${tile(Math.round(100*t.wins/Math.max(1,t.played))+'%','Win rate')}${tile(t.top2,'Top-2 finishes')}${tile(t.bestStreak,'Best win streak')}${tile(t.alliances,'Alliances')}</div>
            ${fav?`<div class="stfav">${G.av(fav[0],40)}<div><span class="small muted">Favourite boss</span><b>${esc((G.boss(fav[0])||{}).name||fav[0])}</b><span class="small muted">${fav[1]} game${fav[1]>1?'s':''}</span></div></div>`:''}
            ${stats.recent&&stats.recent.length?`<h3 class="sthead">Recent games</h3><ul class="strecent">${stats.recent.map(r=>`<li>${G.av(r.char,28)}<span class="${r.won?'ok':''}"><b>${r.won?'Won':ord(r.rank)+' of '+r.of}</b>${r.conceded?' · conceded':''}</span><span class="small muted">${r.mode==='lcs'?'Last Crew':G.len[r.len]||'Points'} · ${new Date(r.endedAt).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</span></li>`).join('')}</ul>`:''}`}
          <h3 class="sthead">Sign-in</h3>${acctHTML(true)}
          <p class="small muted acctlinks"><a href="https://playlemonlyfe.com/privacy" target="_blank" rel="noopener">Privacy policy</a> · <a href="https://playlemonlyfe.com/terms" target="_blank" rel="noopener">Terms of use</a> · <a href="https://playlemonlyfe.com/support" target="_blank" rel="noopener">Support</a>${ads.lastErr()?' · <span class="muted">Ad problem: '+esc(ads.lastErr())+'</span>':''}${ads.privacyNeeded()?' · <a href="#" data-ll="acct-adprivacy">Ad privacy choices</a>':''}</p></div>`};
      draw();
      const onClick=async e=>{const b=e.target.closest('[data-ll]');if(!b||!app.contains(b))return;const a=b.dataset.ll;if(/^acct-/.test(a))return;
        if(a==='tt-menu'){page='menu';msg='';return draw()}
        if(a==='tt-join'){page='join';msg='';showF=false;return loadGames()}
        if(a==='tt-account'){page='account';nickMsg='';return loadAccount()}
        if(a==='jrefresh')return loadGames();
        if(a==='jfilters'){showF=!showF;return draw()}
        if(a==='jf'){filt[b.dataset.k]=b.dataset.v;return draw()}
        if(a==='jclear'){Object.keys(filt).forEach(k=>filt[k]='any');return draw()}
        if(a==='jreport'){const c=b.dataset.c,u=b.dataset.u;LL_REPORTED[c+'/'+u]=1;draw();raw.reportName(c,u).catch(()=>{});return}
        if(a==='jgo'){go(clean(b.dataset.c));done();return}
        if(a==='nicksave'){const v=document.getElementById('ll-nick').value.trim();nickBusy=true;nickMsg='';draw();
          try{const r=await raw.setNick(v||null);if(r&&r.ok){nick=r.nick;LL_NICK=r.nick;nickMsg=r.nick?'Saved. Your nickname shows in new and current lobbies.':'Nickname removed.'}else nickMsg=(r&&r.msg)||"Couldn't save that name."}
          catch(e){nickMsg="Couldn't save. Check your connection and try again."}nickBusy=false;return draw()}
        if(a==='tt-rules'){if(window.rulesReset)window.rulesReset();page='rules';return draw()}
        if(a==='tut'){try{Object.keys(localStorage).filter(k=>k.includes('tutorial-1')).forEach(k=>localStorage.removeItem(k));sessionStorage.setItem('ll-tut','1')}catch(x){}location.reload();return}
        if(a==='new'){go(newCode());done()}
        else if(a==='cont'){go(last);done()}
        else if(a==='join'){joinVal=document.getElementById('ll-code').value;const c=clean(joinVal);if(c.length<4){msg='Type the code your friend sent you.';return draw()}
          code=c;const R=raw;let ok=false;try{ok=!!(await R.get('game/state'))}catch(x){}
          if(!ok){code='';msg='No game with that code. Check it and try again.';return draw()}
          go(c);done()}};
      app.addEventListener('click',onClick);
      app.addEventListener('keydown',e=>{if(e.key!=='Enter')return;const b=app.querySelector(e.target.id==='ll-code'?'[data-ll="join"]':e.target.id==='ll-nick'?'[data-ll="nicksave"]':'x');if(b)b.click()});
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
    else if(a==='acct-adprivacy')ads.privacyForm()
    else if(a==='acct-del'){acctDel=true;acctMsg='';acctRedraw()}
    else if(a==='acct-del-no'){acctDel=false;acctRedraw()}
    else if(a==='acct-del-yes'&&acctDel!=='busy'){acctDel='busy';acctRedraw();try{await acct.deleteAccount()}catch(x){acctDel=true;acctMsg="Couldn't delete your account. Check your connection and try again.";acctRedraw()}}},true);

  /* ---------- invite box shown in the lobby ---------- */
  document.addEventListener('click',e=>{const b=e.target.closest('[data-ll="switch"]');if(!b)return;location.href=location.pathname+(MOCK?'?mock=1':'')});
  /* Invite friends: the phone's share sheet with the game code and a link to the website, which shows
     the code and the store button (playlemonlyfe.com/?g=CODE). Returns 'shared', 'cancel', 'copied' or 'fail'. */
  const SITE='https://playlemonlyfe.com';
  async function invite(){const c=code;if(!c)return'fail';
    const url=SITE+'/?g='+c,text=`Join my Lemon Lyfe game! Get the app, tap Join Game, then "Have an invite code?" and enter ${c}`;
    const C=window.Capacitor,native=!!(C&&C.isNativePlatform&&C.isNativePlatform());
    if(native){try{const S=C.Plugins&&C.Plugins.Share||C.registerPlugin('Share');await S.share({title:'Lemon Lyfe',text,url,dialogTitle:'Invite friends'});return'shared'}catch(x){if(/cancel/i.test(String(x&&x.message||x)))return'cancel'}}
    else if(navigator.share){try{await navigator.share({title:'Lemon Lyfe',text,url});return'shared'}catch(x){if(x&&x.name==='AbortError')return'cancel'}}
    try{await navigator.clipboard.writeText(text+'\n'+url);return'copied'}catch(x){return'fail'}}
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
  .agebox{width:100%;max-width:360px;display:flex;flex-direction:column;gap:10px;text-align:center}.agebox h2{margin:2px 0}.agebox p{margin:0}.agebox a{color:inherit}
  .agesel{display:grid;grid-template-columns:1.4fr .8fr 1fr;gap:6px;text-align:left}.agesel label{display:flex;flex-direction:column;gap:2px}.agesel .small{font-weight:700;color:var(--muted)}
  .agesel select{font:inherit;font-size:16px;min-height:44px;padding:6px 8px;border:2px solid var(--line,#ccc);border-radius:10px;background:var(--surface,#fff);color:var(--ink,#111)}
  .ttback{align-self:flex-start}.acctlinks{text-align:center;margin-top:12px}.acctlinks a{color:inherit}
  .jhead{display:flex;align-items:center;justify-content:space-between;gap:8px}.jfbtn{align-self:flex-start}.jfbtn.on{border-color:var(--lemon-ink);background:color-mix(in srgb,var(--lemon) 30%,var(--surface))}
  .jfbox{display:flex;flex-direction:column;gap:8px;padding:10px;border:1.5px solid var(--line);border-radius:12px;background:var(--bg)}
  .jfrow{display:flex;flex-direction:column;gap:3px}.jfrow>.small{font-weight:700;color:var(--muted)}.seg.jfseg{display:flex;flex-wrap:wrap}.seg.jfseg button{flex:1 1 auto;min-height:32px;padding:2px 8px;font-size:12.5px;white-space:nowrap}
  .jlist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
  .jgame{border:2px solid #141414;border-radius:14px;padding:10px 12px;background:var(--surface);box-shadow:3px 3px 0 #141414;display:flex;flex-direction:column;gap:8px}
  .jtop{display:flex;align-items:center;gap:10px}.jwho{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.25}.jwho b{overflow-wrap:anywhere}
  .jtags{display:flex;flex-wrap:wrap;gap:5px}.jtag{font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--bg);border:1px solid var(--line)}.jtag.seats{background:var(--lemon);border-color:var(--lemon-ink);color:var(--lemon-ink)}
  .jempty{text-align:center;display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px 0}.jnew{width:100%;max-width:260px;margin-top:6px}
  .jcode summary{cursor:pointer;color:var(--accent);font-weight:700;margin-top:4px}.jcode .row{margin-top:8px}
  .nickbox{display:flex;flex-direction:column;gap:6px}.nickbox p{margin:0}.nickbox .ok{color:var(--good)}.nickbox .bad{color:var(--bad)}
  .sthead{margin:10px 0 2px;font-size:14px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
  .sttiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.sttile{border:2px solid #141414;border-radius:12px;padding:8px 6px;text-align:center;background:var(--surface);display:flex;flex-direction:column;gap:2px}
  .sttile b{font-family:var(--display,inherit);font-size:22px;line-height:1}.sttile span{font-size:11.5px;color:var(--muted);font-weight:700}
  .stfav{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1.5px solid var(--line);border-radius:12px}.stfav>div{display:flex;flex-direction:column;line-height:1.25}
  .strecent{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}.strecent li{display:flex;align-items:center;gap:8px;padding:6px 0;border-top:1px solid var(--line)}.strecent li>span:nth-child(2){flex:1}.strecent .ok{color:var(--good)}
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


  /* ---------- age check: asked once per device, before anything else ----------
     A neutral birthdate screen (nothing hints at the right answer). Lemon Lyfe is for 16 and up.
     The birthdate itself is never saved or sent anywhere. This device keeps only the result in 'll-age':
     '16' = 16 or older, 'u16:YYYY-MM' = under 16, blocked until that month (the month after they turn 16;
     only the month is kept, so it errs on the late side).
     Under-16s never get a guest account. */
  const AGE='ll-age';
  const ageBand=()=>{const v=store.get(AGE)||'';if(v==='16')return v;const m=v.match(/^u16:(\d{4})-(\d{2})$/);if(m){const d=new Date();if(d.getFullYear()*12+d.getMonth()>=(+m[1])*12+(+m[2])-1){store.set(AGE,'16');return'16'}return'u16'}return null};
  let ageDone;const ageP=new Promise(r=>ageDone=r);
  const ageYears=(y,m,d)=>{const t=new Date();let a=t.getFullYear()-y;if(t.getMonth()+1<m||(t.getMonth()+1===m&&t.getDate()<d))a--;return a};
  const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
  function ageGate(){
    const app=document.getElementById('app');
    const blocked=()=>{app.classList.add('ttapp');app.innerHTML=`<div class="ttwrap agewrap"><div class="tthero">${window.titleHero?window.titleHero():''}</div><h1 class="tttitle">Lemon Lyfe</h1>
      <div class="panel llland agebox"><h2>Sorry!</h2><p>Lemon Lyfe is for players 16 and older, so you can't play it yet.</p><p class="small muted">Come back when you're 16. <a href="https://playlemonlyfe.com/privacy" target="_blank" rel="noopener">Privacy policy</a></p></div></div>`};
    if(ageBand()==='u16'){blocked();return new Promise(()=>{})}
    if(ageBand())return Promise.resolve();
    return new Promise(resolve=>{
      const y0=new Date().getFullYear(),opt=(v,t)=>`<option value="${v}">${t}</option>`;let msg='';
      const draw=()=>{app.classList.add('ttapp');app.innerHTML=`<div class="ttwrap agewrap"><div class="tthero">${window.titleHero?window.titleHero():''}</div><h1 class="tttitle">Lemon Lyfe</h1>
        <form class="panel llland agebox" id="ll-ageform" novalidate><h2>When were you born?</h2>
          <div class="agesel">
            <label><span class="small">Month</span><select id="ll-am" required>${opt('','Month')}${MONTHS.map((n,i)=>opt(i+1,n)).join('')}</select></label>
            <label><span class="small">Day</span><select id="ll-ad" required>${opt('','Day')}${Array.from({length:31},(_,i)=>opt(i+1,i+1)).join('')}</select></label>
            <label><span class="small">Year</span><select id="ll-ay" required>${opt('','Year')}${Array.from({length:101},(_,i)=>opt(y0-i,y0-i)).join('')}</select></label>
          </div>
          ${msg?`<p class="llmsg" role="alert">${esc(msg)}</p>`:''}
          <button class="ttbtn go" type="submit">Continue</button>
          <p class="small muted">We only use this to check you're old enough to play. Your birthdate isn't saved. <a href="https://playlemonlyfe.com/privacy" target="_blank" rel="noopener">Privacy policy</a></p>
        </form></div>`;
        document.getElementById('ll-ageform').addEventListener('submit',e=>{e.preventDefault();
          const g=id=>+document.getElementById(id).value,m=g('ll-am'),d=g('ll-ad'),y=g('ll-ay');
          if(!m||!d||!y){msg='Pick your month, day and year of birth.';return draw()}
          const dt=new Date(y,m-1,d);if(dt.getMonth()!==m-1||dt>new Date()){msg="That date doesn't look right. Check it and try again.";return draw()}
          const a=ageYears(y,m,d);
          if(a<16){const t=new Date(y+16,m,1);store.set(AGE,`u16:${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}`);blocked();return}
          store.set(AGE,'16');app.classList.remove('ttapp');resolve()})};
      draw()})}

  /* ---------- testers: see the test controls ----------
     A tester has a testers/<player id> record (added by hand in the Firebase console), or an access code from the old beta. */
  const ACC='ll-access';let testerDone;const testerP=new Promise(r=>testerDone=r);

  async function connect(){
    await ageGate();ageDone(ageBand());
    raw=MOCK?mockRaw():await firebaseRaw();
    (raw.testerInfo?raw.testerInfo():Promise.resolve({flag:false,k:store.get(ACC)})).then(testerDone,()=>testerDone({flag:false,k:null}));
    try{LL_NICK=await raw.myNick()}catch(e){}
    if(!code)await landing();else store.set(LAST,code);
    return{db:makeDb(raw),uid};
  }
  function fail(e){const app=document.getElementById('app'),c=String(e&&(e.code||e.message)||'');
    const msg=/network|offline|unavailable/i.test(c)?'Check your internet connection and reload the page.'
      :/admin-restricted|operation-not-allowed/i.test(c)?'Guest sign-in is switched off in Firebase (Authentication → Sign-in method → Anonymous).'
      :/permission/i.test(c)?'The database rules are blocking the game. Check the Firestore rules were published.'
      :/not set up/i.test(c)?'This copy of the game is not connected to a database yet.':'Something went wrong. Reload the page to try again.';
    if(app)app.innerHTML=`<div class="panel"><h2>Can't reach the game</h2><p class="muted">${esc(msg)}</p><p class="small muted">${esc(c)}</p></div>`}
  // Leave this game: forget it as the last game and go back to the start screen.
  const leave=()=>{try{localStorage.removeItem(LAST)}catch(e){}location.href=location.pathname+(MOCK?'?mock=1':'')};
  /* Ask for ad consent (EU/UK) soon after the app opens, not in the middle of a game. */
  if(ads.available())setTimeout(()=>ads.start(),1500);
  /* Report a player's nickname (lobby screen). Remembered for this visit so the button shows "Reported". */
  const report=(c,u)=>{LL_REPORTED[c+'/'+u]=1;return raw?raw.reportName(c,u).catch(()=>{}):Promise.resolve()};
  return{connect,fail,inviteHTML,invite,leave,tester:()=>testerP,code:()=>code,account:()=>acct,acctHTML,nick:()=>LL_NICK,report,reported:(c,u)=>!!LL_REPORTED[c+'/'+u],ads};
})();
