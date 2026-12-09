// End-to-end on the Firebase Emulator Suite: Firestore writes run the kit's deployed processQueue, which calls the
// fake Twilio API; the fake then calls the kit's statusCallback with signed webhooks, as Twilio does.
// Settings are in run.sh (.env.local, .secret.local), as `ext:export` would write them.
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT = "demo-kit";
const FT = `http://127.0.0.1:${process.env.FAKE_TWILIO_PORT || 12500}`;
const PREFIX = process.env.KIT_PREFIX || "ext-send-message";
const CALLBACK_URL = `http://localhost:5001/${PROJECT}/us-central1/${PREFIX}-statusCallback`;
if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const get = async (p) => (await fetch(`${FT}${p}`)).json();
async function waitFor(fn, what, ms = 25000) {
  const end = Date.now() + ms;
  let last;
  do {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 250));
  } while (Date.now() < end);
  throw new Error(`timed out waiting for ${what}`);
}
const docWhere = (ref, pred) => waitFor(async () => {
  const s = await ref.get();
  return s.exists && pred(s.data()) ? s.data() : null;
}, `${ref.path} to match`);

beforeEach(async () => { await fetch(`${FT}/__calls`, { method: "DELETE" }); });

test("deployed under the extension's names (codebase prefix)", async () => {
  const text = await (await fetch("http://127.0.0.1:5001/backends")).text();
  expect(text).toContain(`${PREFIX}-processQueue`);
  expect(text).toContain(`${PREFIX}-statusCallback`);
  expect(text).toContain("us-central1");
});

test("a new document is sent, marked SUCCESS, then 'delivered' by the signed status webhook", async () => {
  const ref = await db.collection("messages").add({ to: "+15557654321", body: "Hello from the kit" });
  const sent = await docWhere(ref, (d) => d.delivery && d.delivery.state === "SUCCESS");
  expect(sent.delivery.info.messageSid).toMatch(/^SM[0-9a-f]{32}$/);
  expect(sent.delivery.errorCode).toBe("");
  expect(sent.delivery.leaseExpireTime).toBeNull();
  expect(sent.delivery.startTime.toMillis()).toBeLessThanOrEqual(sent.delivery.endTime.toMillis());

  const [call] = await get("/__calls");
  expect(call.authOk).toBe(true);
  expect(call.form).toEqual({ To: "+15557654321", From: "+15550001111", Body: "Hello from the kit", StatusCallback: CALLBACK_URL });
  expect(call.userAgent).toMatch(/twilio-send-message-kit\//);

  const done = await docWhere(ref, (d) => d.delivery.info.status === "delivered");
  expect(done.delivery.state).toBe("SUCCESS");
  // All three callbacks (sent, delivered, a late sent) accepted with TwiML; the late one did not overwrite.
  const cbs = await waitFor(async () => {
    const l = await get("/__callbacks");
    return l.length === 3 && l.every((c) => c.status !== null) ? l : null;
  }, "3 callbacks");
  expect(cbs.map((c) => c.status)).toEqual([200, 200, 200]);
  expect(cbs[0].body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response/>');
  await new Promise((r) => setTimeout(r, 500));
  expect((await ref.get()).get("delivery.info.status")).toBe("delivered");
});

test("document `from` and mediaUrl are passed through", async () => {
  const ref = await db.collection("messages").add({
    to: "whatsapp:+15557654321", from: "whatsapp:+15559990000", body: "pic", mediaUrl: ["https://example.com/a.png", "https://example.com/b.png"],
  });
  const d = await docWhere(ref, (x) => x.delivery && x.delivery.state === "SUCCESS");
  expect(d.delivery.info.numMedia).toBe("2");
  const [call] = await get("/__calls");
  expect(call.form.From).toBe("whatsapp:+15559990000");
  expect(call.form.MediaUrl).toEqual(["https://example.com/a.png", "https://example.com/b.png"]);
});

test("Twilio rejects the number: ERROR with Twilio's code and message", async () => {
  const ref = await db.collection("messages").add({ to: "+15005550001", body: "x" });
  const d = await docWhere(ref, (x) => x.delivery && x.delivery.state === "ERROR");
  expect(d.delivery.errorCode).toBe("21211");
  expect(d.delivery.errorMessage).toBe("The 'To' number +15005550001 is not a valid phone number. https://www.twilio.com/docs/errors/21211");
});

test("a status webhook with a wrong signature is refused (403) and changes nothing", async () => {
  const ref = await db.collection("messages").add({ to: "+15557654321", body: "y" });
  const d = await docWhere(ref, (x) => x.delivery && x.delivery.info && x.delivery.info.status === "delivered");
  const r = await (await fetch(`${FT}/__forge`, {
    method: "POST",
    body: JSON.stringify({ url: CALLBACK_URL, params: { MessageSid: d.delivery.info.messageSid, MessageStatus: "failed" } }),
  })).json();
  expect(r.status).toBe(403);
  expect((await ref.get()).get("delivery.info.status")).toBe("delivered");
});

test("other collections don't trigger the kit", async () => {
  await db.collection("notes").add({ to: "+15557654321", body: "no" });
  await new Promise((r) => setTimeout(r, 2500));
  expect(await get("/__calls")).toEqual([]);
});
