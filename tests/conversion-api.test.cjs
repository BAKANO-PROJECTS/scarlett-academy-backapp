// pnpm build && MONGOD_BINARY=/path/to/mongod node --test tests/conversion-api.test.cjs
// The optional integration test always starts an isolated loopback-only MongoDB. No external URI.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { isolatedMongo } = require("./isolated-mongo.cjs");
const { createApp } = require("../dist/app");
const { validEvent, recordEvent, summary, trackCheckout, trackPurchase } = require("../dist/services/conversion.service");
const { ConversionVisit, ConversionReview } = require("../dist/models/Conversion");
const { Payment } = require("../dist/models/Payment");
const { recentCheckouts } = require("../dist/services/conversion.service");
const { deliverCheckoutNotice } = require("../dist/services/coaching/checkoutNotice");
const mail = require("../dist/helpers/email/client");
const { dailyReport } = require("../dist/services/coaching/dailyReport");
const { PresaleReminder } = require("../dist/models/PresaleReminder");
const { Setting } = require("../dist/models/Setting");

test("resumen por día de Ecuador, una vez al día, con el nombre del pagador y sin datos de tarjeta", async t => {
  process.env.VERCEL_ENV = "production";
  const today = new Date("2026-12-27T13:05:00Z");
  const yesterday = new Date("2026-12-27T04:59:59Z");
  let marker;
  t.mock.method(Setting, "exists", async ({ key }) => marker === key);
  t.mock.method(Setting, "updateOne", async ({ key }) => { marker = key; });
  t.mock.method(ConversionVisit, "aggregate", async () => [{ _id: "2026-12-27", views: 40, selections: 2, opened: 8, started: 5, submitted: 3 }]);
  t.mock.method(PresaleReminder, "aggregate", async () => [{ consentAt: yesterday, sentAt: [today], checkoutReminderAt: today }]);
  t.mock.method(Payment, "find", (filter, projection) => {
    assert.equal(filter.environment, "prod");
    assert.equal(filter.createdAt.$gte.toISOString(), "2026-12-26T05:00:00.000Z");
    assert.doesNotMatch(projection, /email|token|clientTransactionId|user/);
    return { sort() { return this; }, lean: async () => [
      { createdAt: today, status: "pending", amount: 297, plan: "annual", user: "private" },
      { createdAt: yesterday, status: "approved", amount: 37, plan: "monthly", coachingCheckout: { origin: { channel: "meta", creative: "SC1" } } },
    ] };
  });
  const sent = [];
  t.mock.method(mail, "getSender", () => "test@example.invalid");
  t.mock.method(mail, "getResend", () => ({ emails: { send: async (message, options) => {
    sent.push({ message, options });
    return { error: null };
  } } }));
  await dailyReport(new Date("2026-12-27T12:59:59Z"));
  await dailyReport(today);
  await dailyReport(today);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].message.to, "diego@bakano.ec");
  assert.equal(sent[0].options.idempotencyKey, "scarlett-resumen-2026-12-27");
  assert.match(sent[0].message.text, /Total aprobado \$37.00.*\n.*meta \/ SC1/);
  assert.match(sent[0].message.text, /Aperturas 8.*Escritura iniciada 5.*Envíos aceptados 3/);
  assert.match(sent[0].message.text, /Total aprobado \$0.00.*\n.*297.00.*Pendiente/);
  assert.doesNotMatch(sent[0].message.text, /private/);
});

test("el aviso de cada intento se reintenta con la misma clave y incluye el nombre y excluye pruebas e identificadores", async t => {
  const tx = "prod-vip-" + randomBytes(16).toString("hex");
  const messages = [];
  let pending = true;
  t.mock.method(Payment, "findOne", filter => {
    assert.equal(filter.environment, "prod");
    assert.deepEqual(filter.isTrial, { $ne: true });
    return { lean: async () => pending ? { createdAt: new Date("2026-12-26T21:02:34Z"), plan: "monthly", amount: 37, coachingCheckout: { basics: { name: "Ana Pérez" } } } : null };
  });
  t.mock.method(ConversionVisit, "findOne", () => ({ maxTimeMS() { return this }, lean: async () => ({ channel: "meta", creative: "SC20" }) }));
  t.mock.method(Payment, "updateOne", async (_, update) => { pending = update.$set.checkoutNotice !== "sent"; });
  t.mock.method(mail, "getSender", () => "test@example.invalid");
  t.mock.method(mail, "getResend", () => ({ emails: { send: async (message, options) => {
    messages.push({ message, key: options.idempotencyKey });
    return { error: messages.length === 1 ? {} : null };
  } } }));
  process.env.VERCEL_ENV = "preview";
  await deliverCheckoutNotice(tx);
  assert.equal(messages.length, 0);
  process.env.VERCEL_ENV = "production";
  await assert.rejects(deliverCheckoutNotice(tx));
  assert.equal(pending, true);
  await deliverCheckoutNotice(tx);
  await deliverCheckoutNotice(tx);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], messages[1]);
  assert.equal(messages[1].message.to, "diego@bakano.ec");
  assert.match(messages[1].message.text, /16:02:34/);
  assert.match(messages[1].message.text, /SC20/);
  assert.match(messages[1].message.text, /Nombre: Ana Pérez/);
  assert.doesNotMatch(messages[1].message.text, /prod-vip/);
});

test("el panel muestra el titular y la atribución sin revelar identificadores ni datos de tarjeta", async t => {
  const createdAt = new Date("2026-12-26T21:02:34Z");
  const clientTransactionId = "prod-vip-" + randomBytes(16).toString("hex");
  const attempt = require("node:crypto").createHash("sha256").update(clientTransactionId).digest("hex");
  const payment = { createdAt, clientTransactionId, plan: "monthly", amount: 37, status: "pending", user: "private" };
  const query = rows => ({ sort() { return this }, limit() { return this }, maxTimeMS() { return this }, lean: async () => rows });
  t.mock.method(Payment, "find", filter => {
    assert.equal(filter.environment, "prod");
    assert.equal(filter.createdAt.$gte.toISOString(), "2026-11-27T05:00:00.000Z");
    return query([{ ...payment, payerName: "María León", coachingCheckout: { basics: { name: "Ana" } } }, { ...payment, clientTransactionId: "unattributed" },
      { ...payment, clientTransactionId: "fallback", coachingCheckout: { origin: { channel: "meta", creative: "SC13" } } }]);
  });
  t.mock.method(ConversionVisit, "find", () => query([{ attempts: [attempt], creative: "SC20", channel: "meta" }]));
  const result = await recentCheckouts(new Date("2026-12-26T22:00:00Z"));
  const safe = { createdAt, plan: "monthly", amount: 37, status: "pending" };
  assert.deepEqual(result, [{ ...safe, payerName: "María León", creative: "SC20", channel: "meta" }, safe, { ...safe, creative: "SC13", channel: "meta" }]);
});

const headers = { origin: "https://scarlettcordova.com", "user-agent": "Mozilla/5.0", "content-type": "application/json" };
async function api(t) {
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port + "/api";
}
const view = { event: "view", visitId: randomUUID() };

test("los códigos de campaña admiten uno o dos dígitos sin aceptar datos personales", () => {
  const tagged = { ...view, focus: "gym", channel: "meta" };
  for (const creative of ["L1", "SC1", "SC2", "SC13", "SC16", "SC20", "SC21", "SC22V", "general"]) {
    assert.equal(validEvent({ ...tagged, creative }), true, creative);
  }
  for (const creative of ["SC0", "SC01", "SC100", "SC23V", "SC22V@example.com", "SC16@example.com", "SC16.1"]) {
    assert.equal(validEvent({ ...tagged, creative }), false, creative);
  }
});

const experiment = { ...view, focus: "gluteos", channel: "meta", creative: "SC22V", experiment: "monthly-offer" };

test("la prueba de oferta exige opt-in explícito de los seis anuncios de Meta", () => {
  for (const creative of ["SC13", "SC16", "SC20", "SC22V", "SC23", "SC24"]) {
    assert.equal(validEvent({ ...experiment, creative }), true, creative);
  }
  for (const invalid of [
    { ...experiment, creative: "SC1" }, { ...experiment, channel: "email" },
    { ...experiment, focus: "otro" }, { ...experiment, experiment: "other" },
    { ...experiment, layout: "offer" }, { ...experiment, email: "x@example.invalid" },
    { ...view, experiment: "monthly-offer" }, { ...view, event: "select", plan: "monthly", experiment: "monthly-offer" },
  ]) assert.equal(validEvent(invalid), false);
});

test("el orden es estable, independiente del texto y no incorpora visitas anteriores", async t => {
  const now = new Date("2026-12-29T16:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: +now });
  const decision = { since: "2026-12-26", active: "clarity", stage: "winner" };
  t.mock.method(ConversionReview, "findOne", () => ({ sort() { return this; }, lean: async () => ({
    decision, _id: "presale:2026-12-29",
  }) }));
  const visits = new Map();
  t.mock.method(ConversionVisit, "findOneAndUpdate", ({ _id }, { $setOnInsert }, options) => {
    assert.equal(options.upsert, true);
    if (!visits.has(_id)) visits.set(_id, $setOnInsert);
    return { lean: async () => visits.get(_id) };
  });
  const send = async body => {
    const response = await fetch(url + "/coaching/conversion", { method: "POST", headers, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const url = await api(t);
  process.env.VERCEL_ENV = "production";
  const legacy = { ...experiment, visitId: randomUUID() };
  const { experiment: _, ...oldView } = legacy;
  assert.deepEqual(await send(oldView), { variant: "clarity" });
  assert.deepEqual(await send(legacy), { variant: "clarity" });
  const assigned = await send(experiment);
  assert.equal(assigned.variant, "clarity");
  assert.ok(["sample", "offer"].includes(assigned.layout));
  assert.deepEqual(await send({ ...experiment, visitId: experiment.visitId.toUpperCase() }), assigned);
  assert.deepEqual(await send({ ...oldView, visitId: experiment.visitId }), { variant: "clarity" });
  assert.equal(visits.size, 2);
});

test("el formulario solo mide etapas anónimas y conserva los pasos cuando llegan fuera de orden", async t => {
  t.mock.method(ConversionReview, "findOne", () => ({ sort() { return this; }, lean: async () => ({ decision: { since: "2026-12-27" } }) }));
  const data = {};
  t.mock.method(ConversionVisit, "findOneAndUpdate", (filter, update, options) => {
    assert.equal(options.upsert, undefined);
    assert.equal(filter._id.length, 64);
    Object.assign(data, update.$set);
    return { lean: async () => ({ variant: "control" }) };
  });
  for (const event of ["guideSubmitted", "guideOpened", "guideStarted"]) {
    const body = { ...view, event };
    assert.equal(validEvent(body), true);
    assert.equal(validEvent({ ...body, email: "x@example.invalid" }), false);
    await recordEvent(body, new Date("2026-12-27T16:00:00Z"));
  }
  assert.deepEqual(data, { guideOpened: true, guideStarted: true, guideSubmitted: true });
});

test("preview, QA, privacy, invalid events and unauthenticated admin requests never reach Mongo", async t => {
  const url = await api(t);
  const request = (body, extra = {}, query = "") => fetch(url + "/coaching/conversion" + query,
    { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  process.env.VERCEL_ENV = "preview";
  assert.equal((await request(view)).status, 403);
  process.env.VERCEL_ENV = "production";
  for (const extra of [{ DNT: "1" }, { "Sec-GPC": "1" }, { "user-agent": "HeadlessChrome" },
    { "user-agent": "Googlebot" }, { origin: "https://scarlett-academy-frontapp.vercel.app" }]) {
    assert.equal((await request(view, extra)).status, 403);
  }
  assert.equal((await request(view, {}, "?qa=1")).status, 403);
  for (const invalid of [{ event: "view", visitId: "bad" }, { ...view, event: "select", plan: "reto" },
    { ...view, event: "purchase" }, { ...view, variant: "action" }, { ...view, email: "a" },
    { ...view, focus: "gym", channel: "meta", creative: "a@example.com" }]) {
    assert.equal((await request(invalid)).status, 400);
  }
  assert.equal((await request({ ...view, payload: "x".repeat(600) })).status, 413);
  assert.equal((await fetch(url + "/admin/conversion")).status, 401);
  assert.equal((await fetch(url + "/health")).status, 503);
});

test("atomic review, anonymous attribution, repeat checkouts, separate offers and intervals", {
  skip: !process.env.MONGOD_BINARY, timeout: 30000,
}, async t => {
  await isolatedMongo(t, [ConversionVisit, ConversionReview]);
  const url = await api(t);
  process.env.VERCEL_ENV = "production";
  const pending = [];
  globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ waitUntil: p => pending.push(p) }) };
  const send = body => fetch(url + "/coaching/conversion", { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await fetch(url + "/health")).status, 200);
  const select = { ...view, event: "select", plan: "semester" };
  assert.equal((await send(select)).status, 404);
  const tagged = { ...view, focus: "gluteos", channel: "meta", creative: "L1" };
  const results = await Promise.all(Array.from({ length: 8 }, () => send(tagged).then(r => r.json())));
  for (const result of results) assert.deepEqual(result, { data: { variant: "control" } });
  assert.equal(await ConversionReview.countDocuments(), 1);
  assert.equal((await send({ ...select, plan: "monthly" })).status, 200);
  await send({ ...select, plan: "quarterly" });
  const tx = "prod-vip-" + randomBytes(16).toString("hex");
  const presale = (await summary()).offer === "presale";
  trackCheckout(view.visitId, tx.replace("prod", "test"), presale);
  assert.equal(pending.length, 0);
  trackCheckout(view.visitId, tx, presale);
  trackCheckout(view.visitId, "prod-vip-" + randomBytes(16).toString("hex"), presale);
  await Promise.all(pending);
  trackPurchase(tx);
  trackPurchase(tx);
  await Promise.all(pending);
  const saved = await ConversionVisit.findOne().lean();
  assert.equal(saved.selectedPlan, "monthly");
  assert.equal(saved.attempts.length, 2);
  assert.ok(!JSON.stringify(saved).includes(tx) && !JSON.stringify(saved).includes(view.visitId));
  assert.deepEqual((await summary()).stats.control, { views: 1, selections: 1, checkouts: 1, purchases: 1 });
  assert.deepEqual((await summary()).links, [{
    focus: "gluteos", channel: "meta", creative: "L1", views: 1, selections: 1, checkouts: 1, purchases: 1,
    guideOpened: 0, guideStarted: 0, guideSubmitted: 0,
  }]);
  const regular = new Date("2027-01-12T05:00:00Z");
  const before = new Date(+regular - 1);
  const empty = { views: 0, selections: 0, checkouts: 0, purchases: 0 };
  assert.deepEqual((await summary(before)).layouts, { sample: empty, offer: empty });
  const participant = { ...experiment, visitId: randomUUID() };
  const assignedLayout = await recordEvent(participant, before);
  assert.ok(["offer", "sample"].includes(assignedLayout.layout));
  assert.deepEqual(await recordEvent(participant, before), assignedLayout);
  await recordEvent({ ...select, visitId: participant.visitId }, before);
  const visit = await ConversionVisit.findOne({ layout: assignedLayout.layout }).lean();
  await ConversionVisit.updateOne({ _id: visit._id }, { $set: { attempts: ["a", "b"], purchased: true } });
  const layoutReport = (await summary(before)).layouts;
  assert.deepEqual(layoutReport[assignedLayout.layout], { views: 1, selections: 1, checkouts: 1, purchases: 1 });
  assert.deepEqual(layoutReport[assignedLayout.layout === "offer" ? "sample" : "offer"], empty);
  if (+new Date() < +regular) {
    assert.equal((await summary(regular)).stats.control.views, 0);
    assert.equal((await summary(new Date(+regular - 1))).offer, "presale");
  }
  const day = new Date(Math.max(Date.now(), +regular));
  assert.equal(await recordEvent(participant, day), "control");
  assert.deepEqual((await summary(day)).layouts, layoutReport);
  await recordEvent(view, day);
  const since = (await summary(day)).decision.since;
  await ConversionVisit.insertMany(Array.from({ length: 500 }, () => ({
    _id: randomBytes(32).toString("hex"), offer: "regular", since, day: since, variant: "control",
  })));
  const next = new Date(+day + 8 * 86400000);
  const assigned = await recordEvent(view, next);
  assert.equal(await recordEvent(view, next), assigned);
  const report = await summary(next);
  assert.equal(report.decision.stage, "testing");
  assert.equal(report.stats[assigned].views, 1);
  assert.equal(report.stats[assigned].purchases, 0);
});
