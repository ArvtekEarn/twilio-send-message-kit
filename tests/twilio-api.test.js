// The real twilio SDK (6.x) against a local HTTP server: what the kit sends to Twilio, how Twilio's answers and
// failures end up in the document, and that the Auth Token never reaches the logs.
const http = require("http");
const util = require("util");
const { SID, TOKEN, MG, fakeFirestore, change } = require("./helpers");

let mockDb;
jest.mock("firebase-admin/firestore", () => ({ ...jest.requireActual("firebase-admin/firestore"), getFirestore: () => mockDb }));
jest.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: jest.fn() }));

const logger = require("firebase-functions/logger");
const { Timestamp } = require("firebase-admin/firestore");
const { handleWrite } = require("../src/processQueue");
const utils = require("../src/utils");

let server;
let base;
let requests;
let reply;
const out = [];
const PATH = "messages/m1";
const BASIC = Buffer.from(`${SID}:${TOKEN}`).toString("base64");

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, form: new URLSearchParams(body) });
      const [status, json] = reply(req);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

beforeEach(() => {
  mockDb = fakeFirestore();
  requests = [];
  reply = () => [201, {
    sid: "SM" + "e".repeat(32), status: "queued", date_created: "Wed, 09 Dec 2026 18:00:00 +0000", date_sent: null,
    date_updated: "Wed, 09 Dec 2026 18:00:00 +0000", messaging_service_sid: null, num_media: "1", num_segments: "1",
  }];
  process.env.TWILIO_API_BASE_URL = base;
  process.env.K_SERVICE = "ext-send-message-processQueue";
  process.env.FUNCTION_TARGET = "processQueue";
  utils._reset();
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    jest.spyOn(logger, level).mockImplementation((...a) => out.push(util.format(...a)));
  }
  for (const m of ["log", "info", "warn", "error", "debug"]) jest.spyOn(console, m).mockImplementation((...a) => out.push(util.format(...a)));
});
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.TWILIO_API_BASE_URL;
});
afterAll(() => {
  // The sweep: nothing logged during this file contains the token or the Basic credentials.
  const all = out.join("\n");
  expect(all.length).toBeGreaterThan(0);
  expect(all).not.toContain(TOKEN);
  expect(all).not.toContain(BASIC);
});

const pending = (extra = {}) => ({ to: "+15557654321", body: "Hello", delivery: { state: "PENDING", startTime: Timestamp.now() }, ...extra });
const send = (doc) => handleWrite(change(PATH, pending(), doc));
const lastUpdate = () => mockDb.updates[mockDb.updates.length - 1].args[0];

test("POST /2010-04-01/Accounts/<sid>/Messages.json, Basic auth, form fields as the extension sent them", async () => {
  await send(pending({ mediaUrl: ["https://e.com/1.png", "https://e.com/2.png"] }));
  expect(requests).toHaveLength(1);
  const r = requests[0];
  expect(r.method).toBe("POST");
  expect(r.url).toBe(`/2010-04-01/Accounts/${SID}/Messages.json`);
  expect(r.headers.authorization).toBe(`Basic ${BASIC}`);
  expect(r.headers["content-type"]).toMatch(/application\/x-www-form-urlencoded/);
  expect(r.headers["user-agent"]).toMatch(/twilio-node\/6\..* twilio-firebase-extensions send-message\/0\.3\.4 twilio-send-message-kit\/0\.1\.0/);
  expect(r.form.get("To")).toBe("+15557654321");
  expect(r.form.get("From")).toBe("+15550001111");
  expect(r.form.get("Body")).toBe("Hello");
  expect(r.form.getAll("MediaUrl")).toEqual(["https://e.com/1.png", "https://e.com/2.png"]);
  expect(r.form.get("StatusCallback")).toBe("https://europe-west1-demo-kit.cloudfunctions.net/ext-send-message-statusCallback");
  const u = lastUpdate();
  expect(u["delivery.state"]).toBe("SUCCESS");
  expect(u["delivery.info"]).toMatchObject({
    messageSid: "SM" + "e".repeat(32), status: "queued", numMedia: "1", numSegments: "1", messagingServiceSid: null, dateSent: null,
  });
  expect(u["delivery.info"].dateCreated.toDate().toISOString()).toBe("2026-12-09T18:00:00.000Z");
});

test("Messaging Service configured: its SID goes in From (as in the extension); no Body/MediaUrl when absent", async () => {
  process.env.TWILIO_MESSAGING_SERVICE_SID = MG;
  try {
    await send({ to: "+15557654321", body: "x", delivery: { state: "PENDING" } });
    expect(requests[0].form.get("From")).toBe(MG);
    expect(requests[0].form.has("MediaUrl")).toBe(false);
  } finally {
    delete process.env.TWILIO_MESSAGING_SERVICE_SID;
  }
});

test("Twilio error (400, code 21211): ERROR with Twilio's code, message and more_info", async () => {
  reply = () => [400, { code: 21211, message: "The 'To' number +15005550001 is not a valid phone number.", more_info: "https://www.twilio.com/docs/errors/21211", status: 400 }];
  await send(pending({ to: "+15005550001" }));
  const u = lastUpdate();
  expect(u["delivery.state"]).toBe("ERROR");
  expect(u["delivery.errorCode"]).toBe("21211");
  expect(u["delivery.errorMessage"]).toBe("The 'To' number +15005550001 is not a valid phone number. https://www.twilio.com/docs/errors/21211");
});

test("wrong credentials (401, code 20003): ERROR, token not logged", async () => {
  reply = () => [401, { code: 20003, message: "Authenticate", more_info: "https://www.twilio.com/docs/errors/20003", status: 401 }];
  await send(pending());
  expect(lastUpdate()["delivery.errorCode"]).toBe("20003");
});

test("Twilio unreachable: ERROR with no code (the extension crashed here and left the document PROCESSING)", async () => {
  process.env.TWILIO_API_BASE_URL = "http://127.0.0.1:1";
  await send(pending());
  const u = lastUpdate();
  expect(u["delivery.state"]).toBe("ERROR");
  expect(u["delivery.errorCode"]).toMatch(/^(ECONNREFUSED|)$/);
  expect(u["delivery.errorMessage"]).toMatch(/ECONNREFUSED/);
  expect(JSON.stringify(u)).not.toContain(TOKEN);
  expect(JSON.stringify(u)).not.toContain(BASIC);
});
