# Settings

The kit reads the extension's settings from the codebase's `.env` (what `firebase ext:export --mode functions` writes),
with the same names and defaults as `extension.yaml` (kept in this folder).

| Variable | Default | Meaning |
|---|---|---|
| `TWILIO_ACCOUNT_SID` | (required) | `AC…` (Twilio console) |
| `TWILIO_AUTH_TOKEN` | (required, **secret**) | Secret Manager. Bound from `FIREBASE_SECRET_REF_TWILIO_AUTH_TOKEN` (the export writes it, pointing to the extension's secret) or a secret named `TWILIO_AUTH_TOKEN` (`firebase functions:secrets:set TWILIO_AUTH_TOKEN`). Never in the `.env` in clear |
| `TWILIO_PHONE_NUMBER` | (empty) | Default sender, E.164 (`+15551231234`) |
| `TWILIO_MESSAGING_SERVICE_SID` | (empty) | Default Messaging Service `MG…`; preferred over the phone number |
| `MESSAGE_COLLECTION` | `messages` | Collection (or sub-collection path `a/b/c`) whose new documents are sent |
| `LOCATION` / `FUNCTION_DEFAULT_REGION` | `us-central1` | Region of both functions |
| `STATUS_CALLBACK_URL` | (computed) | Kit only, optional: public URL of `statusCallback` if not `https://<region>-<project>.cloudfunctions.net/<prefix>-statusCallback` (custom domain, proxy) |

The sender for each message: the document's `from`, else the Messaging Service, else the phone number.

## The message document

```js
await getFirestore().collection("messages").add({
  to: "+15551234567",            // or "whatsapp:+15551234567"
  body: "Hello from Firebase!",
  from: "+15557654321",          // optional, overrides the settings
  mediaUrl: ["https://…/a.png"], // optional (`mediaUrls` is accepted too)
});
```

The kit then writes, as the extension did:

| Field | Value |
|---|---|
| `delivery.state` | `PENDING` → `PROCESSING` (60 s lease) → `SUCCESS` or `ERROR` |
| `delivery.startTime`, `delivery.endTime` | Server timestamps |
| `delivery.info` | `messageSid`, `status`, `dateCreated`, `dateSent`, `dateUpdated`, `messagingServiceSid`, `numMedia`, `numSegments` |
| `delivery.info.status` | Updated by Twilio's status webhooks (`sent`, `delivered`, `undelivered`, `failed`, …); a final status is never overwritten by a late one |
| `delivery.errorCode`, `delivery.errorMessage` | Twilio's error code and message + "more info" link (e.g. `21211`) |

The extension's own docs: [EXTENSION-README.md](EXTENSION-README.md), [EXTENSION-POSTINSTALL.md](EXTENSION-POSTINSTALL.md).
