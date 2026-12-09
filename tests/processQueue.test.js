const { SID, TOKEN, MG, fakeFirestore, change } = require("./helpers");

let mockDb;
jest.mock("firebase-admin/firestore", () => {
  const actual = jest.requireActual("firebase-admin/firestore");
  return { ...actual, getFirestore: () => mockDb };
});
jest.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: jest.fn() }));

const logger = require("firebase-functions/logger");
const { Timestamp, FieldValue } = require("firebase-admin/firestore");
const { processWrite, handleWrite, LEASE_MS } = require("../src/processQueue");
const { load } = require("../src/config");
const utils = require("../src/utils");

const PATH = "messages/m1";
let logs;
let created;
let createImpl;
const client = { messages: { create: (p) => ((created = p), createImpl(p)) } };
const twilioMessage = (over = {}) => ({
  sid: "SM" + "c".repeat(32),
  status: "queued",
  dateCreated: new Date("2026-12-09T18:00:00Z"),
  dateSent: null,
  dateUpdated: new Date("2026-12-09T18:00:01Z"),
  messagingServiceSid: null,
  numMedia: "0",
  numSegments: "1",
  ...over,
});
const run = (before, after, config = load()) => processWrite(change(PATH, before, after), () => client, config);
const pending = (extra = {}) => ({ to: "+15557654321", body: "Hello", delivery: { state: "PENDING" }, ...extra });
const lastUpdate = () => mockDb.updates[mockDb.updates.length - 1].args[0];

beforeEach(() => {
  mockDb = fakeFirestore();
  created = undefined;
  createImpl = async () => twilioMessage();
  logs = [];
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    jest.spyOn(logger, level).mockImplementation((...a) => logs.push([level, a]));
  }
  delete process.env.STATUS_CALLBACK_URL;
  process.env.K_SERVICE = "ext-send-message-processQueue";
  process.env.FUNCTION_TARGET = "processQueue";
  utils._reset();
});
afterEach(() => jest.restoreAllMocks());

describe("processWrite state machine (as in the extension)", () => {
  test("delete: nothing happens", async () => {
    await run({ to: "x" }, undefined);
    expect(mockDb.updates).toHaveLength(0);
  });

  test("create: delivery initialised to PENDING with empty fields", async () => {
    await run(undefined, { to: "+1", body: "hi" });
    expect(mockDb.updates).toHaveLength(1);
    const { delivery } = lastUpdate();
    expect(delivery).toEqual({ startTime: FieldValue.serverTimestamp(), state: "PENDING", errorCode: null, errorMessage: null, info: null });
    expect(created).toBeUndefined();
  });

  test("update without delivery: logged as an error, no write", async () => {
    await run({ to: "+1" }, { to: "+1" });
    expect(mockDb.updates).toHaveLength(0);
    expect(logs.some(([l, a]) => l === "error" && /missing 'delivery' field/.test(a[0]))).toBe(true);
  });

  test.each(["SUCCESS", "ERROR"])("%s: terminal, nothing to do", async (state) => {
    await run(pending(), pending({ delivery: { state } }));
    expect(mockDb.updates).toHaveLength(0);
    expect(created).toBeUndefined();
  });

  test("PROCESSING within the lease: nothing to do", async () => {
    await run(pending(), pending({ delivery: { state: "PROCESSING", leaseExpireTime: Timestamp.fromMillis(Date.now() + 30000) } }));
    expect(mockDb.updates).toHaveLength(0);
  });

  test("PROCESSING after the lease: marked ERROR (kit: message also in delivery.errorMessage)", async () => {
    await run(pending(), pending({ delivery: { state: "PROCESSING", leaseExpireTime: Timestamp.fromMillis(Date.now() - 1) } }));
    expect(lastUpdate()).toEqual({
      "delivery.state": "ERROR",
      "delivery.errorMessage": "Message processing lease expired.",
      errorMessage: "Message processing lease expired.",
    });
  });

  test("PENDING: lease of 60 s taken, then the message is sent and SUCCESS recorded", async () => {
    const t0 = Date.now();
    await run(pending(), pending());
    expect(mockDb.updates).toHaveLength(2);
    const lease = mockDb.updates[0].args[0];
    expect(lease["delivery.state"]).toBe("PROCESSING");
    expect(lease["delivery.leaseExpireTime"].toMillis()).toBeGreaterThanOrEqual(t0 + LEASE_MS);
    expect(lease["delivery.leaseExpireTime"].toMillis()).toBeLessThan(t0 + LEASE_MS + 5000);
    const u = lastUpdate();
    expect(u["delivery.state"]).toBe("SUCCESS");
    expect(u["delivery.errorCode"]).toBe("");
    expect(u["delivery.errorMessage"]).toBe("");
    expect(u["delivery.leaseExpireTime"]).toBeNull();
    expect(u["delivery.endTime"]).toEqual(FieldValue.serverTimestamp());
    expect(u["delivery.info"]).toEqual({
      messageSid: "SM" + "c".repeat(32),
      status: "queued",
      dateCreated: Timestamp.fromDate(new Date("2026-12-09T18:00:00Z")),
      dateSent: null,
      dateUpdated: Timestamp.fromDate(new Date("2026-12-09T18:00:01Z")),
      messagingServiceSid: null,
      numMedia: "0",
      numSegments: "1",
    });
  });
});

describe("message sent to Twilio", () => {
  test("to/body/mediaUrl from the document, statusCallback = this deployment's statusCallback URL", async () => {
    await run(pending(), pending({ mediaUrl: ["https://example.com/a.png"] }));
    expect(created).toEqual({
      from: "+15550001111",
      to: "+15557654321",
      body: "Hello",
      mediaUrl: ["https://example.com/a.png"],
      statusCallback: "https://europe-west1-demo-kit.cloudfunctions.net/ext-send-message-statusCallback",
    });
  });

  test("kit fix: `mediaUrls` (the field name in the extension's README) is accepted too; `mediaUrl` wins", async () => {
    await run(pending(), pending({ mediaUrls: ["https://example.com/b.png"] }));
    expect(created.mediaUrl).toEqual(["https://example.com/b.png"]);
    await run(pending(), pending({ mediaUrl: ["https://example.com/a.png"], mediaUrls: ["https://example.com/b.png"] }));
    expect(created.mediaUrl).toEqual(["https://example.com/a.png"]);
  });

  test("renamed instance: the prefix of the running function is used", async () => {
    process.env.K_SERVICE = "ext-sms-alerts-processQueue";
    await run(pending(), pending());
    expect(created.statusCallback).toBe("https://europe-west1-demo-kit.cloudfunctions.net/ext-sms-alerts-statusCallback");
  });

  test("STATUS_CALLBACK_URL overrides the computed URL", async () => {
    process.env.STATUS_CALLBACK_URL = "https://sms.example.com/status";
    await run(pending(), pending());
    expect(created.statusCallback).toBe("https://sms.example.com/status");
  });

  test("from: document's `from` wins over the Messaging Service, which wins over the phone number", async () => {
    const config = load({ ...process.env, TWILIO_MESSAGING_SERVICE_SID: MG });
    await run(pending(), pending(), config);
    expect(created.from).toBe(MG);
    await run(pending(), pending({ from: "whatsapp:+15559990000" }), config);
    expect(created.from).toBe("whatsapp:+15559990000");
  });

  test("Twilio API error: ERROR with Twilio's code, message and more info (as in the extension)", async () => {
    createImpl = async () => {
      const e = new Error("The 'To' number +15005550001 is not a valid phone number.");
      Object.assign(e, { code: 21211, moreInfo: "https://www.twilio.com/docs/errors/21211", status: 400 });
      throw e;
    };
    await run(pending(), pending());
    const u = lastUpdate();
    expect(u["delivery.state"]).toBe("ERROR");
    expect(u["delivery.errorCode"]).toBe("21211");
    expect(u["delivery.errorMessage"]).toBe(
      "The 'To' number +15005550001 is not a valid phone number. https://www.twilio.com/docs/errors/21211"
    );
    expect(u["delivery.info"]).toEqual({});
  });

  test("kit fix: an error without a code (network) still ends in ERROR instead of staying PROCESSING", async () => {
    createImpl = async () => {
      throw new Error("socket hang up");
    };
    await run(pending(), pending());
    const u = lastUpdate();
    expect(u["delivery.state"]).toBe("ERROR");
    expect(u["delivery.errorCode"]).toBe("");
    expect(u["delivery.errorMessage"]).toBe("socket hang up");
  });

  test("missing optional fields from Twilio are stored as null (Firestore refuses undefined)", async () => {
    createImpl = async () => ({ sid: "SM1" });
    await run(pending(), pending());
    expect(Object.values(lastUpdate()["delivery.info"]).filter((v) => v === undefined)).toHaveLength(0);
  });
});

describe("handleWrite", () => {
  test("missing credentials: throws naming the settings, never the values", async () => {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    try {
      await expect(handleWrite(change(PATH, undefined, { to: "+1" }))).rejects.toThrow(/TWILIO_AUTH_TOKEN/);
      await expect(handleWrite(change(PATH, undefined, { to: "+1" }))).rejects.not.toThrow(new RegExp(sid));
    } finally {
      process.env.TWILIO_AUTH_TOKEN = TOKEN;
    }
  });

  test("a Firestore failure is logged as one line, and the run completes", async () => {
    mockDb.runTransaction = async () => {
      const e = new Error("10 ABORTED: too much contention");
      e.code = 10;
      e.details = { request: { headers: { Authorization: "Basic " + Buffer.from(`${SID}:${TOKEN}`).toString("base64") } } };
      throw e;
    };
    await handleWrite(change(PATH, undefined, { to: "+1" }));
    const err = logs.find(([l]) => l === "error");
    expect(err[1]).toEqual(["Twilio send message kit: Error: 10 ABORTED: too much contention (code 10)"]);
  });
});
