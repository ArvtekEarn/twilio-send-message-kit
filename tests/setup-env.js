// Each test file starts from the extension's settings as `ext:export` writes them.
const { SID, TOKEN } = require("./helpers");
for (const k of Object.keys(process.env)) {
  if (/^(TWILIO_|LOCATION$|FUNCTION_DEFAULT_REGION$|MESSAGE_COLLECTION$|STATUS_CALLBACK_URL$|K_SERVICE$|FUNCTION_TARGET$|FUNCTION_NAME$|FUNCTIONS_EMULATOR$|IS_FIREBASE_CLI$|HTTP_TUNNEL$|PROJECT_ID$)/.test(k)) delete process.env[k];
}
Object.assign(process.env, {
  GCLOUD_PROJECT: "demo-kit",
  LOCATION: "europe-west1",
  TWILIO_ACCOUNT_SID: SID,
  TWILIO_AUTH_TOKEN: TOKEN,
  TWILIO_PHONE_NUMBER: "+15550001111",
  MESSAGE_COLLECTION: "messages",
});
