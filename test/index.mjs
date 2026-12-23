import test from "node:test";
import assert from "node:assert";
import knexConstructor from "knex";
import { ConnectSessionKnexStore } from "../dist/index.js";

// Runs on in-memory SQLite unless TEST_CLIENT and TEST_CONNECTION are set
const { TEST_CLIENT, TEST_CONNECTION } = process.env;

const knex = knexConstructor(
  TEST_CLIENT
    ? { client: TEST_CLIENT, connection: TEST_CONNECTION }
    : { client: "sqlite3", connection: ":memory:", useNullAsDefault: true },
);
const store = new ConnectSessionKnexStore({ knex, cleanupInterval: 0 });
test.after(() => knex.destroy());

test("initial clear", async () => {
  await store.clear();
  const len = await store.length();
  assert.strictEqual(len, 0);
});

test("set then clear", async () => {
  await store.set("1092348234", {
    cookie: {
      maxAge: 1000,
    },
    name: "InsertThenClear",
  });

  const cleared = await store.clear();

  assert.strictEqual(cleared, 1);

  const len = await store.length();
  assert.strictEqual(len, 0);
});

test("double clear", async () => {
  await store.clear();
  await store.clear();
  const cleared = await store.clear();
  assert.strictEqual(cleared, 0);

  const len = await store.length();
  assert.strictEqual(len, 0);
});

test("destroy", async () => {
  await store.set("555666777", {
    cookie: {
      maxAge: 1000,
    },
    name: "Rob Dobilina",
  });

  await store.destroy("555666777");

  const len = await store.length();
  assert.strictEqual(len, 0);
});

test("set", async () => {
  await store.set("1111222233334444", {
    cookie: {
      maxAge: 20000,
    },
    name: "sample name",
  });

  const len = await store.length();
  assert.strictEqual(len, 1);
});

test("retrieve", async () => {
  const session = await store.get("1111222233334444");

  assert.deepEqual(session, {
    cookie: {
      maxAge: 20000,
    },
    name: "sample name",
  });
});

test("concurrent writes to one session", async () => {
  const sid = "concurrent";
  const cookie = { maxAge: 20000 };
  await Promise.all(
    [1, 2, 3, 4].map((n) => store.set(sid, { cookie, name: `write ${n}` })),
  );
  await store.set(sid, { cookie, name: "last write" });

  const session = await store.get(sid);
  assert.strictEqual(session.name, "last write");

  // One row was written, not five
  assert.strictEqual(await store.destroy(sid), 1);
});

test("unknown session", async () => {
  const item = await store.get("hope-and-change");
  assert.equal(item, undefined);
});

test("only one session should exist", async () => {
  const len = await store.length();
  assert.strictEqual(len, 1);
});

test("touch", async () => {
  await store.clear();

  await store.set("11112222333344445555", {
    cookie: {
      maxAge: 20000,
    },
    name: "sample name",
  });
  await store.touch("11112222333344445555", {
    cookie: {
      maxAge: 20000,
      expires: new Date(),
    },
    name: "sample name",
  });
  const len = await store.length();
  assert.strictEqual(len, 1);
});

test("retrieve all", async () => {
  const session1 = {
    cookie: {
      maxAge: 20000,
      expires: new Date(),
    },
    name: "retrieve-all session 1",
  };

  const session2 = {
    cookie: {
      maxAge: 20000,
      expires: new Date(),
    },
    name: "retrieve-all session 2",
  };

  await store.clear();
  await store.set("123412341234", session1);
  await store.set("432143214321", session2);
  const sessions = await store.all();
  assert.equal(sessions.length, 2);

  sessions.forEach((session) => {
    session.cookie.expires = new Date(session.cookie.expires);
  });

  assert.deepEqual(
    sessions.find((s) => s.name === session1.name),
    session1,
  );

  assert.deepEqual(
    sessions.find((s) => s.name === session2.name),
    session2,
  );
});
