#!/usr/bin/env bash
# Integration tests with no Twilio account: Firebase Emulator Suite (firestore, functions) running the kit as a
# codebase with the extension's prefix, and integration/fake-twilio.js as the Twilio API (it also calls the status
# webhook back, signed). Needs: Node 24 (22 works), Java 21 (Firestore emulator), firebase-tools (npx, no login:
# demo-* project ids never reach Google).
set -euo pipefail
cd "$(dirname "$0")/.."
KIT=$PWD
PORT=${FAKE_TWILIO_PORT:-12500}
export FAKE_TWILIO_PORT=$PORT
export FAKE_TWILIO_SID="AC$(printf 'a%.0s' {1..32})"
export FAKE_TWILIO_TOKEN="test$(printf '0%.0s' {1..28})"
FIREBASE=${FIREBASE:-"npx -y firebase-tools@latest"}
node integration/fake-twilio.js $PORT >/tmp/fake-twilio.log 2>&1 &
FT_PID=$!
sleep 1
cleanup() { kill $FT_PID 2>/dev/null || true; rm -f "$KIT/.env.local" "$KIT/.secret.local"; }
trap cleanup EXIT
# The instance's settings as `firebase ext:export --mode functions` writes them, plus the kit's test-only
# TWILIO_API_BASE_URL. The Auth Token is a secret: the emulator reads secrets from .secret.local.
cat > "$KIT/.env.local" <<ENV
LOCATION=us-central1
TWILIO_ACCOUNT_SID=$FAKE_TWILIO_SID
TWILIO_PHONE_NUMBER=+15550001111
TWILIO_MESSAGING_SERVICE_SID=
MESSAGE_COLLECTION=messages
TWILIO_API_BASE_URL=http://127.0.0.1:$PORT
ENV
echo "TWILIO_AUTH_TOKEN=$FAKE_TWILIO_TOKEN" > "$KIT/.secret.local"
cd integration
# KIT_PREFIX=ext-<other-instance-id> checks a renamed extension instance (the statusCallback URL follows the prefix).
export KIT_PREFIX=${KIT_PREFIX:-ext-send-message}
CONFIG=firebase.json
if [ "$KIT_PREFIX" != "ext-send-message" ]; then
  CONFIG=firebase.renamed.json
  sed "s/\"prefix\": \"ext-send-message\"/\"prefix\": \"$KIT_PREFIX\"/" firebase.json > "$CONFIG"
  trap 'cleanup; rm -f "$KIT/integration/firebase.renamed.json"' EXIT
fi
$FIREBASE emulators:exec --config "$CONFIG" --project demo-kit --only firestore,functions \
  "npx jest -c jest.config.js $*"
