# Changelog

## 0.1.0 (unreleased)

First version of the kit, from the "Send Messages with Twilio" extension 0.3.4 (twilio-labs/twilio-firebase-extensions,
archived 20 Jan 2026).

- Node.js 24, firebase-functions 7.4 (1st-gen API, same function types as the extension), firebase-admin 14.6,
  twilio 6.4 (was 3.x). `npm audit --omit=dev`: 0 vulnerabilities.
- Same settings (environment variables from `firebase ext:export --mode functions`), same two functions, same
  Firestore document format and `delivery` fields.
- The Auth Token stays in Secret Manager: the export's `FIREBASE_SECRET_REF_TWILIO_AUTH_TOKEN` binds the extension's
  own secret.
- The status callback URL follows the deployed function name (any instance id), or `STATUS_CALLBACK_URL`.
- Fix: an error without a code (network failure, timeout) crashed the error handler and left the document in
  `PROCESSING`; it now ends in `ERROR` with the message.
- Fix: `mediaUrls` (the name in the extension's README) is accepted as well as `mediaUrl` (the name its code read).
- Fix: an expired lease writes `delivery.errorMessage` as well as the top-level `errorMessage` the extension wrote.
- Fix: a status webhook without a form body is refused (403) instead of throwing.
- Errors are logged as one line (`name: message (code)`), never as objects, so no request headers (which carry the
  Account Sid and Auth Token) can reach Cloud Logging.
- Tests: 46 unit tests (the extension had none), a deploy smoke test, 6 end-to-end tests on the Emulator Suite with a
  fake Twilio API that sends signed status webhooks.
