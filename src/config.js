// Same environment variable names as the extension's params (what `firebase ext:export --mode functions` writes
// to the .env). TWILIO_AUTH_TOKEN was a `secret` param: the export writes
// FIREBASE_SECRET_REF_TWILIO_AUTH_TOKEN=<the extension's secret>, and the CLI binds it to the TWILIO_AUTH_TOKEN
// secret the functions declare (see index.js). Read lazily: secrets are not in the environment while the CLI
// analyses the code before a deploy.
function firebaseProjectId(env) {
  if (env.GCLOUD_PROJECT) return env.GCLOUD_PROJECT;
  try {
    return JSON.parse(env.FIREBASE_CONFIG || "{}").projectId;
  } catch (e) {
    return undefined;
  }
}

function load(env = process.env) {
  return {
    twilio: {
      accountSid: env.TWILIO_ACCOUNT_SID,
      authToken: env.TWILIO_AUTH_TOKEN,
      phoneNumber: env.TWILIO_PHONE_NUMBER || undefined,
      messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID || undefined,
    },
    // Kit change: newer exports name the region FUNCTION_DEFAULT_REGION.
    location: env.LOCATION || env.FUNCTION_DEFAULT_REGION || "us-central1",
    // Kit change: the extension runtime set PROJECT_ID; a plain function has GCLOUD_PROJECT / FIREBASE_CONFIG.
    projectId: env.PROJECT_ID || firebaseProjectId(env),
    messageCollection: env.MESSAGE_COLLECTION || "messages",
    // Kit additions (optional): the full public URL of statusCallback (custom domain, proxy, tunnel), and, for
    // tests only, another Twilio API host.
    statusCallbackUrl: env.STATUS_CALLBACK_URL || undefined,
    apiBaseUrl: env.TWILIO_API_BASE_URL || undefined,
  };
}

module.exports = { load };
