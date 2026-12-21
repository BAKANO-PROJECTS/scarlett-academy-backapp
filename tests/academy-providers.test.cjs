const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Environment, Type } = require("@apple/app-store-server-library");
const { randomBytes } = require("node:crypto");
const axios = require("axios");
const service = require("../dist/services/academyProviders");
const { AcademyTopUp } = require("../dist/models/AcademyTopUp");
const wallet = require("../dist/services/academyWallet");

const user = "1234567890abcd1234567890";
const pack = { id: "test.pack", credits: 3, cents: 450 };
process.env.ACADEMY_CREDIT_PACKS = JSON.stringify([pack]);

test("Apple requiere el producto, entorno, cantidad y cuenta de la compra", async () => {
  const env = Environment.PRODUCTION;
  const tx = {
    transactionId: "123456", productId: pack.id, quantity: 1, type: Type.CONSUMABLE,
    appAccountToken: service.accountToken(user), bundleId: "com.scarlettcordova.academy", environment: env,
  };
  assert.equal(service.validateApple(user, tx, env).credits, 3);
  for (const fields of [
    { quantity: 2 }, { environment: Environment.SANDBOX }, { productId: "otro" },
    { revocationDate: Date.now() }, { appAccountToken: service.accountToken("otra") },
    { type: Type.NON_CONSUMABLE }, { bundleId: "otra" }, { transactionId: "" },
  ]) assert.throws(() => service.validateApple(user, { ...tx, ...fields }, env), { status: 400 });
  process.env.ACADEMY_APPLE_ID = "1234567890";
  process.env.VERCEL_ENV = "production";
  await assert.rejects(service.redeemApple(user, "no-es-una-compra"), { status: 400 });
});

test("PayPhone genera un enlace de un solo uso y solo acredita la operación confirmada", async t => {
  for (const url of ["http://payphone.app/", "https://payphone.app.otro.test/", "https://user@payphone.app/"]) {
    assert.throws(() => service.paymentURL(url));
  }
  process.env.ACADEMY_PAYPHONE_LINK_TOKEN = randomBytes(16).toString("hex");
  process.env.ACADEMY_PAYPHONE_LINK_STORE_ID = "test";
  let saved;
  const grants = [];
  t.mock.method(axios, "post", async (_, data) => {
    assert.equal(data.amount, pack.cents);
    assert.equal(data.oneTime, true);
    assert.equal(data.isAmountEditable, false);
    return { data: "https://payphone.app/demo" };
  });
  t.mock.method(AcademyTopUp, "countDocuments", async () => 0);
  t.mock.method(AcademyTopUp, "create", async row => { saved = row; });
  const { id } = await service.createLink(user, pack.id);
  await assert.rejects(service.createLink(user, "otro"), { status: 400 });
  t.mock.method(AcademyTopUp, "findOne", query => ({
    lean: async () => query.userId === user && query._id === saved._id ? saved : null,
  }));
  t.mock.method(AcademyTopUp, "updateOne", async () => { saved.paid = true; });
  t.mock.method(wallet, "credit", async (...args) => { grants.push(args); });
  const tx = { statusCode: 1, amount: pack.cents, currency: "USD", clientTransactionId: id, transactionId: 245 };
  t.mock.method(axios, "get", async () => ({ data: [tx] }));
  await assert.rejects(service.checkLink("otra", id), { status: 404 });
  assert.equal(await service.checkLink(user, id), false);
  tx.statusCode = 3;
  for (const [key, wrong] of [["amount", 0], ["currency", "EUR"], ["clientTransactionId", "otro"], ["storeId", "otra"]]) {
    const previous = tx[key];
    tx[key] = wrong;
    await assert.rejects(service.checkLink(user, id), { status: 409 });
    tx[key] = previous;
  }
  assert.equal(grants.length, 0);
  assert.equal(await service.checkLink(user, id), true);
  assert.equal(await service.checkLink(user, id), true);
  assert.deepEqual(grants, [[user, "payphone:245", 3]]);
});
