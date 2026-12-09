/*
 * Copyright 2021 Twilio Inc.; modifications Copyright 2026 ArvtekEarn contributors.
 * Licensed under the Apache License, Version 2.0 (see LICENSE). Kit changes are marked "Kit change".
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const twilio = require("twilio");
const { load } = require("./config");
const { version: KIT_VERSION } = require("../package.json");

// The extension's version this kit follows (behaviour and settings).
const EXTENSION_VERSION = "0.3.4";
const DEFAULT_PREFIX = "ext-send-message";

let client;
let clientKey;

/**
 * Kit change: a RequestClient that sends API calls to another host. Used only when TWILIO_API_BASE_URL is set
 * (the integration tests' fake Twilio API).
 */
class RebasedRequestClient extends twilio.RequestClient {
  constructor(baseUrl, opts) {
    super(opts);
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }
  request(opts) {
    const uri = String(opts.uri).replace(/^https:\/\/[^/]+/, this.baseUrl);
    return super.request({ ...opts, uri });
  }
}

function initialize(config = load()) {
  if (!getApps().length) initializeApp();
  const { accountSid, authToken } = config.twilio;
  if (!accountSid || !authToken) {
    throw new Error(
      "One or more of the Twilio Account Sid (TWILIO_ACCOUNT_SID) or Auth Token (TWILIO_AUTH_TOKEN secret) is missing. Please add all of your API credentials to the kit's config."
    );
  }
  const key = `${accountSid}:${authToken}:${config.apiBaseUrl || ""}`;
  if (!client || clientKey !== key) {
    client = twilio(accountSid, authToken, {
      lazyLoading: true,
      userAgentExtensions: [
        "twilio-firebase-extensions",
        `send-message/${EXTENSION_VERSION}`,
        `twilio-send-message-kit/${KIT_VERSION}`,
      ],
      ...(config.apiBaseUrl ? { httpClient: new RebasedRequestClient(config.apiBaseUrl) } : {}),
    });
    clientKey = key;
  }
  return client;
}

/**
 * Kit change: the extension built the name as `ext-${EXT_INSTANCE_ID}-statusCallback`. A kit has no
 * EXT_INSTANCE_ID, so the prefix is read from the running function's own name (K_SERVICE = deployed name,
 * FUNCTION_TARGET = export name): with the codebase prefix `ext-send-message` this gives the same name.
 */
function functionPrefix(env = process.env) {
  const service = env.K_SERVICE || env.FUNCTION_NAME;
  const target = env.FUNCTION_TARGET;
  if (service && target && service.endsWith(target)) {
    return service.slice(0, service.length - target.length).replace(/-$/, "");
  }
  return DEFAULT_PREFIX;
}

function statusCallbackName(env = process.env) {
  const prefix = functionPrefix(env);
  return prefix ? `${prefix}-statusCallback` : "statusCallback";
}

function getFunctionsUrl(functionName, config = load(), env = process.env) {
  if (config.statusCallbackUrl) return config.statusCallbackUrl;
  if (env.IS_FIREBASE_CLI || env.FUNCTIONS_EMULATOR === "true") {
    const baseUrl = env.HTTP_TUNNEL ? `https://${env.HTTP_TUNNEL}/` : "http://localhost:5001/";
    return `${baseUrl}${config.projectId}/${config.location}/${functionName}`;
  }
  return `https://${config.location}-${config.projectId}.cloudfunctions.net/${functionName}`;
}

/**
 * Kit change: errors are logged as "name: message" (plus Twilio's code), never as objects. An HTTP client error
 * object carries the request, whose Authorization header holds the Account Sid and Auth Token in base64.
 */
function describeError(error) {
  if (!error || typeof error !== "object") return String(error);
  const name = error.name || "Error";
  const code = error.code !== undefined ? ` (code ${error.code})` : "";
  return `${name}: ${error.message}${code}`;
}

module.exports = {
  initialize,
  getFunctionsUrl,
  statusCallbackName,
  functionPrefix,
  describeError,
  RebasedRequestClient,
  EXTENSION_VERSION,
  _reset: () => {
    client = undefined;
    clientKey = undefined;
  },
};
