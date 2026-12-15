"""Build the standalone (Firebase-backed) Lemon Lyfe site from the Claude artifact source.
Usage: python3 build_standalone.py [firebase_config.json]
Writes build/game.html (not committed), which the Android app packages. The artifact source stays untouched.
The website no longer serves the game: playlemonlyfe.com is a landing page (site-pages-build.py)."""
import sys, os, json
D = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(D, 'sugar-corners.html')).read()
cfg = 'null'
if len(sys.argv) > 1:
    cfg = json.dumps(json.load(open(sys.argv[1])))

def rep(old, new, n=1):
    global src
    c = src.count(old)
    if c != n:
        print('COUNT', c, 'for', old[:120]); sys.exit(1)
    src = src.replace(old, new)

# ---- boot: Firebase (or the in-memory test backend) instead of Claude's storage ----
rep("""  const c=window.claude;
  if(c&&c.use){try{[db,userCap]=await Promise.all([c.use('db'),c.use('user')])}catch(e){}}
  if(userCap){me=realMe=await userCap.id();const cw=await userCap.can('data.write');if(cw===false)canWrite=false}""",
"""  try{const be=await LL.connect();db=be.db;me=realMe=be.uid}catch(e){console.warn(e);LL.fail(e);return}""")
# ---- wording ----
rep("""<h2>Open this in Claude to play</h2><p class="muted">The game keeps its board in shared storage, which only works when the page is opened from Claude.</p>""",
    """<h2>Can't reach the game</h2><p class="muted">Check your connection and reload the page.</p>""")
rep("Sign in to Claude to host or join.", "Connecting…")
# ---- lobby: invite box with the game code ----
rep("app.innerHTML=html+(tab==='rules'?`<div class=\"row\"><button class=\"btn\" data-act=\"tab\" data-tab=\"board\">← Back to the lobby</button></div>`+rulesView():lobbyView());return}",
    "app.innerHTML=html+(tab==='rules'?`<div class=\"row\"><button class=\"btn\" data-act=\"tab\" data-tab=\"board\">← Back to the lobby</button></div>`+rulesView():lobbyView());return}")
# ---- placeholder ad breaks off by default for friend testing (?ads=1 turns them on) ----
rep("adsOn=()=>{try{return localStorage.getItem('sc-ads')!=='0'}catch(e){return true}};",
    # Website: ad breaks off unless switched on (?ads=1 or Test controls). Phone app: real ads on unless switched off.
    "adsOn=()=>{if(/[?&]ads=1/.test(location.search))return true;const app=!!(window.Capacitor&&Capacitor.isNativePlatform&&Capacitor.isNativePlatform());try{const v=localStorage.getItem('sc-ads');return app?v!=='0':v==='1'}catch(e){return app}};")

opts = {}
try:
    opts = json.load(open(os.path.join(D, 'site_options.json')))
except FileNotFoundError:
    pass
server_js = '<script>window.LL_SERVER=%s;</script>' % ('true' if opts.get('serverNights') else 'false')
shim = open(os.path.join(D, 'll_backend.js')).read()
head = ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
        '<meta name="theme-color" content="#f7d538">'
        '<link rel="icon" href="data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2064%2064%22%3E%3Crect%20x=%222%22%20y=%222%22%20width=%2260%22%20height=%2260%22%20rx=%2214%22%20fill=%22%23f7d538%22%20stroke=%22%232e2600%22%20stroke-width=%224%22/%3E%3Cg%20transform=%22translate%2832%2032%29%22%20stroke=%22%232e2600%22%20fill=%22none%22%3E%3Ccircle%20r=%2222%22%20fill=%22%23fff6c2%22%20stroke-width=%224%22/%3E%3Ccircle%20r=%2215%22%20stroke-width=%222.5%22/%3E%3Cpath%20d=%22M0-15V15M-15%200H15M-10.6-10.6L10.6%2010.6M10.6-10.6L-10.6%2010.6%22%20stroke-width=%222.5%22/%3E%3C/g%3E%3C/svg%3E">'
        '<style>[hidden]{display:none!important}body{margin:0}</style></head><body>')
body = f'<script>window.LL_FIREBASE={cfg};</script>' + server_js + f'<script>{shim}</script>' + src + '</body></html>'
# Version check: phones can keep an old copy of the page for a while. On load, the page asks the
# site for version.txt (never cached) and, if a newer build is live, reloads itself once to get it.
import hashlib
ver = hashlib.sha256(body.encode()).hexdigest()[:12]
vcheck = ("<script>(function(){var V='%s';if(/[?&]mock/.test(location.search)||location.protocol==='file:')return;"
  "try{fetch('version.txt?t='+Date.now(),{cache:'no-store'}).then(function(r){return r.ok?r.text():''}).then(function(t){t=(t||'').trim();"
  "if(!/^[0-9a-f]{12}$/.test(t)||t===V)return;var k='ll-vr-'+t;if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,'1');"
  "var u=new URL(location.href);u.searchParams.set('v',t);location.replace(u.href)}).catch(function(){})}catch(e){}})();</script>") % ver
out = head.replace('</head>', vcheck + '</head>') + body
OUT = os.path.join(D, '..', 'build')
os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, 'game.html'), 'w').write(out)  # the app copies this in (app/scripts/copy-web.js)
print('ok', len(out)//1024, 'KB', 'config' if cfg != 'null' else 'NO CONFIG (test backend only)')
