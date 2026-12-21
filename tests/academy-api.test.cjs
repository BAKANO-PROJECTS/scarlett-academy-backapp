// pnpm build && MONGOD_BINARY=/path/to/mongod node --test tests/academy-api.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const mongoose = require("mongoose");

process.env.JWT_SECRET = randomBytes(32).toString("hex");
process.env.SLACK_ERROR_WEBHOOK = "";
process.env.ACADEMY_CREDITS_ENABLED = "false";
const { createApp } = require("../dist/app");
const { User } = require("../dist/models/User");
const { AcademyCourse } = require("../dist/models/AcademyCourse");
const { generateAccessToken } = require("../dist/helpers/token.helper");
const { parseCourse, parsePage } = require("../dist/services/academyValidation");

const draft = { title: "Entrena", category: "Fuerza", description: "", published: false, lessons: [] };
const published = {
  ...draft, published: true, lessons: [
    { title: "Primera", body: "Prueba" },
    { title: "Otra", videoUrl: "https://youtu.be/abcDEF_1234" },
  ],
};

test("acepta borradores sin material y solo publica clases completas con video permitido o texto", () => {
  assert.deepEqual(parseCourse(draft), { ...draft, cost: 0 });
  assert.equal(parseCourse(published).lessons.length, 2);
  for (const item of [
    { ...draft, published: true }, { ...draft, title: "" }, { ...draft, title: "A".repeat(121) },
    { ...draft, published: "false" }, { ...draft, lessons: Array(101).fill({ title: "Clase" }) },
    { ...published, lessons: [{ title: "Clase", body: "  " }] },
    { ...published, lessons: [{ title: "Clase", body: "a".repeat(10001) }] },
    { ...published, lessons: [{ title: "Clase", body: "Hola", id: new mongoose.Types.ObjectId().toString() }] },
  ]) assert.throws(() => parseCourse(item), { status: 400 });
  const video = videoUrl => parseCourse({ ...published, lessons: [{ title: "Clase", videoUrl }] });
  for (const url of [
    "https://www.youtube.com/watch?v=abcDEF_1234", "https://vimeo.com/123", "https://player.vimeo.com/video/123",
    "https://iframe.mediadelivery.net/embed/123/abc-def",
  ]) assert.equal(video(url).lessons[0].videoUrl, url);
  for (const url of [
    "https://vimeo.com.ejemplo.com/123", "https://user@vimeo.com/123", "https://youtu.be/",
    "https:vimeo.com/123", "http://vimeo.com/123", "https://vimeo.com:123/123", "javascript:alert(1)", "https://youtube.com/redirect",
  ]) assert.throws(() => video(url), { status: 400 });
});

test("la búsqueda es literal, acotada y paginada de doce en doce", () => {
  assert.equal(parsePage("2", ".*").offset, 12);
  assert.equal(parsePage("1", ".*").pattern.test("Fuerza"), false);
  assert.equal(parsePage("1", ".*").pattern.test("a.*b"), true);
  for (const page of ["0", "1.5", ["1"], "", "-1"]) assert.throws(() => parsePage(page), { status: 400 });
  assert.throws(() => parsePage("1", "a".repeat(121)), { status: 400 });
});

async function api(t) {
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/academy";
  return async (token, path, status = 200, method = "GET", payload) => {
    const response = await fetch(url + path, {
      method, body: JSON.stringify(payload),
      headers: { "content-type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    assert.match(response.headers.get("cache-control"), /no-store/);
    return data;
  };
}

test("las rutas privadas rechazan peticiones sin sesión antes de consultar la base", async t => {
  const request = await api(t);
  await request(null, "/courses", 401);
  await request(null, "/wallet", 401);
  await request(null, "/admin/courses", 401, "POST", published);
  await request(null, "/courses/1/lessons/2/complete", 401, "PUT", {});
  await request(generateAccessToken({ accountType: "user" }), "/admin/courses", 403);
});

// Siempre usa una base efímera en loopback. Nunca lee la URI de la aplicación.
async function isolatedMongo(t) {
  const dir = await mkdtemp(join(tmpdir(), "academy-courses-"));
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
    await mongoose.connect(`mongodb://127.0.0.1:${port}/isolated_academy_test`);
    await AcademyCourse.init();
    return;
  }
  throw Error("MongoDB no inició.");
}

test("roles, publicación, concurrencia, progreso individual y vigencia del acceso", {
  skip: !process.env.MONGOD_BINARY, timeout: 30000,
}, async t => {
  await isolatedMongo(t);
  const request = await api(t);
  async function account(role, accessUntil = null) {
    const email = randomBytes(10).toString("hex") + "@example.org";
    const user = await User.create({ role, email, name: "Test", lastName: "User", password: "test", isVerified: true, accessUntil });
    return { user, token: generateAccessToken({ userId: String(user._id), email, accountType: role }) };
  }
  const { token: admin, user: owner } = await account("admin");
  const { token: student, user } = await account("user", new Date(Date.now() + 60000));
  const { token: other } = await account("user", new Date(Date.now() + 60000));
  const { token: inactive } = await account("user");
  await request(inactive, "/courses", 403);
  await request(student, "/admin/courses", 403);
  await request(admin, "/admin/courses", 400, "POST", { ...draft, published: true });
  const course = await request(admin, "/admin/courses", 201, "POST", draft);
  const path = "/courses/" + course.id;
  const edit = "/admin" + path;
  assert.equal((await request(admin, edit)).version, 1);
  assert.equal((await request(admin, "/admin/courses")).total, 1);
  assert.deepEqual(await request(student, "/courses"), { items: [], total: 0 });
  await request(student, path, 404);
  const saved = await request(admin, edit, 200, "PUT", { ...published, version: 1 });
  const [first, second] = saved.lessons;
  assert.equal(saved.version, 2);
  await request(admin, edit, 409, "PUT", { ...published, version: 1 });
  await request(admin, edit, 400, "PUT", { ...saved, lessons: [first, first] });
  assert.equal((await request(student, "/courses?q=fuerza")).total, 1);
  assert.equal((await request(student, "/courses?q=.*")).total, 0);
  assert.deepEqual((await request(student, path)).lessons, saved.lessons);
  const mark = lesson => path + "/lessons/" + lesson + "/complete";
  await request(student, mark(course.id), 404, "PUT", {});
  await Promise.all(Array.from({ length: 4 }, () => request(student, mark(first.id), 200, "PUT", {})));
  const changed = await request(admin, edit, 200, "PUT", { ...saved, lessons: [second, first] });
  assert.deepEqual((await request(student, path)).completedIds, [first.id]);
  assert.deepEqual((await request(other, path)).completedIds, []);
  const [item] = (await request(student, "/courses")).items;
  assert.equal(item.total, 2);
  assert.equal(item.completed, 1);
  assert.ok(!("lessons" in item));
  const short = await request(admin, edit, 200, "PUT", { ...changed, lessons: [second] });
  assert.deepEqual((await request(student, path)).completedIds, []);
  await request(admin, edit, 200, "PUT", { ...short, published: false });
  await request(student, path, 404);
  await request(student, mark(second.id), 404, "PUT", {});
  await AcademyCourse.insertMany(Array.from({ length: 13 }, (_, i) => ({ ...published,
    title: "Curso " + i, lessons: [first],
  })));
  const page = await request(student, "/courses?page=2");
  assert.equal(page.items.length, 1);
  assert.equal(page.total, 13);
  await User.updateOne({ _id: user._id }, { accessUntil: new Date(0) });
  await request(student, "/courses", 403);
  await User.updateOne({ _id: owner._id }, { role: "user" });
  await request(admin, edit, 403);
});

test("costo entero, publicación desactivada por defecto y borradores editables", () => {
  for (const cost of [null, true, 10001, -1, 1.5, "5"]) {
    assert.throws(() => parseCourse({ ...draft, cost }), { status: 400 });
  }
  assert.equal(parseCourse({ ...draft, cost: 10000 }).cost, 10000);
  assert.equal(parseCourse(draft, [], 42).cost, 42);
  assert.throws(() => parseCourse({ ...published, cost: 1 }), { status: 400 });
});

test("canjes y recargas son atómicos, sin expiración y sin acceso a material ajeno", {
  skip: !process.env.MONGOD_BINARY, timeout: 30000,
}, async t => {
  const { AcademyWallet } = require("../dist/models/AcademyWallet");
  const { credit, unlock, wallet } = require("../dist/services/academyWallet");
  await isolatedMongo(t);
  await AcademyWallet.init();
  const request = await api(t);
  const create = async fields => {
    const email = randomBytes(10).toString("hex") + "@example.org";
    const user = await User.create({ email, name: "A", lastName: "B", password: "test", isVerified: true, ...fields });
    const id = String(user._id);
    return { id, token: generateAccessToken({ userId: id, email, accountType: user.role }) };
  };
  const { token: admin } = await create({ role: "admin" });
  const { token, id } = await create({ accessUntil: new Date(0) });
  const active = await create({ accessUntil: new Date(Date.now() + 60000) });
  const unverified = await create({ isVerified: false });
  const save = fields => request(admin, "/admin/courses", 201, "POST", { ...published, ...fields });
  const regular = await save({});
  await AcademyCourse.updateOne({ _id: regular.id }, { $unset: { cost: "" } });
  assert.equal((await request(active.token, "/courses")).items[0].cost, 0);
  assert.equal((await request(token, "/wallet")).enabled, false);
  await request(token, "/wallet/courses/" + regular.id, 404, "POST", { cost: 1 });
  await assert.rejects(credit(id, "test", 7), { status: 404 });
  await assert.rejects(unlock(id, regular.id, 7), { status: 404 });
  await request(admin, "/admin/courses", 400, "POST", { ...published, cost: 7 });
  process.env.ACADEMY_CREDITS_ENABLED = "true";
  t.after(() => { process.env.ACADEMY_CREDITS_ENABLED = "false"; });
  const course = await save({ cost: 7 });
  const hidden = await save({ cost: 1, published: false });
  const path = "/courses/" + course.id;
  const complete = path + "/lessons/" + course.lessons[0].id + "/complete";
  const inactivePage = await request(token, "/courses");
  assert.equal(inactivePage.total, 2);
  assert.ok(inactivePage.items.every(item => item.locked && !item.lessons));
  assert.equal((await request(active.token, "/courses")).items.find(item => !item.cost).locked, false);
  await request(unverified.token, "/courses", 403);
  await request(unverified.token, "/wallet", 403);
  const buy = "/wallet" + path;
  await request(token, buy, 400, "POST", { cost: 0 });
  await request(token, buy, 409, "POST", { cost: 6 });
  await request(token, buy, 402, "POST", { cost: 7 });
  await request(token, "/courses/" + regular.id, 403);
  await request(token, path, 403);
  await request(token, complete, 403, "PUT", {});
  await request(active.token, path, 403);
  await request(admin, path);
  await assert.rejects(unlock(unverified.id, course.id, 7), { status: 403 });
  await assert.rejects(unlock(id, course.id, 7), { status: 402 });
  await assert.rejects(unlock(id, course.id, 6), { status: 409 });
  await assert.rejects(unlock(id, hidden.id, 1), { status: 404 });
  for (const amount of [1.25, -1, 0, "3", Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(credit(id, "x", amount), { status: 400 });
    await assert.rejects(unlock(id, course.id, amount), { status: 400 });
  }
  assert.deepEqual(await wallet(id), { balance: 0, unlocked: [] });
  await Promise.all(Array.from({ length: 10 }, () => credit(id, "provider:first", 7)));
  await assert.rejects(credit(active.id, "provider:first", 7), { status: 409 });
  await assert.rejects(credit(id, "provider:first", 8), { status: 409 });
  assert.equal((await wallet(id)).balance, 7);
  assert.equal((await request(token, "/wallet")).balance, 7);
  await Promise.all(Array.from({ length: 10 }, () => request(token, buy, 200, "POST", { cost: 7 })));
  assert.equal((await request(token, "/wallet")).balance, 0);
  await credit(id, "provider:first", 7);
  assert.deepEqual(await wallet(id), { balance: 0, unlocked: [course.id] });
  const state = await AcademyWallet.findById(id).lean();
  assert.deepEqual(state.movements.map(m => m.amount), [7, -7]);
  await request(token, path);
  await request(token, complete, 200, "PUT", {});
  assert.equal((await request(token, "/courses")).items.find(item => item.cost).locked, false);
  const second = await save({ cost: 4 });
  await Promise.all(Array.from({ length: 32 }, (_, i) => credit(active.id, "provider:" + (i % 8), 1)));
  const results = await Promise.allSettled([unlock(active.id, second.id, 4), unlock(active.id, course.id, 7)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.status, 402);
  const { unlocked, balance } = await wallet(active.id);
  assert.equal(unlocked.length, 1);
  assert.equal(balance, unlocked[0] === second.id ? 4 : 1);
  process.env.ACADEMY_CREDITS_ENABLED = "false";
  assert.equal((await request(active.token, "/courses")).total, 1);
  await request(active.token, path, 404);
  await request(active.token, complete, 404, "PUT", {});
  await request(admin, "/admin" + path);
  process.env.ACADEMY_CREDITS_ENABLED = "true";
  await request(token, path);
});
