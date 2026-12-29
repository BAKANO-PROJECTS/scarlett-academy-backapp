const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const jwt = require("jsonwebtoken");
const { isolatedMongo } = require("./isolated-mongo.cjs");

process.env.JWT_SECRET = randomBytes(32).toString("hex");
process.env.SLACK_ERROR_WEBHOOK = "";
const { createApp } = require("../dist/app");
const { User } = require("../dist/models/User");
const { generateAccessToken } = require("../dist/helpers/token.helper");
const { hashPassword } = require("../dist/helpers/password.helper");
const mail = require("../dist/helpers/email/account");

test("las sesiones nuevas vencen exactamente a los 21 días", () => {
  const token = generateAccessToken({ userId: "demo", email: "test@example.invalid", accountType: "user" });
  const { iat, exp } = jwt.verify(token, process.env.JWT_SECRET);
  assert.equal(exp - iat, 21 * 86400);
  assert.throws(() => jwt.verify(token, process.env.JWT_SECRET, { clockTimestamp: exp }), { name: "TokenExpiredError" });
});

test("cambiar o restablecer la contraseña revoca las sesiones anteriores en todas las rutas", {
  skip: !process.env.MONGOD_BINARY, timeout: 30000,
}, async t => {
  await isolatedMongo(t, [User]);
  for (const name of ["sendLoginEmail", "sendPasswordResetConfirmationEmail", "sendPasswordResetEmail"]) {
    t.mock.method(mail, name, async () => {});
  }
  const { server } = createApp();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  async function request(path, status, token, body, method = body ? "POST" : "GET") {
    const headers = { "content-type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
    assert.equal(response.status, status, path);
    return (await response.json()).data;
  }

  const email = "test@example.invalid";
  const password = "demo-inicial";
  const { insertedId } = await User.collection.insertOne({
    name: "Demo", lastName: "Prueba", email, password: await hashPassword(password),
    role: "admin", isVerified: true, resetToken: "anterior", resetTokenExpires: new Date(Date.now() + 60000),
  });
  const legacy = jwt.sign({ userId: String(insertedId), email, accountType: "admin" }, process.env.JWT_SECRET, { expiresIn: "7d" });
  const login = async password => (await request("auth/login", 200, null, { email, password })).token;
  const first = await login(password);
  await request("auth/me", 200, legacy);
  await request("admin/users", 200, first);
  const change = (currentPassword, status) => request("auth/change-password", status, first,
    { currentPassword, newPassword: "demo-nueva" }, "PUT");
  await change("incorrecta", 401);
  await request("auth/me", 200, first);
  await change(password, 200);
  await request("auth/me", 401, first);
  await request("admin/users", 401, legacy);
  await request("auth/reset-password", 400, null, { token: "anterior", newPassword: "demo-otra" });
  await request("auth/login", 401, null, { email, password });
  const second = await login("demo-nueva");
  await request("auth/me", 200, second);
  await request("auth/forgot-password", 200, null, { email });
  const { resetToken } = await User.findById(insertedId);
  await request("auth/me", 200, second);
  const reset = { token: resetToken, newPassword: "demo-final" };
  await request("auth/reset-password", 200, null, reset);
  await request("auth/reset-password", 400, null, reset);
  await request("auth/me", 401, second);
  await request("admin/users", 401, second);
  await request("auth/me", 200, await login(reset.newPassword));
});
