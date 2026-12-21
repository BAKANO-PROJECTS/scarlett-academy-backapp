// pnpm build && MONGOD_BINARY=/path/to/mongod node --test tests/conversion-api.test.cjs
// The optional integration test always starts an isolated loopback-only MongoDB. No external URI.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const mongoose = require("mongoose");
const { createApp } = require("../dist/app");
const { recordEvent, summary, trackCheckout, trackPurchase } = require("../dist/services/conversion.service");
const { ConversionVisit, ConversionReview } = require("../dist/models/Conversion");

const headers = { origin: "https://scarlettcordova.com", "user-agent": "Mozilla/5.0", "content-type": "application/json" };
async function api(t) {
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port + "/api";
}
const view = { event: "view", visitId: randomUUID() };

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
    { ...view, event: "purchase" }, { ...view, variant: "action" }, { ...view, email: "a" }]) {
    assert.equal((await request(invalid)).status, 400);
  }
  assert.equal((await request({ ...view, payload: "x".repeat(600) })).status, 413);
  assert.equal((await fetch(url + "/admin/conversion")).status, 401);
  assert.equal((await fetch(url + "/health")).status, 503);
});

async function isolatedMongo(t) {
  const dir = await mkdtemp(join(tmpdir(), "academy-conversion-"));
  const child = spawn(process.env.MONGOD_BINARY,
    ["--dbpath", dir, "--bind_ip", "127.0.0.1", "--port", "0", "--nounixsocket"], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(async () => {
    await mongoose.disconnect();
    if (child.exitCode === null && child.kill()) await once(child, "exit");
    await rm(dir, { recursive: true });
  });
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.includes("Waiting for connections")) continue;
    const { port } = JSON.parse(line).attr;
    await mongoose.connect(`mongodb://127.0.0.1:${port}/isolated_conversion_test`);
    await Promise.all([ConversionVisit.init(), ConversionReview.init()]);
    return;
  }
  throw Error("MongoDB did not start");
}

test("atomic review, anonymous attribution, repeat checkouts, separate offers and intervals", {
  skip: !process.env.MONGOD_BINARY, timeout: 30000,
}, async t => {
  await isolatedMongo(t);
  const url = await api(t);
  process.env.VERCEL_ENV = "production";
  const pending = [];
  globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ waitUntil: p => pending.push(p) }) };
  const send = body => fetch(url + "/coaching/conversion", { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await fetch(url + "/health")).status, 200);
  const select = { ...view, event: "select", plan: "semester" };
  assert.equal((await send(select)).status, 404);
  const results = await Promise.all(Array.from({ length: 8 }, () => send(view).then(r => r.json())));
  for (const result of results) assert.deepEqual(result, { data: { variant: "control" } });
  assert.equal(await ConversionReview.countDocuments(), 1);
  await send(select);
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
  assert.equal(saved.selectedPlan, "semester");
  assert.equal(saved.attempts.length, 2);
  assert.ok(!JSON.stringify(saved).includes(tx) && !JSON.stringify(saved).includes(view.visitId));
  assert.deepEqual((await summary()).stats.control, { views: 1, selections: 1, checkouts: 1, purchases: 1 });
  const regular = new Date("2027-01-12T05:00:00Z");
  if (+new Date() < +regular) {
    assert.equal((await summary(regular)).stats.control.views, 0);
    assert.equal((await summary(new Date(+regular - 1))).offer, "presale");
  }
  const day = new Date(Math.max(Date.now(), +regular));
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
