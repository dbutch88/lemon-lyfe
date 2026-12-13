#!/bin/bash
# Deploys the server code (Cloud Functions). Run from Cloud Shell: cd ~/lemon-lyfe && git pull && bash deploy.sh
cd "$(dirname "$0")" && (cd functions && npm ci --silent) && firebase deploy --only functions,firestore:indexes --project lemon-lyfe 2>&1 | tail -20
echo "DEPLOY FINISHED"
