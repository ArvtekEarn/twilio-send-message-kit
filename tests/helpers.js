// Shared test doubles: an in-memory Firestore (only what the kit calls), a Twilio-shaped client, a logger spy,
// and an Express-like response.
const SID = "AC" + "a".repeat(32);
const TOKEN = "f00dfeedf00dfeedf00dfeedf00dfeed";
const MG = "MG" + "b".repeat(32);

function fakeFirestore() {
  const updates = [];
  const docs = [];
  const db = {
    updates,
    docs,
    runTransaction: jest.fn(async (fn) => fn({ update: (ref, ...args) => updates.push({ path: ref.path, args }) })),
    collection: jest.fn((name) => ({
      name,
      where: (field, op, value) => ({
        limit: () => ({
          get: async () => {
            if (db.failQuery) throw db.failQuery;
            return { docs: docs.filter((d) => d.collection === name && d.messageSid === value) };
          },
        }),
      }),
    })),
  };
  return db;
}

function fakeDoc(path, data, collection = "messages") {
  return {
    collection,
    messageSid: data && data.delivery && data.delivery.info && data.delivery.info.messageSid,
    ref: { path },
    get: (field) => field.split(".").reduce((o, k) => (o == null ? undefined : o[k]), data),
  };
}

function snap(path, data) {
  return { exists: data !== undefined, ref: { path }, data: () => data };
}

function change(path, before, after) {
  return { before: snap(path, before), after: snap(path, after) };
}

function fakeRes() {
  const res = { statusCode: 200, headers: {}, body: undefined };
  res.status = (c) => ((res.statusCode = c), res);
  res.type = (t) => ((res.headers["content-type"] = t), res);
  res.contentType = res.type;
  res.send = (b) => ((res.body = b), res);
  return res;
}

function fakeReq(body, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { body, get: (h) => lower[h.toLowerCase()] };
}

module.exports = { SID, TOKEN, MG, fakeFirestore, fakeDoc, snap, change, fakeRes, fakeReq };
