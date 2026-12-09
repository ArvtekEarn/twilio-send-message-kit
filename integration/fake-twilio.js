// A fake Twilio Messages API for the integration tests: POST /2010-04-01/Accounts/<sid>/Messages.json with Basic
// auth, Twilio's JSON (snake_case, RFC 2822 dates) and error format. Like Twilio, it then calls the message's
// StatusCallback with "sent" and "delivered", signed with the Auth Token (X-Twilio-Signature, by the official SDK).
// Test hooks: GET/DELETE /__calls (API requests received), GET /__callbacks (callbacks sent and the kit's answers),
// POST /__forge (send a callback with a wrong signature).
// To "+15005550001" fails with Twilio's 21211, like Twilio's magic test numbers.
const http = require("http");
const crypto = require("crypto");
const twilio = require("twilio");

const port = Number(process.argv[2] || process.env.FAKE_TWILIO_PORT || 12500);
const SID = process.env.FAKE_TWILIO_SID;
const TOKEN = process.env.FAKE_TWILIO_TOKEN;
let calls = [];
let callbacks = [];

const rfc2822 = (d) => d.toUTCString().replace("GMT", "+0000");

async function callback(url, params, token = TOKEN) {
  const signature = twilio.getExpectedTwilioSignature(token, url, params);
  const entry = { url, params, status: null, body: null };
  callbacks.push(entry);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
      body: new URLSearchParams(params).toString(),
    });
    entry.status = res.status;
    entry.body = await res.text();
  } catch (e) {
    entry.status = `fetch failed: ${e.message}`;
  }
  return entry;
}

function json(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

http
  .createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      if (req.url === "/__calls") {
        if (req.method === "DELETE") (calls = []), (callbacks = []);
        return json(res, 200, calls);
      }
      if (req.url === "/__callbacks") return json(res, 200, callbacks);
      if (req.url === "/__forge") {
        const { url, params } = JSON.parse(raw);
        return json(res, 200, await callback(url, params, "0".repeat(32)));
      }
      const m = req.url.match(/^\/2010-04-01\/Accounts\/(AC[0-9a-f]{32})\/Messages\.json$/);
      if (!m || req.method !== "POST") return json(res, 404, { code: 20404, message: "The requested resource was not found", more_info: "https://www.twilio.com/docs/errors/20404", status: 404 });
      const form = new URLSearchParams(raw);
      const auth = Buffer.from(String(req.headers.authorization || "").replace(/^Basic /, ""), "base64").toString();
      calls.push({ path: req.url, form: Object.fromEntries([...new Set(form.keys())].map((k) => [k, form.getAll(k).length > 1 ? form.getAll(k) : form.get(k)])), authOk: auth === `${SID}:${TOKEN}`, userAgent: req.headers["user-agent"] });
      if (m[1] !== SID || auth !== `${SID}:${TOKEN}`) {
        return json(res, 401, { code: 20003, message: "Authenticate", more_info: "https://www.twilio.com/docs/errors/20003", status: 401 });
      }
      const to = form.get("To");
      if (to === "+15005550001") {
        return json(res, 400, { code: 21211, message: `The 'To' number ${to} is not a valid phone number.`, more_info: "https://www.twilio.com/docs/errors/21211", status: 400 });
      }
      const now = new Date();
      const from = form.get("From") || "";
      const msg = {
        sid: "SM" + crypto.randomBytes(16).toString("hex"),
        account_sid: SID,
        to,
        from: from.startsWith("MG") ? null : from,
        messaging_service_sid: from.startsWith("MG") ? from : form.get("MessagingServiceSid"),
        body: form.get("Body"),
        status: "queued",
        num_segments: "1",
        num_media: String(form.getAll("MediaUrl").length),
        date_created: rfc2822(now),
        date_updated: rfc2822(now),
        date_sent: null,
        direction: "outbound-api",
        api_version: "2010-04-01",
        uri: `/2010-04-01/Accounts/${SID}/Messages/X.json`,
      };
      json(res, 201, msg);
      const cb = form.get("StatusCallback");
      if (cb) {
        setTimeout(async () => {
          const base = { AccountSid: SID, MessageSid: msg.sid, SmsSid: msg.sid, To: to, From: from, ApiVersion: "2010-04-01" };
          await callback(cb, { ...base, MessageStatus: "sent", SmsStatus: "sent" });
          await callback(cb, { ...base, MessageStatus: "delivered", SmsStatus: "delivered" });
          // A late "sent" after "delivered" (Twilio doesn't guarantee order): must not overwrite the final status.
          await callback(cb, { ...base, MessageStatus: "sent", SmsStatus: "sent" });
        }, 1500);
      }
    });
  })
  .listen(port, "127.0.0.1", () => console.log(`fake twilio on ${port}`));
