// Solo crea una instancia efímera en loopback, sin leer DB_URI.
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const mongoose = require("mongoose");
async function isolatedMongo(t, models) {
  const dir = await mkdtemp(join(tmpdir(), "scarlett-integration-"));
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
    await mongoose.connect(`mongodb://127.0.0.1:${port}/isolated_test`);
    await Promise.all(models.map(m => m.init()));
    return;
  }
  throw Error("MongoDB did not start");
}

module.exports = { isolatedMongo };
