import html, re
STYLE = """<style>
:root{color-scheme:light dark;--bg:#f1f5ea;--card:#fff;--ink:#1f2a22;--muted:#5b685d;--line:#d8e0d0;--lemon:#f7d538;--green:#1f6b46}
@media (prefers-color-scheme:dark){:root{--bg:#151a16;--card:#1e2420;--ink:#e9eee6;--muted:#a0ab9f;--line:#313a33}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 'Atkinson Hyperlegible',system-ui,sans-serif}
header{background:var(--green);padding:18px max(16px,5vw)}header a{display:inline-flex;align-items:center;gap:10px;color:#141414;text-decoration:none;font:400 20px/1 Bungee,'Arial Black',sans-serif;background:var(--lemon);border:2px solid #141414;border-radius:8px;padding:6px 12px;box-shadow:2px 2px 0 #141414}
main{max-width:760px;margin:0 auto;padding:28px max(16px,4vw) 60px}
h1{font:400 clamp(28px,6vw,40px)/1.1 Bungee,'Arial Black',sans-serif;margin:0 0 6px}
h2{font-size:20px;margin:28px 0 6px}.meta{color:var(--muted);margin:0 0 20px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin:16px 0}
a{color:inherit}table{border-collapse:collapse;width:100%;font-size:15px}th,td{text-align:left;padding:8px;border-top:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-size:13px}
nav.foot{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;gap:8px 18px;font-size:14px;color:var(--muted)}
ol li,ul li{margin:4px 0}
</style>"""
def page(slug, title, desc, body):
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} · Lemon Lyfe</title><meta name="description" content="{desc}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bungee&family=Atkinson+Hyperlegible:wght@400;700&display=swap">{STYLE}</head>
<body><header><a href="/">🍋 Lemon Lyfe</a></header><main>{body}
<nav class="foot"><a href="/">Play Lemon Lyfe</a><a href="/privacy">Privacy policy</a><a href="/terms">Terms of use</a><a href="/support">Support</a><a href="/delete-account">Delete your account</a></nav></main></body></html>"""

EFF = "December 12, 2026"
MAIL = '<a href="mailto:support@playlemonlyfe.com">support@playlemonlyfe.com</a>'

privacy = f"""<h1>Privacy policy</h1><p class="meta">Effective {EFF}</p>
<p>Lemon Lyfe is a game made by Derek Butcher in Ontario, Canada ("we", "us"). This policy explains what information the Lemon Lyfe app and website (beta.playlemonlyfe.com) collect, why, and the choices you have. Questions: {MAIL}.</p>

<h2>What we collect</h2>
<table><tr><th>Information</th><th>When</th><th>Why</th></tr>
<tr><td>A random player ID</td><td>Always, when you first open the game</td><td>To keep your games, orders and settings tied to you. It doesn't identify you by name.</td></tr>
<tr><td>Your name and email address from Google</td><td>Only if you choose "Sign in with Google"</td><td>So you can get your games back on another device.</td></tr>
<tr><td>Your nickname</td><td>Only if you set one</td><td>To show other players who you are in lobbies and game lists.</td></tr>
<tr><td>Gameplay</td><td>While you play</td><td>Your crew, moves, game settings, results and lifetime stats, so the game works and your stats show in My Account.</td></tr>
<tr><td>Access code</td><td>During the beta, when you enter one</td><td>To limit the beta to invited players.</td></tr>
<tr><td>Crash and diagnostic reports</td><td>If the app crashes (once crash reporting is added)</td><td>To find and fix bugs. These don't include your name or email.</td></tr>
<tr><td>Advertising ID</td><td>When ads are shown (once ads are added)</td><td>Used by Google AdMob to show ads, measure them and prevent fraud.</td></tr></table>
<p>We don't collect your location, contacts, photos, messages or payment details. There are no purchases in the game.</p>

<h2>What other players can see</h2>
<p>Players in the same game see your crew, your character, your nickname (if you set one) and what your crew does on the board. Open lobbies are listed in Join Game with the host's crew and nickname. Your email address is never shown to other players.</p>

<h2>Who processes your information</h2>
<ul><li><b>Google Firebase</b> (Google LLC) runs the game's sign-in, database and servers. Game data is stored in Google's Montréal, Canada data centre.</li>
<li><b>Google AdMob</b> (Google LLC) shows ads once they are added. Google's use of information from ads is described in <a href="https://policies.google.com/technologies/partner-sites">How Google uses information from sites or apps that use its services</a>.</li>
<li><b>GitHub</b> hosts the website.</li></ul>
<p>We don't sell your personal information, and we don't share it with anyone else except where the law requires it.</p>

<h2>How long we keep it</h2>
<ul><li>Lobbies nobody starts are deleted after 7 days. Finished games, and games nobody has touched, are deleted after 30 days.</li>
<li>Your player ID, nickname, stats and sign-in details are kept until you delete your account.</li></ul>

<h2>Your choices and rights</h2>
<ul><li><b>Delete your account</b> at any time from My Account &gt; Delete my account, or see <a href="/delete-account">how to delete your account</a>. This deletes your player record, nickname, stats and sign-in. In games still running, a computer player takes over your crew under the name "Former player".</li>
<li><b>Ads:</b> once ads are added, players in the EU and UK will be asked for consent first. On Android you can reset or delete your advertising ID in your phone's settings.</li>
<li>You can ask for a copy of your information, or ask us to correct it, by emailing {MAIL}. Canadian privacy law (PIPEDA) gives you these rights, and you can complain to the Office of the Privacy Commissioner of Canada.</li></ul>

<h2>Children</h2>
<p>Lemon Lyfe is meant for players 13 and older and isn't directed at children under 13. If we learn that a child under 13 has an account, we'll delete it. Contact {MAIL} if you believe that's happened.</p>

<h2>Security</h2>
<p>Information travels between the game and our servers over encrypted connections (HTTPS), and the database only lets the game's servers change games in progress.</p>

<h2>Changes</h2>
<p>If this policy changes, we'll update the date at the top and, for important changes, tell players in the game.</p>"""

terms = f"""<h1>Terms of use</h1><p class="meta">Effective {EFF}</p>
<p>These terms apply when you play Lemon Lyfe, in the app or on beta.playlemonlyfe.com. Lemon Lyfe is made by Derek Butcher in Ontario, Canada ("we", "us"). By playing, you agree to these terms and to our <a href="/privacy">privacy policy</a>.</p>

<h2>1. Who can play</h2>
<p>You must be at least 13 years old. If you're under the age of majority where you live, a parent or guardian should review these terms with you.</p>

<h2>2. Your account</h2>
<p>You can play as a guest or sign in with Google. You're responsible for what happens under your account. You can delete it at any time; see <a href="/delete-account">how to delete your account</a>.</p>

<h2>3. Playing fairly</h2>
<p>Don't:</p>
<ul><li>pick a nickname that is offensive, hateful, sexual, or pretends to be someone else;</li>
<li>harass other players;</li>
<li>cheat, use bugs on purpose, or use bots or scripts to play;</li>
<li>try to get into parts of the game or its servers you aren't meant to, or disrupt them;</li>
<li>copy, sell or redistribute the game.</li></ul>
<p>We can change your nickname, remove you from a game, or suspend or delete an account that breaks these rules.</p>

<h2>4. The game</h2>
<p>Lemon Lyfe is free to play and shows ads. There are no purchases, and nothing in the game (cash, corners, points) has real-world value. The game is in active development: features, rules and balance may change, and games or stats may occasionally be lost or reset. We may change or stop the game at any time.</p>

<h2>5. Who owns what</h2>
<p>The game, its characters, art, text and code belong to Derek Butcher. You get a personal, non-exclusive, revocable right to play it. Your nickname stays yours, but you let us display it in the game.</p>

<h2>6. No warranty</h2>
<p>The game is provided "as is", without warranties of any kind, to the extent the law allows. We don't promise it will always be available or free of bugs.</p>

<h2>7. Limitation of liability</h2>
<p>To the extent the law allows, we aren't liable for indirect or consequential losses, or for lost data, arising from your use of the game. Nothing in these terms limits rights you have under consumer protection law that can't be limited.</p>

<h2>8. Changes to these terms</h2>
<p>We may update these terms. We'll change the date at the top, and for important changes tell players in the game. If you keep playing after a change, the new terms apply.</p>

<h2>9. Law</h2>
<p>These terms are governed by the laws of Ontario and the federal laws of Canada that apply there. Any dispute will be handled by the courts of Ontario, unless the law where you live gives you the right to bring it there.</p>

<h2>10. Contact</h2>
<p>{MAIL}</p>"""

support = f"""<h1>Support</h1><p class="meta">Help with Lemon Lyfe</p>
<div class="card"><b>Email us:</b> {MAIL}<br>Tell us what happened, what you expected, and your phone or browser. We usually reply within a few days.</div>
<h2>Common questions</h2>
<p><b>How do I learn to play?</b><br>Tap <b>Tutorial</b> on the main menu for a guided game, or <b>How to Play</b> for the rules.</p>
<p><b>How do I play with friends?</b><br>Start a <b>New Game</b>. Open games show up in <b>Join Game</b> for anyone to join. For a private game, choose <b>Invite only</b> under Advanced Settings and send your friends the invite code from the lobby.</p>
<p><b>How do I keep my games on a new phone?</b><br>Open <b>My Account</b> and tap <b>Sign in with Google</b>. Sign in with the same Google account on your new phone.</p>
<p><b>My nickname was rejected.</b><br>Nicknames must be 3–16 characters, include a letter, and can't contain bad words or be taken by another player. If you think a fair name was blocked by mistake, email us.</p>
<p><b>A night didn't run when the timer hit zero.</b><br>The server runs each night within about a minute. If a game seems stuck for longer, email us the time it happened.</p>
<p><b>How do I delete my account?</b><br>See <a href="/delete-account">how to delete your account</a>.</p>
<h2>Report a player</h2>
<p>Email {MAIL} with the player's crew or nickname, the game, and what happened.</p>"""

delete = f"""<h1>Delete your account</h1><p class="meta">Lemon Lyfe, by Derek Butcher</p>
<p>You can delete your Lemon Lyfe account and its data at any time, in the game or by email.</p>
<h2>In the game (fastest)</h2>
<ol><li>Open Lemon Lyfe and go to the main menu.</li><li>Tap <b>My Account</b>.</li><li>Open the sign-in box and tap <b>Delete my account…</b>, then <b>Delete my account</b>.</li></ol>
<p>Your account is deleted right away.</p>
<h2>By email</h2>
<p>If you can't open the game, email {MAIL} from the email address you signed in with, or include your nickname. Put "Delete my account" in the subject. We'll confirm, then delete your account within 30 days.</p>
<h2>What gets deleted</h2>
<table><tr><th>Deleted</th><th>Kept</th></tr>
<tr><td>Your player record and sign-in (including the Google name and email linked to it), nickname, lifetime stats and game history, access-code record, and your orders in every game.</td>
<td>In games still running, your crew stays on the board so the other players can finish, played by a computer and renamed "Former player". Those games, like all games, are deleted automatically 30 days after they end. Crash reports with no name or email may be kept for up to 90 days.</td></tr></table>"""

for slug,title,desc,body in [('privacy','Privacy policy','How Lemon Lyfe collects, uses and protects your information.',privacy),('terms','Terms of use','The terms for playing Lemon Lyfe.',terms),('support','Support','Help and contact for Lemon Lyfe.',support),('delete-account','Delete your account','How to delete your Lemon Lyfe account and data.',delete)]:
    open(f'{slug}.html','w').write(page(slug,title,desc,body))
print('written')
