// pnpm build && node --test tests/coaching-launch.test.cjs
// Runs against the compiled services and in-memory fixtures. Never opens a database or payment session.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { Setting } = require("../dist/models/Setting");
const { User } = require("../dist/models/User");
const { Payment } = require("../dist/models/Payment");
const { Subscription } = require("../dist/models/Subscription");
const { CoachingIntake } = require("../dist/models/CoachingIntake");
const { TrainingPlan } = require("../dist/models/TrainingPlan");
const { listPlans, checkoutDirect, completePaidIntake, checkout } = require("../dist/services/coaching.service");
const { confirmDirect } = require("../dist/services/coaching/confirmation");
const { applyCoachingAccess } = require("../dist/services/coaching/access");
const { createFromConfirmation } = require("../dist/services/subscription.service");

const opening = new Date("2027-01-11T05:00:00Z");
const closing = new Date("2027-01-12T05:00:00Z");
const origin = "http://localhost:5173";
const details = {
  email: "example@example.invalid", name: "Example Test", country: "Ecuador", city: "Guayaquil",
  trial: false, acceptedTerms: true, acceptedRecurring: true,
};
const presale = [["quarterly", 97, 3], ["semester", 177, 6], ["annual", 297, 12]];
const regular = [["monthly", 37, 1], ["quarterly", 111, 3], ["semester", 246, 6], ["annual", 397, 12]];
const catalog = response => response.plans.filter(p => p.available).map(p => [p.id, p.price, p.months]);

process.env.VERCEL_ENV = "test";
delete process.env.COACHING_NOTIFY_EMAIL;
process.env.PAYPHONE_TEST_STORE_ID = "fixture";
process.env.PAYPHONE_TEST_TOKEN = randomBytes(16).toString("hex");
process.env.PAYPHONE_TEST_CODING_PASSWORD = randomBytes(16).toString("hex");

test("defaults, previous persisted launch and later admin edits", async t => {
  let value;
  t.mock.method(Setting, "findOne", () => ({ lean: async () => ({ value }) }));
  const beforeClose = new Date(+closing - 1);
  for (const stored of [undefined, {
    regular: { monthly: 37, semester: 246, annual: 397 },
    presale: { deadline: "2027-01-12T04:59:59.000Z", prices: { annual: 297 }, onlyPresale: true },
  }]) {
    value = stored;
    const last = await listPlans(beforeClose);
    assert.deepEqual(catalog(last), presale);
    assert.equal(last.trialDays, 0);
    assert.equal(last.presale.active, true);
    const next = await listPlans(closing);
    assert.deepEqual(catalog(next), regular);
    assert.equal(next.presale.active, false);
    assert.equal(next.plans.some(p => p.isPresale), false);
  }
  value.regular.quarterly = 111;
  assert.deepEqual(catalog(await listPlans(opening)), [["annual", 297, 12]]);
});

test("checkout, amount, questionnaire, access and renewal use the selected plan", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: +opening - 86400000 });
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  const user = new User({ ...details, role: "user", isVerified: true, subscriptionStatus: "none" });
  let payment;
  let intake;
  t.mock.method(User, "findOne", () => ({ select: async () => user, then: resolve => resolve(user) }));
  t.mock.method(User, "findById", () => ({ select: async () => user }));
  t.mock.method(Payment, "create", async data => { payment = new Payment(data); await payment.validate(); });
  t.mock.method(Payment, "findOne", query => {
    assert.ok(query.plan.$in.includes(payment.plan));
    return { sort: () => ({ select: fields => {
      assert.ok(fields.split(" ").includes("plan"));
      return { lean: async () => payment.toObject() };
    } }) };
  });
  t.mock.method(Subscription, "updateMany", async () => ({ modifiedCount: 0 }));
  t.mock.method(Subscription, "create", async value => {
    const sub = new Subscription(value);
    await sub.validate();
    return sub;
  });
  t.mock.method(CoachingIntake, "exists", async () => null);
  t.mock.method(CoachingIntake, "create", async value => {
    intake = new CoachingIntake(value);
    await intake.validate();
    return intake;
  });
  t.mock.method(TrainingPlan, "findOne", async () => ({}));

  const order = (plan, expectedPrice, changes = {}) => checkoutDirect({ ...details, plan, expectedPrice, ...changes }, origin);
  await assert.rejects(order("monthly", 37), { status: 409 });
  await assert.rejects(order("quarterly", 97, { trial: true }), { status: 409 });
  await assert.rejects(order("semester", 177, { acceptedRecurring: false }), { status: 400 });
  await assert.rejects(order("reto", 97), { status: 400 });
  await assert.rejects(order("annual", 1), { status: 409 });
  assert.equal(payment, undefined);

  for (const [plan, price, months] of presale) {
    user.accessUntil = null;
    user.subscriptionStatus = "none";
    const box = await order(plan, price);
    assert.equal(box.amount, price * 100);
    assert.equal(box.accessMonths, months);
    assert.equal(box.isPresale, true);
    assert.equal(payment.plan, plan);
    assert.equal(payment.amount, price);
    await assert.rejects(confirmDirect(payment, 1, {
      statusCode: 3, clientTransactionId: payment.clientTransactionId, currency: "USD", amount: price * 100 - 1,
    }), { status: 409 });
    applyCoachingAccess(user, payment);
    const expiry = new Date(opening);
    expiry.setUTCMonth(expiry.getUTCMonth() + months);
    assert.deepEqual(user.accessUntil, expiry);
    const sub = await createFromConfirmation(payment, {
      email: details.email, phoneNumber: "00000000", document: "0000", optionalParameter4: details.name,
    }, "fixture", expiry);
    assert.equal(sub.plan, plan);
    assert.equal(sub.amountCents, price * 100);
    assert.equal(sub.intervalMonths, months);
    assert.deepEqual(sub.nextChargeAt, expiry);
    await completePaidIntake(String(user._id), {
      basics: { age: 29, heightCm: 170, weightKg: 60, whatsapp: "00000000" },
      answers: { goal: "strength", bodyResponse: "unknown", experience: "never", place: "gym",
        days: "4", conditions: ["none"], food: "ok_needs_order", blocker: "time" },
    });
    assert.equal(intake.chosenPlan, plan);
  }
  user.accessUntil = null;
  user.subscriptionStatus = "none";
  t.mock.timers.setTime(+closing);
  await assert.rejects(order("quarterly", 97), { status: 409 });
  for (const [plan, price, months] of regular) {
    const box = await order(plan, price);
    assert.equal(box.amount, price * 100);
    assert.equal(box.isPresale, false);
    assert.equal(box.accessMonths, months);
  }
});

test("saved intake checks the amount again when the price changes", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: +closing });
  t.mock.method(Setting, "findOne", () => ({ lean: async () => null }));
  t.mock.method(CoachingIntake, "findById", async () => ({ status: "submitted" }));
  await assert.rejects(checkout("a".repeat(24), "semester", true, origin, null, true, undefined, false, 177), { status: 409 });
});
