const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { createApp } = require("../dist/app");
const { isolatedMongo } = require("./isolated-mongo.cjs");
const { PresaleReminder, reminderId } = require("../dist/models/PresaleReminder");
const { CoachingIntake } = require("../dist/models/CoachingIntake");
const { Payment } = require("../dist/models/Payment");
const { User } = require("../dist/models/User");
const { HOUR, nextReminder, reminderMessage, nextGuidance, nextCheckout, GUIDANCE, DIRECT_GUIDANCE, REGISTRATION_GUIDANCE } = require("../dist/config/presaleReminders");
const { listPlans } = require("../dist/services/coaching/pricing");
const { Setting } = require("../dist/models/Setting");
const { parseRequest, requestReminders, dispatchReminders, notePurchase, reminderSummary, prioritizePendingCheckouts } =
  require("../dist/services/presaleReminders.service");
const client = require("../dist/helpers/email/client");

const opening = new Date("2027-01-11T05:00:00Z");
const end = +opening + 24 * HOUR - 1;
const first = new Date("2026-12-23T17:00:00Z");
const request = { email: "Lead@Example.invalid ", source: "checkout", consent: true, plan: "quarterly" };
const headers = { "x-qa": "1", origin: "https://scarlettcordova.com", "content-type": "application/json" };

test("una solicitud requiere acción expresa, origen compatible y correo individual", async t => {
  assert.equal(parseRequest({ ...request, plan: "monthly" }).plan, "monthly");
  for (const invalid of [{ consent: false }, { consent: "true" }, { plan: "invalid" },
    { plan: "reto" }, { source: "plans" }, { email: ["a@b.ec"] }, { email: "name@example.org,other@example.org" }]) {
    assert.throws(() => parseRequest({ ...request, ...invalid }), { status: 400 });
  }
  assert.equal(parseRequest(request).email, "lead@example.invalid");
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/coaching/reminders";
  const submit = () => fetch(url, { method: "POST", headers, body: JSON.stringify(request) });
  process.env.VERCEL_ENV = "preview";
  assert.equal((await submit()).status, 403);
  process.env.VERCEL_ENV = "production";
  assert.equal((await fetch(url + "/dispatch")).status, 401);
  assert.equal((await fetch(url + "/baja?t=invalido")).status, 404);
  assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify({ ...request, consent: false }) })).status, 400);
});

test("cinco hitos como máximo, con 12 h entre envíos hasta el último minuto de preventa", async t => {
  for (let h = 0; h <= 600; h++) {
    const consentAt = new Date(end - h * HOUR);
    let sent = consentAt;
    let step = 1;
    for (;;) {
      const next = nextReminder({ consentAt, step }, sent, end);
      if (!next) break;
      assert.ok(next.step > step && next.step <= 5);
      assert.ok(next.at - sent >= 12 * HOUR && next.at < end);
      sent = new Date(next.at);
      step = next.step;
    }
    if (h < 18) assert.equal(step, 1);
    if (h > 160) assert.equal(step, 5);
  }
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  const catalog = await listPlans(first);
  const notice = reminderMessage({ step: 1 }, catalog, first, end);
  assert.ok(notice.ctaUrl.endsWith("#precios"));
  assert.match(notice.copy.paragraphs.join(" "), /97.*297.*11 de enero/);
  assert.match(reminderMessage({ step: 5 }, catalog, opening, end).copy.paragraphs.join(" "), /se aprueba el pago/);
});

test("la baja desde cualquiera de los dos correos detiene ambos seguimientos y conserva la fecha", async t => {
  const { unsubscribeReminder } = require("../dist/services/presaleReminders.service");
  const { unsubscribe } = require("../dist/services/coaching.service");
  const { sendCoachingFollowUpEmail } = require("../dist/helpers/email/coaching");
  const email = "lead@example.invalid";
  const token = randomBytes(32).toString("hex");
  const intakeToken = randomBytes(16).toString("hex");
  const id = randomBytes(12).toString("hex");
  const url = "https://scarlettcordova.com/api/coaching/reminders/baja?t=" + token;
  let mail;
  t.mock.method(client, "getSender", () => "test@example.invalid");
  t.mock.method(client, "getResend", () => ({ emails: { send: async input => {
    mail = input;
    return { error: null };
  } } }));
  await sendCoachingFollowUpEmail({ to: email, day: 1, unsubscribeUrl: url, ctaUrl: "https://scarlettcordova.com",
    copy: { subject: "Guía", title: "Guía", paragraphs: [], cta: "Ver mi plan" } });
  assert.ok(mail.html.includes('href="' + url + '"'));
  assert.match(mail.html, />Desactivar correos de seguimiento<\/a>/);
  assert.equal(mail.headers["List-Unsubscribe"], "<" + url + ">");
  const writes = [];
  t.mock.method(PresaleReminder, "findOne", query => ({ lean: async () =>
    query.token === token ? { email, unsubscribedAt: first } : null }));
  t.mock.method(CoachingIntake, "findById", async () => ({
    basics: { email }, followUp: { token: intakeToken, unsubscribedAt: first },
  }));
  t.mock.method(PresaleReminder, "updateMany", async (filter, change) => {
    assert.deepEqual(filter, { email, unsubscribedAt: null });
    assert.deepEqual(change.$set, { unsubscribedAt: first, nextAt: null, stopped: "unsubscribe" });
    writes.push("preventa");
  });
  t.mock.method(CoachingIntake, "updateMany", async (filter, change) => {
    assert.equal(filter["basics.email"], email);
    assert.equal(filter["followUp.unsubscribedAt"], null);
    assert.equal(change.$set["followUp.unsubscribedAt"], first);
    writes.push("asesoría");
  });
  assert.equal(await unsubscribeReminder("0".repeat(64)), false);
  await assert.rejects(unsubscribe(id, "incorrecto"), { status: 404 });
  assert.deepEqual(writes, []);
  assert.equal(await unsubscribeReminder(token), true);
  await unsubscribe(id, intakeToken);
  assert.deepEqual(writes, ["preventa", "asesoría", "preventa", "asesoría"]);
});

test("captura y envíos con Mongo aislado y proveedor simulado", {
  skip: !process.env.MONGOD_BINARY, timeout: 30000,
}, async t => {
  await isolatedMongo(t, [PresaleReminder, CoachingIntake, User, Payment]);
  process.env.VERCEL_ENV = "production";
  process.env.CRON_SECRET = randomBytes(32).toString("hex");
  process.env.RESEND_API_KEY = randomBytes(16).toString("hex");
  process.env.RESEND_FROM_EMAIL = "test@example.invalid";
  const sent = [], keys = [];
  let fail = false;
  t.mock.method(client, "getResend", () => ({ emails: { send: async (mail, options) => {
    keys.push(options.idempotencyKey);
    if (fail) return { error: { message: "simulado" } };
    sent.push(mail);
    return { error: null };
  } } }));
  t.mock.timers.enable({ apis: ["Date"], now: +first });
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/coaching/reminders";
  const submit = body => fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  const results = await Promise.all(Array.from({ length: 6 }, () => submit(request)));
  assert.deepEqual(results.map(r => r.status), Array(6).fill(202));
  assert.equal(await PresaleReminder.countDocuments(), 1);
  const dispatch = () => fetch(url + "/dispatch", { headers: { authorization: "Bearer " + process.env.CRON_SECRET } });
  await Promise.all([dispatch(), dispatch()]);
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /asesorias\?comprar=quarterly/);
  assert.match(sent[0].html, /\$97/);
  assert.doesNotMatch(sent[0].html, /\$297/);
  assert.ok(!sent[0].html.includes(sent[0].to));
  const baja = new URL(sent[0].headers["List-Unsubscribe"].slice(1, -1));
  assert.equal(sent[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  for (const time of [+first + 24 * HOUR, +first + 72 * HOUR, end + 1 - 36 * HOUR, end + 1 - 6 * HOUR]) {
    await dispatchReminders(() => new Date(time));
  }
  assert.equal(sent.length, 5);
  assert.equal(new Set(keys).size, 5);
  assert.equal((await reminderSummary()).active, 0);
  assert.equal((await fetch(url + "/baja" + baja.search, { method: "POST" })).status, 200);

  const again = { ...request, email: "other@example.invalid" };
  assert.equal((await submit(again)).status, 202);
  const lead = await PresaleReminder.findById(reminderId(again.email));
  assert.equal((await fetch(url + "/baja?t=" + lead.token)).status, 200);
  await submit(again);
  await requestReminders({ ...request, email: "buyer@example.invalid" }, "local", first);
  await notePurchase("buyer@example.invalid", first);
  await requestReminders({ ...request, email: "paid@example.invalid" }, "local", first);
  await User.collection.insertOne({ email: "paid@example.invalid", accessUntil: opening });
  await requestReminders({ ...request, email: "old@example.invalid" }, "local", first);
  await CoachingIntake.collection.insertOne({ basics: { email: "old@example.invalid" }, followUp: { unsubscribedAt: first } });
  await dispatchReminders(() => first);
  assert.equal(sent.length, 5);
  assert.deepEqual(await reminderSummary(first), { requested: 5, sent: 5, active: 0, unsubscribed: 2, failed: 0, purchased: 1, confirmed: 0, replies: 0 });

  await requestReminders({ ...request, email: "retry@example.invalid" }, "local", first);
  fail = true;
  assert.equal((await dispatchReminders(() => first)).failed, 1);
  fail = false;
  assert.equal((await dispatchReminders(() => new Date(+first + HOUR))).sent, 1);
  assert.equal(keys.at(-1), keys.at(-2));
  await assert.rejects(requestReminders(request, "local", new Date(end + 1)), { status: 409 });
  assert.equal((await dispatchReminders(() => new Date(end + 1))).sent, 0);
});

test("guía confirmada, fechas separadas, precio vigente y cero envíos posteriores a una baja", async t => {
  const { confirmGuidance, stopOnReply } = require("../dist/services/presaleReminders.service");
  const lead = { ...request, consentVersion: GUIDANCE, focus: "gluteos", plan: "monthly", step: 1,
    token: randomBytes(32).toString("hex"), sentAt: [], _id: reminderId(request.email) };
  assert.equal(parseRequest(lead).consentVersion, GUIDANCE);
  assert.throws(() => parseRequest({ ...lead, focus: "invalid" }), { status: 400 });
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  const catalog = await listPlans(first);
  const initial = reminderMessage(lead, catalog, first, end);
  assert.ok(initial.ctaUrl.includes("/reminders/confirm?"));
  assert.equal(nextGuidance(lead, first, end), null);
  lead.confirmedAt = first;
  lead.step = 2;
  const visit = reminderMessage(lead, catalog, first, end);
  assert.equal(visit.replyTo, "scarlett@scarlettcordova.com");
  assert.match(visit.ctaUrl, /enfoque=gluteos.*plan=monthly.*utm_source=email/);
  assert.match(visit.copy.paragraphs.join(" "), /\$37.*semana extra/);
  assert.equal(nextGuidance(lead, first, end).at, +first + 48 * HOUR);
  lead.step = 5;
  const close = nextGuidance(lead, new Date(end - 72 * HOUR), end);
  assert.equal(close.at, end - 24 * HOUR);
  lead.closingAt = close.closingAt;
  assert.equal(nextGuidance(lead, new Date(close.at), end).at, close.at + 14 * 24 * HOUR);
  const after = new Date(end + 2 * HOUR);
  const regular = reminderMessage(lead, await listPlans(after), after, end);
  assert.doesNotMatch(regular.copy.paragraphs.join(" "), /semana extra|11 de enero|preventa/);
  t.mock.method(PresaleReminder, "updateOne", async (match, change) => {
    if (match.token) {
      assert.equal(match.repliedAt, null);
      assert.equal(change.$set.nextAt, first);
      assert.equal(change.$set.step, 2);
    } else {
      assert.equal(change.$set.nextAt, null);
      assert.equal(change.$set.stopped, "reply");
    }
    return { matchedCount: 1 };
  });
  t.mock.method(CoachingIntake, "updateMany", async (match, change) => {
    assert.equal(match["basics.email"], "lead@example.invalid");
    assert.equal(change.$set["followUp.unsubscribedAt"], first);
  });
  assert.ok(await confirmGuidance(lead.token, first));
  await stopOnReply(lead.email, first);
});

test("la casilla de autorización activa la guía sin confirmación adicional", async t => {
  const body = { ...request, consentVersion: DIRECT_GUIDANCE, focus: "casa", plan: "monthly" };
  assert.throws(() => parseRequest({ ...body, consent: false }), { status: 400 });
  process.env.CRON_SECRET = process.env.RESEND_API_KEY = process.env.GUIDANCE_REPLY_SECRET = "test-only";
  process.env.RESEND_FROM_EMAIL = "test@example.invalid";
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  t.mock.method(PresaleReminder, "countDocuments", () => ({ limit: async () => 0 }));
  t.mock.method(CoachingIntake, "exists", async () => null);
  t.mock.method(User, "findOne", () => ({ select() { return this; }, lean: async () => null }));
  let lead;
  t.mock.method(PresaleReminder, "updateOne", async (_, update) => {
    lead = update.$setOnInsert;
    return { upsertedCount: 1 };
  });
  const receipt = await requestReminders(body, "local", first);
  assert.equal(receipt.withdrawalToken, lead.token);
  assert.equal(lead.confirmedAt, first);
  assert.equal(lead.nextAt, first);
  const message = reminderMessage({ ...lead, _id: reminderId(lead.email) }, await listPlans(first), first, end);
  assert.equal(message.copy.subject, "Tu guía de pesas con Scarlett");
  assert.match(message.ctaUrl, /preventa\?enfoque=casa&plan=monthly/);
  assert.doesNotMatch(message.ctaUrl, /confirm|token/);
  assert.equal(nextGuidance(lead, first, end).at, +first + 48 * HOUR);
  const guide = { ...lead, consentVersion: "guia-pesas-v5", focus: "gluteos", _id: reminderId(lead.email) };
  const email = reminderMessage(guide, await listPlans(first), first, end);
  assert.match(email.copy.paragraphs.join(" "), /Hip thrust.*Corona.*\$37.*Reina.*\$97.*Reina VIP.*\$297/);
  assert.match(email.copy.subject, /rutina de ejemplo y los precios/);
  assert.equal(nextGuidance(guide, first, end).at, +first + 24 * HOUR);
});

test("la sesión por correo coincide con las respuestas y el pago pendiente tiene tres horarios", async t => {
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  const catalog = await listPlans(first);
  const reference = randomBytes(32).toString("hex");
  const lead = { _id: "guide", email: request.email, token: "private", confirmedAt: first, step: 2,
    consentVersion: "guia-pesas-v5", routineReference: reference, sentAt: [] };
  const mail = reminderMessage(lead, catalog, first, end, undefined,
    { place: "home_equipment", goal: "glutes", experience: "beginner", completedFirst: false });
  assert.match(mail.copy.paragraphs.join(" "), /Hip thrust con mancuerna.*1 × 8.*Peso muerto rumano con mancuernas.*Sentadilla sumo/);
  assert.equal(new URL(mail.ctaUrl).hash, "#r=" + reference);
  const started = new Date("2027-01-02T06:00:00-05:00");
  let slot = nextCheckout(started, started);
  const slots = [];
  while (slot) {
    slots.push((slot.getUTCHours() + 19) % 24);
    assert.ok(+slot < +started + 72 * HOUR);
    slot = nextCheckout(started, slot);
  }
  assert.deepEqual(slots, [9, 14, 19, 9, 14, 19, 9, 14, 19]);
  const followup = reminderMessage({ ...lead, checkoutStartedAt: started, step: 5, checkoutReminderAt: first },
    catalog, nextCheckout(started, started), end, "quarterly");
  assert.match(followup.ctaUrl, /comprar=quarterly/);
  assert.match(followup.copy.paragraphs.join(" "), /\$97/);
  assert.equal(followup.copy.cta, "Continuar mi pago");
});

test("un intento pendiente adelanta el próximo envío autorizado una hora después, sin reiniciar bajas", async t => {
  const now = new Date(+first + HOUR);
  const query = rows => ({ sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; }, lean: async () => rows });
  t.mock.method(Payment, "find", filter => {
    assert.equal(filter.status, "pending");
    assert.equal(+filter.createdAt.$lte, +first);
    return query([{ user: "one", createdAt: first }, { user: "one", createdAt: first }]);
  });
  t.mock.method(User, "find", () => query([{ _id: "one", email: request.email }]));
  const update = t.mock.method(PresaleReminder, "updateOne", async (filter, change) => {
    assert.equal(filter._id, reminderId(request.email));
    assert.ok(filter.consentVersion.$in.includes(REGISTRATION_GUIDANCE));
    assert.ok(filter.consentVersion.$in.includes("guia-pesas-v5"));
    assert.equal(filter.consentAt.$lte, first);
    assert.equal(filter.step.$gt, 2);
    for (const field of ["unsubscribedAt", "purchasedAt", "repliedAt", "checkoutReminderAt", "stopped"]) assert.equal(filter[field], null);
    assert.equal(change.$min.nextAt, now);
  });
  await prioritizePendingCheckouts(now);
  assert.equal(update.mock.callCount(), 1);
});

test("registro con consentimiento, un único recordatorio del plan pendiente y parada al pagar", async t => {
  const body = { ...request, consentVersion: REGISTRATION_GUIDANCE, plan: "monthly", focus: "gluteos" };
  assert.throws(() => parseRequest({ ...body, consent: false }), { status: 400 });
  process.env.CRON_SECRET = process.env.RESEND_API_KEY = process.env.GUIDANCE_REPLY_SECRET = "test-only";
  process.env.RESEND_FROM_EMAIL = "test@example.invalid";
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  t.mock.method(PresaleReminder, "countDocuments", () => ({ limit: async () => 0 }));
  t.mock.method(CoachingIntake, "exists", async () => null);
  t.mock.method(User, "findOne", () => ({ select() { return this; }, lean: async () => ({ _id: "user" }) }));
  let paid = false;
  t.mock.method(Payment, "exists", async filter => paid && filter.status === "approved");
  const pending = t.mock.method(Payment, "findOne", filter => {
    assert.equal(filter.environment, "prod");
    assert.equal(filter.status, "pending");
    assert.equal(+filter.createdAt.$gte, +first);
    return { select() { return this; }, sort() { return this; }, lean: async () => ({ plan: "quarterly" }) };
  });
  let lead;
  t.mock.method(PresaleReminder, "updateOne", async (_, update) => {
    if (update.$setOnInsert) lead = update.$setOnInsert;
    else Object.assign(lead, update.$set);
    if (update.$push) lead.sentAt.push(update.$push.sentAt);
    return { upsertedCount: 1 };
  });
  t.mock.method(PresaleReminder, "exists", async () => true);
  t.mock.method(PresaleReminder, "findOneAndUpdate", filter => ({
    lean: async () => lead.nextAt && lead.nextAt <= filter.nextAt.$lte ? lead : null,
  }));
  const sent = [];
  t.mock.method(client, "getResend", () => ({ emails: { send: async mail => {
    sent.push(mail);
    return { error: null };
  } } }));
  await requestReminders(body, "local", first);
  assert.equal(lead.confirmedAt, first);
  for (const [day, next] of [[0, 1], [1, 3], [3, 6], [6, 13]]) {
    await dispatchReminders(() => new Date(+first + day * 24 * HOUR));
    assert.equal(+lead.nextAt, +first + next * 24 * HOUR);
  }
  assert.equal(sent.length, 4);
  assert.match(sent[0].html, /enfoque=gluteos.*#plan/);
  assert.match(sent[1].html, /comprar=quarterly.*registro_pendiente/);
  assert.match(sent[1].html, /Continuar mi registro/);
  assert.match(sent[1].html, /Puedes cancelar la renovación cuando quieras/);
  assert.match(sent[1].html, /Conservas el acceso hasta el final del período que ya pagaste/);
  assert.match(sent[0].html, /Mi cuenta → Pagos/);
  assert.match(sent[1].html, /\$97/);
  assert.equal(pending.mock.callCount(), 1);
  assert.equal(lead.plan, "quarterly");
  assert.ok(sent.every(mail => mail.replyTo === "scarlett@scarlettcordova.com" && mail.headers["List-Unsubscribe"]));
  assert.ok(sent.slice(2).every(mail => mail.html.includes("Registrarme")));
  paid = true;
  await dispatchReminders(() => lead.nextAt);
  assert.equal(lead.stopped, "suppressed");
  assert.equal(sent.length, 4);
});

test("un correo entrante solo puede pausar avisos desde el canal autenticado", async t => {
  process.env.VERCEL_ENV = "production";
  process.env.GUIDANCE_REPLY_SECRET = randomBytes(32).toString("hex");
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/coaching/reminders";
  const reply = auth => fetch(url + "/reply", { method: "POST", headers: { ...headers, authorization: auth },
    body: JSON.stringify({ email: "lead@example.invalid" }) });
  assert.equal((await reply("Bearer invalid")).status, 401);
  const token = randomBytes(32).toString("hex");
  assert.equal((await fetch(url + "/confirm?t=" + token)).status, 200);
  const stop = t.mock.method(PresaleReminder, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(CoachingIntake, "updateMany", async () => ({ matchedCount: 0 }));
  assert.equal((await reply("Bearer " + process.env.GUIDANCE_REPLY_SECRET)).status, 204);
  assert.equal(stop.mock.callCount(), 1);
});
