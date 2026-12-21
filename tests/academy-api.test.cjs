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
  assert.deepEqual(parseCourse(draft), draft);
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
