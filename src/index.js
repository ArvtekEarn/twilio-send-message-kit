/*
 * Copyright 2021 Twilio Inc.; modifications Copyright 2026 ArvtekEarn contributors.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *    https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * twilio-send-message-kit: the "Send Messages with Twilio" Firebase Extension (twilio/send-message 0.3.4) as a
 * function kit. Same two functions, same settings, same Firestore document format.
 */
// Kit change: firebase-functions 7. The extension deployed 1st-gen functions; the kit keeps 1st gen (/v1) so the
// functions keep their names, URL (the Twilio status callback) and trigger in place: Cloud Functions can't turn an
// existing 1st-gen function into a 2nd-gen one under the same name.
const functions = require("firebase-functions/v1");
const { getApps, initializeApp } = require("firebase-admin/app");
const { handleWrite } = require("./processQueue");
const { handleStatusCallback } = require("./statusCallback");

if (!getApps().length) initializeApp();

// extension.yaml: location ${param:LOCATION}; newer exports write FUNCTION_DEFAULT_REGION.
const region = process.env.LOCATION || process.env.FUNCTION_DEFAULT_REGION || "us-central1";
// extension.yaml: documents/${param:MESSAGE_COLLECTION}/{id}
const collection = String(process.env.MESSAGE_COLLECTION || "messages").replace(/^\/+|\/+$/g, "");
// TWILIO_AUTH_TOKEN was a `secret` param. `ext:export --mode functions` writes
// FIREBASE_SECRET_REF_TWILIO_AUTH_TOKEN=<the extension's secret> to the .env, and the CLI binds that secret here;
// without it, the CLI uses (or asks you to create) a secret named TWILIO_AUTH_TOKEN.
const SECRETS = ["TWILIO_AUTH_TOKEN"];
const fns = functions.region(region).runWith({ secrets: SECRETS });

exports.processQueue = fns.firestore.document(`${collection}/{id}`).onWrite((change) => handleWrite(change));

exports.statusCallback = fns.https.onRequest((req, res) => handleStatusCallback(req, res));

// Kit change: exported for tests; not deployed (Firebase deploys only CloudFunction exports).
Object.defineProperty(exports, "__kit", { enumerable: false, value: { region, collection, SECRETS } });
