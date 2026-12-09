/*
 * Copyright 2021 Twilio Inc.; modifications Copyright 2026 ArvtekEarn contributors.
 * Licensed under the Apache License, Version 2.0 (see LICENSE). Kit changes are marked "Kit change".
 *
 * The extension's functions/src/processQueue.ts 0.3.4, in JavaScript, with firebase-admin's modular API.
 */
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { load } = require("./config");
const { initialize, getFunctionsUrl, statusCallbackName, describeError } = require("./utils");

const LEASE_MS = 60000;

// Kit change: the Twilio SDK gives null for absent fields; Firestore refuses `undefined`.
const orNull = (v) => (v === undefined ? null : v);
const toTimestamp = (d) => (d instanceof Date && !isNaN(d) ? Timestamp.fromDate(d) : null);

async function deliverMessage(payload, ref, twilioClient, config) {
  logger.log(`Attempting delivery for message: ${String(ref.path)}`);
  const update = {
    "delivery.endTime": FieldValue.serverTimestamp(),
    "delivery.leaseExpireTime": null,
    "delivery.state": "SUCCESS",
    "delivery.info": {},
    "delivery.errorCode": "",
    "delivery.errorMessage": "",
  };

  try {
    const from = payload.from || config.twilio.messagingServiceSid || config.twilio.phoneNumber;
    const { to, body } = payload;
    // Kit change: the extension's README documents `mediaUrls` but its code read `mediaUrl`, so documents written
    // after the README lost their media silently. Both are accepted; `mediaUrl` wins if both are set.
    const mediaUrl = payload.mediaUrl !== undefined ? payload.mediaUrl : payload.mediaUrls;
    const message = await twilioClient.messages.create({
      from,
      to,
      body,
      mediaUrl,
      statusCallback: getFunctionsUrl(statusCallbackName(), config),
    });
    const info = {
      messageSid: message.sid,
      status: orNull(message.status),
      dateCreated: toTimestamp(message.dateCreated),
      dateSent: toTimestamp(message.dateSent),
      dateUpdated: toTimestamp(message.dateUpdated),
      messagingServiceSid: orNull(message.messagingServiceSid),
      numMedia: orNull(message.numMedia),
      numSegments: orNull(message.numSegments),
    };
    update["delivery.state"] = "SUCCESS";
    update["delivery.info"] = info;
    logger.log(`Delivered message: ${String(ref.path)} successfully. MessageSid: ${String(info.messageSid)}`);
  } catch (error) {
    update["delivery.state"] = "ERROR";
    // Kit change: the extension called error.code.toString(), which threw on errors without a code (network
    // failures), so the document stayed in PROCESSING. Same values as before for Twilio API errors.
    update["delivery.errorCode"] = error && error.code !== undefined && error.code !== null ? String(error.code) : "";
    update["delivery.errorMessage"] = [error && error.message, error && error.moreInfo].filter(Boolean).join(" ");
    logger.error(`Error when delivering message: ${String(ref.path)}: ${describeError(error)}`);
  }

  return getFirestore().runTransaction((transaction) => {
    transaction.update(ref, update);
    return Promise.resolve();
  });
}

function processCreate(snapshot) {
  // In a transaction, store a delivery object that logs the time it was updated, the initial state (PENDING),
  // and empty properties for info about the message or error codes and messages.
  return getFirestore().runTransaction((transaction) => {
    transaction.update(snapshot.ref, {
      delivery: {
        startTime: FieldValue.serverTimestamp(),
        state: "PENDING",
        errorCode: null,
        errorMessage: null,
        info: null,
      },
    });
    return Promise.resolve();
  });
}

// Called by `processQueue` when a document is added to the collection, updated, or deleted.
async function processWrite(change, getClient, config) {
  if (!change.after.exists) {
    // Document has been deleted, nothing to do here.
    return;
  }

  if (!change.before.exists && change.after.exists) {
    // Document has been created, initialize the delivery state
    return processCreate(change.after);
  }

  // The document has been updated, so we fetch the data in the document to determine what to do next.
  const payload = change.after.data();

  if (!payload.delivery) {
    // Document does not have a delivery object so something has gone wrong. Log and exit.
    logger.error(`message=${String(change.after.ref.path)} is missing 'delivery' field`);
    return;
  }

  switch (payload.delivery.state) {
    case "SUCCESS":
    case "ERROR":
      // Processing complete, nothing more to do.
      return;
    case "PROCESSING":
      if (payload.delivery.leaseExpireTime && payload.delivery.leaseExpireTime.toMillis() < Date.now()) {
        // It has taken too long to process the message, mark it as an error.
        return getFirestore().runTransaction((transaction) => {
          transaction.update(change.after.ref, {
            "delivery.state": "ERROR",
            // Kit change: the extension wrote only a top-level `errorMessage`; the kit also fills
            // delivery.errorMessage, where every other error goes. The top-level field is kept for compatibility.
            "delivery.errorMessage": "Message processing lease expired.",
            errorMessage: "Message processing lease expired.",
          });
          return Promise.resolve();
        });
      }
      return;
    case "PENDING":
      // Update the message to the processing state and give it 60 seconds to run. Then call the deliver function.
      await getFirestore().runTransaction((transaction) => {
        transaction.update(change.after.ref, {
          "delivery.state": "PROCESSING",
          "delivery.leaseExpireTime": Timestamp.fromMillis(Date.now() + LEASE_MS),
        });
        return Promise.resolve();
      });
      return deliverMessage(payload, change.after.ref, getClient(), config);
  }
}

async function handleWrite(change) {
  const config = load();
  // Initialize Firebase and Twilio clients (throws, as in the extension, when a credential is missing; the error
  // names the settings, never their values).
  const client = initialize(config);
  try {
    await processWrite(change, () => client, config);
  } catch (error) {
    logger.error(`Twilio send message kit: ${describeError(error)}`);
    return;
  }
  logger.log("Completed execution of Twilio send message extension.");
}

module.exports = { handleWrite, processWrite, deliverMessage, processCreate, LEASE_MS };
