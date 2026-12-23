import test from "node:test";
import assert from "node:assert";
import { setTimeout as sleep } from "node:timers/promises";
import knexConstructor from "knex";
import { ConnectSessionKnexStore } from "../dist/index.js";

const { TEST_CLIENT, TEST_CONNECTION } = process.env;

const knex = knexConstructor(
  TEST_CLIENT
    ? { client: TEST_CLIENT, connection: TEST_CONNECTION }
    : { client: "sqlite3", connection: ":memory:", useNullAsDefault: true },
);
test.after(() => knex.destroy());

test("knex is required", () => {
  for (const args of [[], [{}], [{ knex: { client: "pg" } }]]) {
    assert.throws(
      () => new ConnectSessionKnexStore(...args),
      /must be a knex instance/,
    );
  }
});

test("unsupported database throws", () => {
  assert.throws(
    () =>
      new ConnectSessionKnexStore({
        knex: knexConstructor({ client: "redshift" }),
      }),
    /does not support redshift/,
  );
});

test("unknown options throw", () => {
  for (const name of ["tablename", "onDbCleanupError"]) {
    assert.throws(
      () => new ConnectSessionKnexStore({ knex, [name]: "x" }),
      new TypeError(`Unknown option: ${name}`),
    );
  }
});

test("undefined options use the defaults", async () => {
  const store = new ConnectSessionKnexStore({
    knex,
    tableName: "undefined_options",
    sidFieldName: undefined,
    createTable: undefined,
    defaultMaxAge: undefined,
    cleanupInterval: 0,
  });
  await store.set("sid", { cookie: {} });
  assert.ok(await store.get("sid"));
  await knex.schema.dropTable("undefined_options");
});

test("schemaName on SQLite throws", { skip: !!TEST_CLIENT }, () => {
  assert.throws(
    () => new ConnectSessionKnexStore({ knex, schemaName: "app" }),
    /not supported on SQLite/,
  );
});

test("schemaName", { skip: !TEST_CLIENT }, async () => {
  const schemaName = "csk_test";
  await knex.raw(`create schema ${schemaName}`);
  const options = {
    knex,
    schemaName,
    tableName: "schema_test",
    cleanupInterval: 0,
  };
  const session = { cookie: { maxAge: 20000 }, name: "in schema" };

  const store = new ConnectSessionKnexStore(options);
  await store.set("sid", session);
  await store.set("sid", session);
  await store.touch("sid", session);
  assert.deepEqual(await store.get("sid"), session);
  assert.strictEqual((await store.all()).length, 1);
  assert.strictEqual(await store.length(), 1);

  // Finds the existing table, which is not in the default schema
  await new ConnectSessionKnexStore({ ...options, createTable: false }).ready;
  assert.strictEqual(await knex.schema.hasTable("schema_test"), false);

  assert.strictEqual(await store.destroy("sid"), 1);
  await knex.schema.withSchema(schemaName).dropTable("schema_test");
  await knex.raw(`drop schema ${schemaName}`);
});

test("defaultMaxAge applies without a cookie maxAge, and touch extends it", async () => {
  const tableName = "default_max_age";
  const store = new ConnectSessionKnexStore({
    knex,
    tableName,
    defaultMaxAge: 3000,
    cleanupInterval: 0,
  });
  const session = { cookie: { expires: null } };
  await store.set("idle", session);
  await store.set("active", session);
  await sleep(2000);
  await store.touch("active", session);
  await sleep(2200);

  assert.strictEqual(await store.get("idle"), null);
  assert.ok(await store.get("active"));
  await knex.schema.dropTable(tableName);
});

test("cleanup reports errors until closed", async () => {
  const errors = [];
  const store = new ConnectSessionKnexStore({
    knex,
    tableName: "missing",
    createTable: false,
    cleanupInterval: 20,
    onError: (err) => errors.push(err),
  });
  await sleep(300);
  assert.ok(errors.length > 1);
  assert.match(errors[0].message, /Missing missing table/);

  store.close();
  const { length } = errors;
  await sleep(200);
  assert.strictEqual(errors.length, length);
});
