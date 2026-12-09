/*
 * Copyright 2021 Twilio Inc.; modifications Copyright 2026 ArvtekEarn contributors.
 * Licensed under the Apache License, Version 2.0 (see LICENSE). Kit changes are marked "Kit change".
 *
 * The extension's functions/src/statusCallback.ts 0.3.4, in JavaScript.
 */
const logger = require("firebase-functions/logger");
const { getFirestore } = require("firebase-admin/firestore");
const { twiml, validateRequest } = require("twilio");
const { load } = require("./config");
const { initialize, getFunctionsUrl, statusCallbackName, describeError } = require("./utils");

const terminalStatuses = ["delivered", "undelivered", "failed"];

async function handleStatusCallback(req, res) {
  const config = load();
  initialize(config);
  const { authToken } = config.twilio;
  const signature = req.get("x-twilio-signature");
  const url = getFunctionsUrl(statusCallbackName(), config);
  const params = req.body;
  if (!signature) {
    return res
      .type("text/plain")
      .status(400)
      .send(
        "No signature header error - X-Twilio-Signature header does not exist, maybe this request is not coming from Twilio."
      );
  }
  if (typeof authToken !== "string") {
    return res
      .type("text/plain")
      .status(500)
      .send("Webhook Error - we attempted to validate this request without first configuring our auth token.");
  }
  // Kit change: a body that isn't a form (or is missing) fails validation instead of throwing.
  if (!params || typeof params !== "object" || !validateRequest(authToken, signature, url, params)) {
    return res.type("text/plain").status(403).send("Twilio Request Validation Failed");
  }
  const { MessageSid, MessageStatus } = req.body;

  if (typeof MessageSid !== "string") {
    return res.type("text/plain").status(400).send("Webhook error - No MessageSid found.");
  }

  const firestore = getFirestore();
  const collection = firestore.collection(config.messageCollection);
  logger.log(`Attempting status update for message: ${MessageSid}`);

  try {
    const query = await collection.where("delivery.info.messageSid", "==", MessageSid).limit(1).get();
    if (query.docs.length === 0) {
      logger.error(`Could not find document for message with SID: ${MessageSid}`);
    } else {
      const doc = query.docs[0];
      logger.log(`Found document for message ${MessageSid} with ref ${String(doc.ref.path)}`);
      const currentStatus = doc.get("delivery.info.status");
      if (terminalStatuses.includes(currentStatus)) {
        logger.log(
          `Message ${MessageSid} with ref ${String(doc.ref.path)} already has terminal status of ${String(
            currentStatus
          )}; skipping update.`
        );
      } else {
        await firestore.runTransaction((transaction) => {
          transaction.update(doc.ref, "delivery.info.status", MessageStatus);
          return Promise.resolve();
        });
      }
    }
  } catch (error) {
    logger.error(`Status update failed for message ${MessageSid}: ${describeError(error)}`);
  }
  res.contentType("text/xml");
  res.send(new twiml.MessagingResponse().toString());
  return;
}

module.exports = { handleStatusCallback, terminalStatuses };
