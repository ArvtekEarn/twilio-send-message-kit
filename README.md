# twilio-send-message-kit: replacement for the archived Firebase Twilio extension (Send Messages with Twilio)

[![ci](https://github.com/ArvtekEarn/twilio-send-message-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/ArvtekEarn/twilio-send-message-kit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/twilio-send-message-kit)](https://www.npmjs.com/package/twilio-send-message-kit)

The `twilio/send-message` Firebase Extension is archived, still declares the decommissioned Node.js 18 runtime, and
Firebase Extensions shut down on 31 March 2027. This kit is a drop-in alternative: same Firestore documents, same
function names, Node 24.

A maintained replacement for the **Send Messages with Twilio** Firebase Extension (`twilio/send-message`), shipped as
ordinary Cloud Functions you deploy from your own repo. Same settings, same function names, same Firestore documents:
add a document with `to` and `body` to a collection and it goes out as an SMS or WhatsApp message through Twilio, with
its delivery status written back by Twilio's status webhook.

Why it exists:
- Twilio **archived** the extension's repository on 20 Jan 2026
  ([twilio-labs/twilio-firebase-extensions](https://github.com/twilio-labs/twilio-firebase-extensions)); no more fixes.
- The extension declares the **Node.js 18** runtime, which Cloud Functions decommissioned on 31 Oct 2025
  ([runtime schedule](https://cloud.google.com/functions/docs/runtime-support)), so installing or reconfiguring it
  is expected to fail, as it does for other extensions still on Node 18.
- "Firebase Extensions will shut down on March 31, 2027", and extensions.dev says of this one: "No publisher authored
  function kit replacement for this extension is available."

What's different from the extension 0.3.4:
- Node 24, firebase-functions 7, firebase-admin 14, twilio 6 (was 3). `npm audit --omit=dev`: 0 vulnerabilities.
- The Auth Token stays in Secret Manager; the migration reuses the extension's own secret.
- Errors are logged as one line and never as objects (an HTTP error object carries the request's `Authorization`
  header, i.e. your Account Sid and Auth Token in base64). A test checks that nothing logged contains the token.
- A network error or timeout no longer leaves the document stuck in `PROCESSING`: it ends in `ERROR`.
- `mediaUrls` (the field name in the extension's README) works as well as `mediaUrl` (the name its code read, so
  media were silently dropped for anyone following the README).
- Full list: [CHANGELOG.md](CHANGELOG.md).

> Status: 0.1.0 [on npm](https://www.npmjs.com/package/twilio-send-message-kit). Unit, smoke and emulator end-to-end
> tests pass (see [Tests](#tests)); not yet run against a real Twilio account or a real extension export by us: try it
> on a staging project first.

## Migrate from the extension in 10 minutes

You need firebase-tools ≥ 15.38 and the project on the Blaze plan (it already is if the extension runs). The steps
assume the default instance id `send-message`; use yours if you renamed it (`firebase ext:list`), in the commands and
in the prefix (`ext-<instance-id>`).

**The trick:** the codebase gets the prefix `ext-send-message`, so the two functions get exactly the extension's names
(`ext-send-message-processQueue`, `ext-send-message-statusCallback`), and the status webhook keeps its URL. Because the
names are the same, the extension must be uninstalled before the kit deploys (step 4): plan a gap of 2–5 minutes.

1. **Export the extension's config** into a new codebase folder:
   ```
   firebase experiments:enable extMigrationFeatures
   firebase ext:export --mode functions --instance send-message --outputDir twilio-sms
   ```
   **Answer Yes** to "Automatically migrate 1 Secrets from Extensions to Kits?": it hands the Auth Token's secret over
   to Cloud Functions. Without it, step 4 deletes the secret with the extension.
   You get `twilio-sms/.env.<project-id>` with `TWILIO_ACCOUNT_SID`, `TWILIO_PHONE_NUMBER`,
   `TWILIO_MESSAGING_SERVICE_SID`, `MESSAGE_COLLECTION`, `LOCATION` and
   `FIREBASE_SECRET_REF_TWILIO_AUTH_TOKEN=projects/…/secrets/ext-send-message-TWILIO_AUTH_TOKEN/versions/…`
   (a pointer to the secret, not the token). The kit reads exactly these names. Keep a copy of this file.

2. **Add the kit as a codebase.** In `twilio-sms/`:
   ```json
   {
     "name": "twilio-sms",
     "private": true,
     "main": "index.js",
     "engines": { "node": "24" },
     "dependencies": { "twilio-send-message-kit": "^0.1.0" }
   }
   ```
   `index.js`:
   ```js
   module.exports = require('twilio-send-message-kit');
   ```
   Then `cd twilio-sms && npm install`.

3. **Register it in `firebase.json`** next to your existing functions:
   ```json
   "functions": [
     { "source": "functions", "codebase": "default" },
     { "source": "twilio-sms", "codebase": "twilio-sms", "prefix": "ext-send-message" }
   ]
   ```

4. **Swap:** uninstall the extension, then deploy the kit right after.
   ```
   firebase ext:uninstall send-message
   firebase deploy --only functions:twilio-sms
   ```
   The deploy binds the exported secret to both functions and gives them access to it.

5. **Check** (2 minutes): add a document `{ to: "<your phone>", body: "kit test" }` to the collection; within seconds
   it gets `delivery.state: "SUCCESS"`, then `delivery.info.status: "delivered"`.
   `firebase functions:log --only ext-send-message-processQueue` shows the run.

**During the gap** (between uninstall and the end of the deploy): documents added in that window are not sent, and
status webhooks for messages still in flight are lost (their `delivery.info.status` stays at `queued` or `sent`). To
send a missed document, update it with `{ "delivery.state": "PENDING" }`: the kit picks it up.

**Rotating the Auth Token later.** The export pins a version of the secret. Add the new token with
`firebase functions:secrets:set ext-send-message-TWILIO_AUTH_TOKEN`, update the version at the end of the
`FIREBASE_SECRET_REF_…` line (or remove `/versions/…` to always use the latest), and deploy.

**Rollback.** The kit changes nothing in your data: documents keep the same fields. To undo:
- go back to the previous kit version (`npm install twilio-send-message-kit@<version>`, deploy), or
- delete the kit's functions and reinstall the extension with the values you kept:
  ```
  firebase functions:delete --force ext-send-message-processQueue ext-send-message-statusCallback
  firebase ext:install twilio/send-message
  ```
  Expect this reinstall to fail while the extension declares Node.js 18, and extensions can't be installed at all
  after 31 Mar 2027. That is the reason to move; test the kit on a staging project first.

### Stay on the extension, or move?

| | Leave the extension as is | Move to this kit |
|---|---|---|
| Today | Runs if it was installed before Node 18 was retired; reinstalling or reconfiguring is expected to fail | Deploys on Node 24 |
| After 31 Mar 2027 | Keeps running, but you "lose all ability to update, reconfigure, or uninstall" it ([FAQ](https://firebase.google.com/docs/extensions/faq-and-troubleshooting)) | Edit `.env`, redeploy |
| Change the sender, the collection, rotate the token | Blocked by the runtime today, impossible after 31 Mar 2027 | Edit `.env` / the secret, redeploy |
| Fixes | None: repository archived Jan 2026 | Maintained here |
| Work | None now; a forced migration later | ~10 minutes now |

## Alternatives to the Send Messages with Twilio extension

The extension (`twilio/send-message`, repo `twilio-labs/twilio-firebase-extensions`) has no official successor: Twilio
archived it and extensions.dev lists no publisher function kit. The options, as of Dec 2026:

| Option | Your app changes? | Work | Trade-off |
|---|---|---|---|
| Keep the installed extension | No | None now | Node 18 runtime: reinstall/reconfigure expected to fail; frozen after 31 Mar 2027; no fixes |
| **This kit** | No: same documents, same function names, same status webhook URL | ~10 minutes ([above](#migrate-from-the-extension-in-10-minutes)) | Community-maintained fork |
| Fork the extension yourself | No, if you keep the document format | Days: [Google's publisher guide](https://firebase.google.com/docs/extensions/publishers/migrate) (2nd gen triggers, params, secrets) | You maintain it; this kit is that work, done and tested |
| Call Twilio from your own Cloud Function | Maybe | Hours: a Firestore trigger + the `twilio` SDK + a status webhook with signature check | You rebuild retries, status tracking and secret handling |

Disclosure: this README belongs to the kit.

## Settings

Same names and defaults as the extension, read from the codebase's `.env`; the token from Secret Manager.
Details and the document format: [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

| Variable | Default | Meaning |
|---|---|---|
| `TWILIO_ACCOUNT_SID` | (required) | `AC…` |
| `TWILIO_AUTH_TOKEN` | (required, secret) | Via `FIREBASE_SECRET_REF_TWILIO_AUTH_TOKEN` (export) or a secret named `TWILIO_AUTH_TOKEN` |
| `TWILIO_PHONE_NUMBER` | (empty) | Default sender, E.164 |
| `TWILIO_MESSAGING_SERVICE_SID` | (empty) | Default Messaging Service `MG…`, preferred over the phone number |
| `MESSAGE_COLLECTION` | `messages` | Collection whose new documents are sent |
| `LOCATION` / `FUNCTION_DEFAULT_REGION` | `us-central1` | Region of both functions |
| `STATUS_CALLBACK_URL` | (computed) | Kit only, optional: the public URL of `statusCallback` if you front it with another domain |

**Fresh install** (no extension to migrate): put the settings in `twilio-sms/.env`, run
`firebase functions:secrets:set TWILIO_AUTH_TOKEN`, and deploy (without the `prefix` if you don't need the old
names; the status webhook URL follows the deployed name).

## Tests

```
npm test                  # 46 unit tests (the extension had none), incl. the real twilio SDK against a local server
npm run smoke             # what the Firebase CLI sees before a deploy (2 functions, triggers, region, secret)
npm run test:integration  # 6 end-to-end tests on the Firebase Emulator Suite, no Twilio account
KIT_PREFIX=ext-sms-alerts npm run test:integration   # same, for a renamed instance
```
The integration run starts the Firestore and Functions emulators with the kit deployed under the extension's names,
and `integration/fake-twilio.js` as the Twilio API: same endpoint, Basic auth, JSON and error format (code 21211 for
an invalid number), and it calls the kit's status webhook back with `sent`, `delivered` and a late `sent`, signed with
the Auth Token by Twilio's own SDK. A forged signature is refused. Needs Java 21 for the Firestore emulator.
Not covered without a real account: Twilio-side rules (trial accounts, WhatsApp templates, carrier filtering).

## Licence

Apache-2.0, as the original. See [NOTICE](NOTICE). Not affiliated with or endorsed by Twilio Inc. or Google.

---

**Other Firebase exit kits** (maintained replacements for third-party Firebase Extensions left without a successor):
[firestore-stripe-payments-kit](https://github.com/ArvtekEarn/firestore-stripe-payments-kit) (Run Payments with Stripe),
[mailchimp-firebase-sync-kit](https://github.com/ArvtekEarn/mailchimp-firebase-sync-kit) (Manage Marketing with Mailchimp).
Full list: [Firebase exit kits](https://arvtekearn.github.io/firestore-stripe-payments-kit/firebase-exit-kits/).
