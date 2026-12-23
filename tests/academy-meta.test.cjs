// Sin conexión a Meta, PayPhone, Mongo ni correo.
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomUUID, randomBytes } = require("node:crypto");
const axios = require("axios");
const { createApp } = require("../dist/app");
const { Setting } = require("../dist/models/Setting");
const { User } = require("../dist/models/User");
const { PresaleReminder } = require("../dist/models/PresaleReminder");
const { reminderLead, measureCheckout } = require("../dist/services/academyMeta.service");
const { trackCoachingAccess } = require("../dist/services/coaching/access");

test("Meta solo admite vistas y selección públicas. Usa la tarifa del servidor y comparte el ID con el píxel", async t => {
  const pending = [], sent = [];
  globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ waitUntil: job => pending.push(job) }) };
  const drain = () => Promise.all(pending.splice(0));
  process.env.META_PIXEL_ID = "12345";
  process.env.META_PIXEL_TOKEN = randomBytes(20).toString("hex");
  t.mock.method(axios, "post", async (url, { data }) => {
    assert.equal(url, "https://graph.facebook.com/v24.0/12345/events");
    sent.push(...data);
    return { data: { events_received: data.length } };
  });
  t.mock.method(Setting, "findOne", () => ({ lean: async () => ({
    value: { presale: { deadline: "2099-01-01", prices: { quarterly: 97 }, onlyPresale: true } },
  }) }));
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/pixel/academy";
  const headers = { origin: "https://scarlettcordova.com", "user-agent": "Mozilla/5.0", "content-type": "application/json" };
  const body = { action: "visit", path: "/", id: randomUUID(), fbp: "fb.1.1700000000000.112233" };
  const post = (changes, extras) => fetch(url, { method: "POST", body: JSON.stringify({ ...body, ...changes }), headers: { ...headers, ...extras } });
  process.env.VERCEL_ENV = "preview";
  assert.equal((await post()).status, 403);
  process.env.VERCEL_ENV = "production";
  for (const extra of [{ DNT: "1" }, { "Sec-GPC": "1" }, { origin: "http://localhost:5173" }, { "x-qa": "1" }]) {
    assert.equal((await post({}, extra)).status, 403);
  }
  for (const changes of [{ action: "Purchase" }, { action: "Lead" }, { action: "InitiateCheckout" },
    { path: "/app" }, { path: "/?email=a" }, { email: "a@example.invalid" }, { id: "" }, { value: 300 }]) {
    assert.equal((await post(changes)).status, 400);
  }
  assert.equal(sent.length, 0);
  assert.equal((await post()).status, 202);
  await drain();
  assert.deepEqual(sent.map(s => s.event_id), ["PageView_" + body.id, "ViewContent_" + body.id]);
  assert.equal(sent[1].user_data.fbp, body.fbp);
  assert.equal((await post({ action: "select", id: randomUUID(), plan: "monthly" })).status, 202);
  await drain();
  assert.equal(sent.length, 2);
  const id = randomUUID();
  await post({ action: "select", plan: "quarterly", id });
  await drain();
  assert.equal(sent[2].event_id, "AddToCart_" + id);
  assert.equal(sent[2].custom_data.value, 97);

  const req = { get: name => headers[name], body: { answers: { injury: "PRIVATE_HEALTH" } } };
  const email = "person@example.invalid";
  t.mock.method(User, "exists", async () => null);
  t.mock.method(PresaleReminder, "exists", async () => true);
  reminderLead(req, email, "plans");
  await drain();
  const checkout = measureCheckout(req, "quarterly", 97, email);
  await drain();
  assert.equal(sent.at(-1).event_id, checkout);
  assert.deepEqual(sent.slice(3).map(e => e.event_name), ["Lead", "InitiateCheckout"]);
  assert.ok(!JSON.stringify(sent).includes("PRIVATE_HEALTH"));
  assert.ok(!JSON.stringify(sent).includes(email));
  const payment = { environment: "prod", clientTransactionId: randomUUID(), amount: 97, plan: "quarterly", currency: "USD" };
  await trackCoachingAccess({ email }, { ...payment, environment: "test" });
  await trackCoachingAccess({ email }, { ...payment, coachingCheckout: { measureMeta: false } });
  assert.equal(sent.length, 5);
  await trackCoachingAccess({ email }, payment);
  assert.equal(sent.at(-1).event_name, "Purchase");
  assert.equal(sent.at(-1).custom_data.value, 97);
  assert.equal(sent.at(-1).user_data.em[0].length, 64);
  assert.ok(!JSON.stringify(sent).includes(email));
  t.mock.method(axios, "post", async () => { throw Error("simulado"); });
  await trackCoachingAccess({ email }, payment);
});
