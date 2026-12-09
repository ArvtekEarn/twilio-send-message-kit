// Smoke test of what the Firebase CLI sees when it loads the kit before a deploy: two 1st-gen functions, their
// triggers, region and the TWILIO_AUTH_TOKEN secret binding. Run with plain node (no jest): `npm run smoke`.
const assert = require("assert");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-kit";
process.env.LOCATION = "europe-west1";
process.env.MESSAGE_COLLECTION = "/tenants/t1/sms/";
process.env.TWILIO_ACCOUNT_SID = "AC" + "0".repeat(32);
delete process.env.TWILIO_AUTH_TOKEN; // secrets are not in the environment while the CLI analyses the code

const kit = require("../src/index");
const found = Object.keys(kit).filter((k) => kit[k] && kit[k].__endpoint);
assert.deepStrictEqual(found.sort(), ["processQueue", "statusCallback"]);
for (const name of found) {
  const ep = kit[name].__endpoint;
  assert.strictEqual(ep.platform, "gcfv1", name);
  assert.deepStrictEqual(ep.region, ["europe-west1"], name);
  assert.deepStrictEqual(ep.secretEnvironmentVariables, [{ key: "TWILIO_AUTH_TOKEN" }], name);
}
const pq = kit.processQueue.__endpoint.eventTrigger;
assert.strictEqual(pq.eventType, "providers/cloud.firestore/eventTypes/document.write");
assert.strictEqual(pq.eventFilters.resource, "projects/demo-kit/databases/(default)/documents/tenants/t1/sms/{id}");
assert.deepStrictEqual(kit.statusCallback.__endpoint.httpsTrigger, {});
console.log(`smoke ok: ${found.length} functions`);
