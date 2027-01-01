const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { Payment } = require("../dist/models/Payment");
const { paidWelcome, memberWelcome } = require("../dist/services/coaching/welcome");

test("bienvenida privada solo con compra válida, vigente y de larga duración", async t => {
  const until = new Date(Date.now() + 86400000);
  const sale = { environment: "prod", plan: "semester", status: "approved" };
  const home = "12345678-1234-1234-1234-123456789abc";
  const gym = "12345678-1234-1234-1234-123456789abd";
  process.env.BUNNY_STREAM_LIBRARY_ID = "123";
  process.env.BUNNY_TOKEN_AUTH_KEY = "fixture";
  process.env.BUNNY_VIDEO_MAP = JSON.stringify({ "bienvenida-casa": home, "bienvenida-gym": gym });
  for (const plan of ["semester", "annual"]) {
    const welcome = paidWelcome({ ...sale, plan }, until);
    assert.equal(welcome.plan, plan);
    for (const [url, guid] of [[welcome.home, home], [welcome.gym, gym]]) {
      const embed = new URL(url);
      assert.equal(embed.origin, "https://iframe.mediadelivery.net");
      assert.equal(embed.pathname, "/embed/123/" + guid);
      const expiry = embed.searchParams.get("expires");
      assert(Number(expiry) <= Date.now() / 1000 + 600);
      assert.equal(embed.searchParams.get("token"), createHash("sha256").update("fixture" + guid + expiry).digest("hex"));
    }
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

test("los videos de entrenamiento requieren acceso vigente y una rutina asignada", async t => {
  const { trainingVideo } = require("../dist/services/trainingPlan.service");
  const { TrainingPlan } = require("../dist/models/TrainingPlan");
  const { User } = require("../dist/models/User");
  const guid = "12345678-1234-1234-1234-123456789abc";
  process.env.BUNNY_STREAM_LIBRARY_ID = "123";
  process.env.BUNNY_TOKEN_AUTH_KEY = "fixture";
  process.env.BUNNY_VIDEO_MAP = JSON.stringify({ "hip-thrust-barra": guid, "bienvenida-casa": guid });
  const user = { accessUntil: new Date(Date.now() + 30000) };
  const plan = { status: "active", days: [{ exercises: [{ name: "Hip thrust con barra" }] }] };
  t.mock.method(User, "findById", () => ({ select: () => ({ lean: async () => user }) }));
  t.mock.method(TrainingPlan, "findOne", filter => {
    assert.equal(filter.user, "demo");
    return { sort: () => ({ select: () => ({ lean: async () => plan }) }) };
  });
  const { routinePreview } = require("../dist/services/coaching/stream");
  const clip = routinePreview("hip-thrust-barra");
  assert.ok(clip.duration > 20);
  assert.match(clip.url, /autoplay=false&muted=false/);
  assert.ok(!clip.url.includes(guid));
  assert.equal(routinePreview("bienvenida-casa"), null);
  const video = await trainingVideo("demo", "hip-thrust-barra");
  assert(video.expiresAt <= user.accessUntil.getTime());
  assert.match(video.url, /^https:\/\/iframe\.mediadelivery\.net\/embed\/123\//);
  await assert.rejects(trainingVideo("demo", "bienvenida-casa"), { status: 404 });
  const { Payment } = require("../dist/models/Payment");
  plan.intake = "payment-id";
  plan.days = [];
  t.mock.method(Payment, "findOne", filter => {
    assert.equal(filter.user, "demo");
    assert.equal(filter._id, plan.intake);
    assert.equal(filter.status, "approved");
    return { select: () => ({ lean: async () => ({ coachingCheckout: {
      routine: { place: "gym", goal: "glutes", experience: "beginner" },
    } }) }) };
  });
  assert.ok((await trainingVideo("demo", "hip-thrust-barra")).url.includes(guid));
  await assert.rejects(trainingVideo("demo", "bienvenida-casa"), { status: 404 });
  plan.status = "review";
  await assert.rejects(trainingVideo("demo", "hip-thrust-barra"), { status: 403 });
  user.accessUntil = new Date(0);
  plan.status = "active";
  await assert.rejects(trainingVideo("demo", "hip-thrust-barra"), { status: 403 });
});
