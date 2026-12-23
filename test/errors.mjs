import test from "node:test";
import assert from "node:assert";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import express from "express";
import session from "express-session";
import knexConstructor from "knex";
import { ConnectSessionKnexStore } from "../dist/index.js";

const { TEST_CLIENT, TEST_CONNECTION } = process.env;

const knex = knexConstructor(
  TEST_CLIENT
    ? { client: TEST_CLIENT, connection: TEST_CONNECTION }
    : { client: "sqlite3", connection: ":memory:", useNullAsDefault: true },
);
test.after(() => knex.destroy());

// Fails the current test on any unhandled rejection, which would crash an app
const unhandled = [];
process.on("unhandledRejection", (err) => unhandled.push(err));
test.beforeEach(() => {
  unhandled.length = 0;
});
async function assertNoUnhandled() {
  await sleep(20);
  assert.deepStrictEqual(unhandled, []);
}

async function brokenStore(tableName) {
  const store = new ConnectSessionKnexStore({
    knex,
    tableName,
    cleanupInterval: 0,
  });
  await store.ready;
  await knex.schema.dropTable(tableName);
  return store;
}

const data = { cookie: { maxAge: 20000, expires: new Date() } };
const calls = {
  get: ["sid"],
  set: ["sid", data],
  touch: ["sid", data],
  destroy: ["sid"],
  length: [],
  clear: [],
  all: [],
};

for (const [method, args] of Object.entries(calls)) {
  test(`${method} reports errors once`, async () => {
    const store = await brokenStore(`broken_${method}`);

    const errors = [];
    // Not awaited, like express-session
    await new Promise((resolve) => {
      store[method](...args, (err) => {
        errors.push(err);
        resolve();
      });
      setTimeout(resolve, 2000).unref();
    });
    await assertNoUnhandled();
    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0] instanceof Error);

    await assert.rejects(store[method](...args));
  });
}

for (const [failing, status] of [
  ["get", 500],
  ["set", 200],
  ["touch", 200],
]) {
  test(`app still responds when ${failing} fails`, async (t) => {
    const tableName = `app_${failing}`;
    const store = new ConnectSessionKnexStore({
      knex,
      tableName,
      cleanupInterval: 0,
    });
    t.after(() => knex.schema.dropTableIfExists(tableName));

    const errors = [];
    const app = express();
    app.use(
      session({
        secret: "test",
        resave: false,
        saveUninitialized: false,
        cookie: { maxAge: 20000 },
        store,
      }),
    );
    app.get("/save", (req, res) => {
      req.session.user = 1;
      res.send("saved");
    });
    app.get("/break", async (req, res) => {
      await knex.schema.dropTable(tableName);
      if (failing === "set") req.session.user = 2;
      res.send("done");
    });
    app.use((err, _req, res, _next) => {
      errors.push(err);
      if (!res.headersSent) res.status(500).send("error");
    });

    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const request = (path, cookie = "") =>
      fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        headers: { cookie },
        signal: AbortSignal.timeout(2000),
      });

    const saved = await request("/save");
    const cookie = saved.headers.get("set-cookie").split(";")[0];
    await saved.text();

    if (failing === "get") await knex.schema.dropTable(tableName);
    const response = await request("/break", cookie);
    await response.text();

    assert.strictEqual(response.status, status);
    await assertNoUnhandled();
    assert.strictEqual(errors.length, 1);
  });
}

test("recovers when the database is down at startup", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "connect-session-knex-"));
  const dir = join(root, "missing");
  // SQLite can't open a file in a directory that doesn't exist
  const db = knexConstructor({
    client: "sqlite3",
    connection: { filename: join(dir, "test.sqlite") },
    useNullAsDefault: true,
  });
  const cleanupErrors = [];
  const store = new ConnectSessionKnexStore({
    knex: db,
    cleanupInterval: 50,
    onError: (err) => cleanupErrors.push(err),
  });
  t.after(async () => {
    store.close();
    await db.destroy();
    await rm(root, { recursive: true });
  });

  await assert.rejects(store.get("sid"));
  await sleep(200);
  await assertNoUnhandled();
  assert.ok(cleanupErrors.length > 0);

  await mkdir(dir);
  await store.set("sid", data);
  assert.ok(await store.get("sid"));
});

test("several instances can create the table at once", async () => {
  for (let i = 0; i < 5; i++) {
    const tableName = `race_${i}`;
    const stores = [1, 2, 3].map(
      () =>
        new ConnectSessionKnexStore({ knex, tableName, cleanupInterval: 0 }),
    );
    const results = await Promise.allSettled(stores.map((s) => s.ready));
    await knex.schema.dropTable(tableName);
    assert.deepStrictEqual(
      results.map((r) => r.status),
      ["fulfilled", "fulfilled", "fulfilled"],
    );
  }
});
