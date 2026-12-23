const test = require("node:test");
const assert = require("node:assert/strict");
const { cloudinary } = require("../dist/config/cloudinary");
const { Payment } = require("../dist/models/Payment");
const { paidWelcome, memberWelcome } = require("../dist/services/coaching/welcome");

test("bienvenida privada solo con compra válida, vigente y de larga duración", async t => {
  const until = new Date(Date.now() + 86400000);
  const sale = { environment: "prod", plan: "semester", status: "approved" };
  t.mock.method(cloudinary, "config", () => ({ cloud_name: "kyt3rjjz", api_key: "fixture", api_secret: "fixture" }));
  t.mock.method(cloudinary.utils, "private_download_url", (file, format, opts) => {
    assert.equal(format, "mp4");
    assert.equal(opts.type, "authenticated");
    assert.equal(opts.resource_type, "video");
    assert(opts.expires_at <= Date.now() / 1000 + 600);
    return file;
  });
  for (const plan of ["semester", "annual"]) {
    const welcome = paidWelcome({ ...sale, plan }, until);
    assert.equal(welcome.plan, plan);
    assert.match(welcome.home, /mi-asesoria\/casa-/);
    assert.match(welcome.gym, /mi-asesoria\/gym-/);
  }
  for (const patch of [{ status: "pending" }, { status: "canceled" }, { status: "failed" }, { isTrial: true },
    { reversedAt: new Date() }, { plan: "monthly" }, { plan: "quarterly" }, { plan: "reto" }, { environment: "test" }]) {
    assert.equal(paidWelcome({ ...sale, ...patch }, until), null);
  }
  assert.equal(paidWelcome(sale, new Date(0)), null);
  assert.equal(paidWelcome(null, until), null);
  assert.equal(await memberWelcome("demo", { accessSource: "vip", accessUntil: until }), null);
  const member = { accessSource: "payment", accessUntil: until };
  let current = sale;
  t.mock.method(Payment, "findOne", query => {
    assert.equal(query.user, "demo");
    assert.equal(query.status, "approved");
    assert(query.plan.$in.includes("quarterly"));
    return { sort: order => {
      assert.equal(order.createdAt, -1);
      return { select: () => ({ lean: async () => current }) };
    } };
  });
  assert.equal((await memberWelcome("demo", member)).plan, "semester");
  current = { ...sale, plan: "quarterly" };
  assert.equal(await memberWelcome("demo", member), null);
});
