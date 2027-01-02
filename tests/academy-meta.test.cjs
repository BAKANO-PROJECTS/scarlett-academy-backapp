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
const { RoutineLead } = require("../dist/models/RoutineLead");
const { reminderLead, measureCheckout, purchaseContext } = require("../dist/services/academyMeta.service");
const { trackCoachingAccess } = require("../dist/services/coaching/access");
const { confirmDirect } = require("../dist/services/coaching/confirmation");
const { Payment } = require("../dist/models/Payment");
const { Subscription } = require("../dist/models/Subscription");
const { CoachingIntake } = require("../dist/models/CoachingIntake");
const { submitIntake } = require("../dist/services/coaching.service");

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
  const stop = t.mock.method(PresaleReminder, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(RoutineLead, "exists", async () => null);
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
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(stop.mock.calls[0].arguments[1].$set.stopped, "purchase");
  assert.equal(sent.length, 5);
  await trackCoachingAccess({ email }, payment, false);
  assert.equal(sent.length, 5);
  const fbc = "fb.1.1700000000000.click_id";
  await trackCoachingAccess({ email }, payment, purchaseContext({ ...req, body: { fbc, fbp: body.fbp, ctoken: "PRIVATE_CARD" } }));
  assert.equal(sent.at(-1).event_name, "Purchase");
  assert.equal(sent.at(-1).custom_data.value, 97);
  assert.equal(sent.at(-1).user_data.em[0].length, 64);
  assert.equal(sent.at(-1).user_data.fbc, fbc);
  assert.equal(sent.at(-1).user_data.fbp, body.fbp);
  assert.ok(!JSON.stringify(sent).includes("PRIVATE_CARD"));
  assert.ok(!JSON.stringify(sent).includes(email));
  t.mock.method(axios, "post", async () => { throw Error("simulado"); });
  await trackCoachingAccess({ email }, payment);
});

test("una compra mensual aprobada emite Purchase una vez y conserva su fecha al recargar", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-26T10:00:00Z") });
  process.env.VERCEL_ENV = "production";
  process.env.META_PIXEL_ID = "12345";
  process.env.META_PIXEL_TOKEN = "fixture";
  process.env.PAYPHONE_CODING_PASSWORD = randomBytes(16).toString("hex");
  const sent = [];
  t.mock.method(axios, "post", async (_url, { data }) => {
    sent.push(...data);
    return { data: { events_received: data.length } };
  });
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  await assert.rejects(submitIntake({}), { status: 409 });
  const user = new User({ name: "Test", email: "test@example.invalid" });
  const payment = new Payment({
    user: user._id, clientTransactionId: randomUUID(), plan: "monthly", isPresale: true, accessMonths: 1,
    amount: 37, bonusDays: 7, environment: "prod", isNewUser: true,
    coachingCheckout: { basics: { name: "Test", city: "Guayaquil", country: "Ecuador" }, recurringConsentAt: new Date() },
  });
  t.mock.method(Payment.db, "transaction", fn => fn({}));
  t.mock.method(Payment, "findOneAndUpdate", async (_query, update) => {
    if (payment.status === "approved") return null;
    return Object.assign(payment, update.$set);
  });
  t.mock.method(Payment, "findById", async () => payment);
  t.mock.method(Payment, "updateOne", async () => ({}));
  t.mock.method(User, "findById", () => ({ session: async () => user, then: fn => fn(user) }));
  t.mock.method(user, "save", async () => user);
  t.mock.method(CoachingIntake, "exists", async () => null);
  t.mock.method(Subscription, "exists", async () => true);
  t.mock.method(Subscription, "updateMany", async () => ({}));
  t.mock.method(Subscription, "create", async data => data);
  t.mock.method(require("../dist/helpers/email/coaching"), "sendCoachingWelcomeEmail", async () => {});
  t.mock.method(require("../dist/services/presaleReminders.service"), "notePurchase", async () => {});
  const data = { transactionId: 1, clientTransactionId: payment.clientTransactionId, statusCode: 3,
    email: user.email, phoneNumber: "0000000000", document: "0000", optionalParameter4: "María Pérez", currency: "USD", amount: 3700 };
  await assert.rejects(confirmDirect(payment, 1, { ...data, amount: 100 }), { status: 409 });
  assert.equal(sent.length, 0);
  const first = await confirmDirect(payment, 1, data, "fixture");
  const repeat = await confirmDirect(payment, 1, data, "fixture");
  assert.equal(first.renewalActive, true);
  assert.equal(payment.payerName, "María Pérez");
  assert.doesNotMatch(JSON.stringify(sent), /María Pérez/);
  assert.equal(first.accessUntil.toISOString(), "2027-02-18T05:00:00.000Z");
  assert.deepEqual(repeat.accessUntil, first.accessUntil);
  assert.equal(repeat.bonusDays, 7);
  assert.deepEqual(sent.map(e => e.event_name), ["Purchase"]);
  assert.equal(sent[0].custom_data.value, 37);
  assert.deepEqual(sent[0].custom_data.content_ids, ["monthly"]);
});
