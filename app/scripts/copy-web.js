// Copies the built game (build/game.html, made by src/build_standalone.py) into www/, which Capacitor packages into the app.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', '..', 'build', 'game.html'), out = path.join(__dirname, '..', 'www');
fs.mkdirSync(out, { recursive: true });
let html = fs.readFileSync(src, 'utf8');
// Inside the app there is no website to check for a newer copy; app updates come through the store.
html = html.replace("if(/[?&]mock/.test(location.search)||location.protocol==='file:')return;", "if(true)return;");
// Let Android keep the game below the phone's status bar (time, battery) instead of drawing under it.
html = html.replace(',viewport-fit=cover', '');
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log('copied game into www/ (' + Math.round(html.length / 1024) + ' KB)');
