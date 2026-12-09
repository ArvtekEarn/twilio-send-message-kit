const { load } = require("../src/config");
const utils = require("../src/utils");

describe("config: the extension's variable names", () => {
  test("values from the .env", () => {
    const c = load({
      TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_PHONE_NUMBER: "+1", TWILIO_MESSAGING_SERVICE_SID: "MG1",
      LOCATION: "europe-west1", MESSAGE_COLLECTION: "sms", GCLOUD_PROJECT: "p1",
    });
    expect(c).toMatchObject({
      twilio: { accountSid: "AC1", authToken: "t", phoneNumber: "+1", messagingServiceSid: "MG1" },
      location: "europe-west1", messageCollection: "sms", projectId: "p1",
    });
  });
  test("defaults as in extension.yaml; empty optional values are unset", () => {
    const c = load({ TWILIO_PHONE_NUMBER: "", TWILIO_MESSAGING_SERVICE_SID: "" });
    expect(c.location).toBe("us-central1");
    expect(c.messageCollection).toBe("messages");
    expect(c.twilio.phoneNumber).toBeUndefined();
    expect(c.twilio.messagingServiceSid).toBeUndefined();
  });
  test("region from FUNCTION_DEFAULT_REGION (newer exports); project from FIREBASE_CONFIG", () => {
    const c = load({ FUNCTION_DEFAULT_REGION: "asia-east2", FIREBASE_CONFIG: '{"projectId":"p2"}' });
    expect(c.location).toBe("asia-east2");
    expect(c.projectId).toBe("p2");
    expect(load({ FIREBASE_CONFIG: "not json" }).projectId).toBeUndefined();
  });
});

describe("statusCallback name and URL", () => {
  test("prefix from the running function's name", () => {
    expect(utils.statusCallbackName({ K_SERVICE: "ext-send-message-processQueue", FUNCTION_TARGET: "processQueue" })).toBe("ext-send-message-statusCallback");
    expect(utils.statusCallbackName({ K_SERVICE: "ext-twilio-sms-2-statusCallback", FUNCTION_TARGET: "statusCallback" })).toBe("ext-twilio-sms-2-statusCallback");
    expect(utils.statusCallbackName({ K_SERVICE: "processQueue", FUNCTION_TARGET: "processQueue" })).toBe("statusCallback");
  });
  test("unknown (no K_SERVICE): the default instance's name", () => {
    expect(utils.statusCallbackName({})).toBe("ext-send-message-statusCallback");
  });
  test("deployed URL, emulator URL, tunnel, override", () => {
    const c = load({ LOCATION: "europe-west1", GCLOUD_PROJECT: "p" });
    expect(utils.getFunctionsUrl("f", c, {})).toBe("https://europe-west1-p.cloudfunctions.net/f");
    expect(utils.getFunctionsUrl("f", c, { FUNCTIONS_EMULATOR: "true" })).toBe("http://localhost:5001/p/europe-west1/f");
    expect(utils.getFunctionsUrl("f", c, { IS_FIREBASE_CLI: "true", HTTP_TUNNEL: "abc.ngrok.app" })).toBe("https://abc.ngrok.app/p/europe-west1/f");
    expect(utils.getFunctionsUrl("f", load({ STATUS_CALLBACK_URL: "https://x/y" }), {})).toBe("https://x/y");
  });
});

describe("describeError", () => {
  test("one line, never the object's other fields", () => {
    const e = Object.assign(new Error("boom"), { code: "ECONNRESET", config: { headers: { Authorization: "Basic SECRET" } } });
    expect(utils.describeError(e)).toBe("Error: boom (code ECONNRESET)");
    expect(utils.describeError("x")).toBe("x");
    expect(utils.describeError(undefined)).toBe("undefined");
  });
});

describe("initialize", () => {
  test("missing credentials: error names the variables only", () => {
    utils._reset();
    expect(() => utils.initialize(load({ TWILIO_ACCOUNT_SID: "AC123" }))).toThrow(/TWILIO_ACCOUNT_SID.*TWILIO_AUTH_TOKEN/);
    expect(() => utils.initialize(load({ TWILIO_ACCOUNT_SID: "AC123" }))).not.toThrow(/AC123/);
  });
  test("client reused across invocations, rebuilt when the token changes (rotation)", () => {
    utils._reset();
    const a = utils.initialize(load({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t1" }));
    expect(utils.initialize(load({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t1" }))).toBe(a);
    expect(utils.initialize(load({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t2" }))).not.toBe(a);
  });
});
