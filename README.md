# Lemon Lyfe

Kid crews, lemonade stands and turf wars. A multiplayer, phone-first strategy game.

**Play:** https://dbutch88.github.io/lemon-lyfe/

- `index.html` is the whole game (built file; don't edit by hand).
- `src/sugar-corners.html` is the game source, `src/ll_backend.js` connects it to Firebase.
- Rebuild with `cd src && python3 build_standalone.py firebase_config.json`.

## Server (Firebase Cloud Functions)

`functions/` runs each game's night on Firebase instead of on a player's phone:

- `onOrders`: when a player sends orders and everyone is in, runs the night.
- `tick`: every minute, runs any game whose turn timer has run out.
- `onState`: tags each game with its next deadline so `tick` can find it.

The rules are not copied by hand: `src/make_engine.py` copies them out of `src/sugar-corners.html`
into `functions/engine_src.js`. Run it whenever the game rules change, then redeploy.
`cd functions && node test.js` plays a short game through the server code offline.

The site only hands nights to the server when `src/site_options.json` has `"serverNights": true`.

### Deploying (from Google Cloud Shell, nothing to install)

1. Open https://console.cloud.google.com, pick the lemon-lyfe project, and click the Cloud Shell icon (top right).
2. Paste:

```
git clone https://github.com/dbutch88/lemon-lyfe.git && cd lemon-lyfe
(cd functions && npm ci)
firebase login --no-localhost
firebase deploy --only functions,firestore:indexes --project lemon-lyfe
```

To update later: `cd lemon-lyfe && git pull && (cd functions && npm ci) && firebase deploy --only functions,firestore:indexes --project lemon-lyfe`
