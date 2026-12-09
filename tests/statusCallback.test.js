const twilio = require("twilio");
const { TOKEN, fakeFirestore, fakeDoc, fakeRes, fakeReq } = require("./helpers");

let mockDb;
jest.mock("firebase-admin/firestore", () => ({ ...jest.requireActual("firebase-admin/firestore"), getFirestore: () => mockDb }));
jest.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: jest.fn() }));

const logger = require("firebase-functions/logger");
const { handleStatusCallback } = require("../src/statusCallback");

const URL = "https://europe-west1-demo-kit.cloudfunctions.net/ext-send-message-statusCallback";
const MSID = "SM" + "d".repeat(32);
const TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response/>';
// Signed by Twilio's own SDK, the way Twilio signs its webhooks.
const sign = (params, url = URL, token = TOKEN) => twilio.getExpectedTwilioSignature(token, url, params);
const call = async (params, headers) => {
  const res = fakeRes();
  await handleStatusCallback(fakeReq(params, headers), res);
  return res;
};
let logs;

beforeEach(() => {
  mockDb = fakeFirestore();
  logs = [];
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    jest.spyOn(logger, level).mockImplementation((...a) => logs.push([level, a]));
  }
  process.env.K_SERVICE = "ext-send-message-statusCallback";
  process.env.FUNCTION_TARGET = "statusCallback";
  delete process.env.STATUS_CALLBACK_URL;
});
afterEach(() => jest.restoreAllMocks());

const params = (over = {}) => ({ MessageSid: MSID, MessageStatus: "delivered", AccountSid: process.env.TWILIO_ACCOUNT_SID, ...over });

test("no signature header: 400", async () => {
  const res = await call(params());
  expect(res.statusCode).toBe(400);
  expect(res.body).toMatch(/X-Twilio-Signature header does not exist/);
});

test("wrong signature: 403", async () => {
  const res = await call(params(), { "X-Twilio-Signature": sign(params(), URL, "0".repeat(32)) });
  expect(res.statusCode).toBe(403);
  expect(res.body).toBe("Twilio Request Validation Failed");
});

test("signature for another URL (another function or project): 403", async () => {
  const p = params();
  const res = await call(p, { "X-Twilio-Signature": sign(p, URL.replace("demo-kit", "other-project")) });
  expect(res.statusCode).toBe(403);
});

test("tampered body: 403", async () => {
  const p = params();
  const res = await call({ ...p, MessageStatus: "failed" }, { "X-Twilio-Signature": sign(p) });
  expect(res.statusCode).toBe(403);
});

test("kit fix: a non-form body is rejected (403), not a crash", async () => {
  const res = await call(undefined, { "X-Twilio-Signature": "abc" });
  expect(res.statusCode).toBe(403);
});

test("signed but no MessageSid: 400", async () => {
  const p = { MessageStatus: "sent" };
  const res = await call(p, { "X-Twilio-Signature": sign(p) });
  expect(res.statusCode).toBe(400);
  expect(res.body).toBe("Webhook error - No MessageSid found.");
});

test("valid: delivery.info.status updated, empty TwiML response", async () => {
  mockDb.docs.push(fakeDoc("messages/m1", { delivery: { info: { messageSid: MSID, status: "sent" } } }));
  const p = params();
  const res = await call(p, { "X-Twilio-Signature": sign(p) });
  expect(res.statusCode).toBe(200);
  expect(res.headers["content-type"]).toBe("text/xml");
  expect(res.body).toBe(TWIML);
  expect(mockDb.updates).toEqual([{ path: "messages/m1", args: ["delivery.info.status", "delivered"] }]);
  expect(mockDb.collection).toHaveBeenCalledWith("messages");
});

test.each(["delivered", "undelivered", "failed"])("terminal status %s is never overwritten (late 'sent' callback)", async (s) => {
  mockDb.docs.push(fakeDoc("messages/m1", { delivery: { info: { messageSid: MSID, status: s } } }));
  const p = params({ MessageStatus: "sent" });
  const res = await call(p, { "X-Twilio-Signature": sign(p) });
  expect(res.body).toBe(TWIML);
  expect(mockDb.updates).toHaveLength(0);
});

test("unknown MessageSid: logged, 200 TwiML (Twilio stops retrying)", async () => {
  const p = params();
  const res = await call(p, { "X-Twilio-Signature": sign(p) });
  expect(res.statusCode).toBe(200);
  expect(logs.some(([l, a]) => l === "error" && /Could not find document/.test(a[0]))).toBe(true);
});

test("custom MESSAGE_COLLECTION is searched", async () => {
  process.env.MESSAGE_COLLECTION = "tenants/t1/sms";
  try {
    mockDb.docs.push(fakeDoc("tenants/t1/sms/m9", { delivery: { info: { messageSid: MSID, status: "queued" } } }, "tenants/t1/sms"));
    const p = params();
    await call(p, { "X-Twilio-Signature": sign(p) });
    expect(mockDb.updates).toEqual([{ path: "tenants/t1/sms/m9", args: ["delivery.info.status", "delivered"] }]);
  } finally {
    process.env.MESSAGE_COLLECTION = "messages";
  }
});

test("STATUS_CALLBACK_URL: signatures are checked against that URL", async () => {
  process.env.STATUS_CALLBACK_URL = "https://sms.example.com/status";
  const p = params();
  expect((await call(p, { "X-Twilio-Signature": sign(p, "https://sms.example.com/status") })).statusCode).toBe(200);
  expect((await call(p, { "X-Twilio-Signature": sign(p) })).statusCode).toBe(403);
});

test("Firestore failure: one-line log, still answers TwiML", async () => {
  mockDb.failQuery = Object.assign(new Error("14 UNAVAILABLE"), { code: 14 });
  const p = params();
  const res = await call(p, { "X-Twilio-Signature": sign(p) });
  expect(res.body).toBe(TWIML);
  expect(logs.find(([l]) => l === "error")[1]).toEqual([`Status update failed for message ${MSID}: Error: 14 UNAVAILABLE (code 14)`]);
});
