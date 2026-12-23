import type { Knex } from "knex";
import { type SessionData, Store } from "express-session";

// Dialects where knex supports onConflict().merge(). knex reports CockroachDB
// as "postgresql" and MariaDB as "mysql". Checked up front because knex
// silently ignores onConflict() on Redshift.
const SUPPORTED_DIALECTS = ["postgresql", "mysql", "sqlite3"];

// Formats the current time or a given instant for the "expired" column.
// MySQL and MariaDB reject ISO 8601's "T" and "Z" in datetime values.
function toDbDate(knex: Knex, instant = Temporal.Now.instant()) {
  return knex.client.dialect === "mysql"
    ? instant
        .toString({ smallestUnit: "second" })
        .replace("T", " ")
        .replace("Z", "")
    : instant.toString({ smallestUnit: "millisecond" });
}

// Some drivers return JSON columns as text
function parseSession(sess: string | SessionData): SessionData {
  return typeof sess === "string" ? JSON.parse(sess) : sess;
}

export interface ConnectSessionKnexOptions {
  /** Your knex instance. */
  knex: Knex;
  /** Schema containing the table. Not supported on SQLite. */
  schemaName?: string;
  /** Defaults to "sessions". */
  tableName?: string;
  /** Session ID column. Defaults to "sid". */
  sidFieldName?: string;
  /** Create the table if it's missing. Defaults to true. */
  createTable?: boolean;
  /** Lifetime in milliseconds of sessions whose cookie has no maxAge. Defaults to 24 hours. */
  defaultMaxAge?: number;
  /** Milliseconds between deleting expired sessions. 0 disables. Defaults to 60000. */
  cleanupInterval?: number;
  /** Called when background work (setup or cleanup) fails. Defaults to console.error. */
  onError?: (err: unknown) => void;
}

export class ConnectSessionKnexStore extends Store {
  /** Resolves once the table exists. Await it to fail fast at startup. */
  ready!: Promise<void>;
  private options;
  private schemaFailed = false;
  private closed = false;
  private cleanupTimer: NodeJS.Timeout | undefined;

  constructor(
    {
      knex,
      schemaName,
      tableName = "sessions",
      sidFieldName = "sid",
      createTable = true,
      defaultMaxAge = 86_400_000,
      cleanupInterval = 60_000,
      onError = console.error,
      ...unknown
    }: ConnectSessionKnexOptions = {} as ConnectSessionKnexOptions,
  ) {
    super();

    const [unknownOption] = Object.keys(unknown);
    if (unknownOption) {
      throw new TypeError(`Unknown option: ${unknownOption}`);
    }
    if (typeof knex !== "function") {
      throw new TypeError("The knex option must be a knex instance");
    }
    const { dialect } = knex.client;
    if (!SUPPORTED_DIALECTS.includes(dialect)) {
      throw new Error(`connect-session-knex does not support ${dialect}`);
    }
    if (schemaName && dialect === "sqlite3") {
      throw new Error("The schemaName option is not supported on SQLite");
    }

    this.options = {
      knex,
      schemaName,
      tableName,
      sidFieldName,
      createTable,
      defaultMaxAge,
      cleanupInterval,
      onError,
    };

    this.prepareSchema();
    if (cleanupInterval > 0) {
      this.dbCleanup();
    }
  }

  /** Stops the cleanup timer. Call it before destroying the knex instance. */
  close() {
    this.closed = true;
    clearTimeout(this.cleanupTimer);
  }

  async get(
    sid: string,
    callback?: (err: any, session?: SessionData | null) => void,
  ) {
    const { knex, sidFieldName } = this.options;

    return this.run(async (): Promise<SessionData | null> => {
      const row = await this.table()
        .first("sess")
        .where(sidFieldName, sid)
        .where("expired", ">=", toDbDate(knex));
      return row ? parseSession(row.sess) : null;
    }, callback);
  }

  async set(sid: string, session: SessionData, callback?: (err?: any) => void) {
    const { sidFieldName } = this.options;

    return this.run(async () => {
      await this.table()
        .insert({
          [sidFieldName]: sid,
          expired: this.expiry(session),
          sess: JSON.stringify(session),
        })
        .onConflict(sidFieldName)
        .merge(["expired", "sess"]);
    }, callback);
  }

  async touch(
    sid: string,
    session: SessionData,
    callback?: (err?: any) => void,
  ) {
    const { knex, sidFieldName } = this.options;

    return this.run(async () => {
      await this.table()
        .where(sidFieldName, sid)
        .where("expired", ">=", toDbDate(knex))
        .update({ expired: this.expiry(session) });
    }, callback);
  }

  async destroy(sid: string, callback?: (err?: any) => void) {
    const { sidFieldName } = this.options;

    return this.run(
      async () => await this.table().where(sidFieldName, sid).del(),
      callback,
    );
  }

  async length(callback?: (err: any, length?: number) => void) {
    const { sidFieldName } = this.options;

    return this.run(async () => {
      const [row] = await this.table().count({ count: sidFieldName });
      return Number(row.count);
    }, callback);
  }

  async clear(callback?: (err?: any) => void) {
    return this.run(async () => await this.table().del(), callback);
  }

  async all(callback?: (err: any, sessions?: SessionData[]) => void) {
    const { knex } = this.options;

    return this.run(async () => {
      const rows = await this.table()
        .select("sess")
        .where("expired", ">=", toDbDate(knex));
      return rows.map((row) => parseSession(row.sess));
    }, callback);
  }

  private table() {
    const { knex, schemaName, tableName } = this.options;
    const query = knex(tableName);
    return schemaName ? query.withSchema(schemaName) : query;
  }

  private expiry({ cookie }: SessionData) {
    const { knex, defaultMaxAge } = this.options;
    if (typeof cookie.maxAge !== "number" && cookie.expires) {
      return toDbDate(knex, new Date(cookie.expires).toTemporalInstant());
    }
    const milliseconds = Math.trunc(cookie.maxAge || defaultMaxAge);
    return toDbDate(knex, Temporal.Now.instant().add({ milliseconds }));
  }

  // Reports errors to the callback if there is one, otherwise by rejecting.
  // Doing both would crash the process, as express-session ignores the promise.
  private async run<T>(
    query: () => Promise<T>,
    callback?: (err: any, result?: T) => void,
  ): Promise<T | undefined> {
    let result: T;
    try {
      await this.ensureReady();
      result = await query();
    } catch (err) {
      if (!callback) throw err;
      callback(err);
      return undefined;
    }
    callback?.(null, result);
    return result;
  }

  // Retries the schema setup if the last attempt failed, so that the store
  // recovers when the database was down at startup.
  private ensureReady() {
    if (this.schemaFailed) this.prepareSchema();
    return this.ready;
  }

  private prepareSchema() {
    this.schemaFailed = false;
    this.ready = this.createSchema();
    this.ready.catch(() => {
      this.schemaFailed = true;
    });
  }

  private async createSchema() {
    const { createTable, knex, schemaName, sidFieldName, tableName } =
      this.options;
    // A schema builder can only be used once
    const schema = () =>
      schemaName ? knex.schema.withSchema(schemaName) : knex.schema;

    if (await schema().hasTable(tableName)) return;
    if (!createTable) {
      throw new Error(`Missing ${tableName} table`);
    }

    try {
      await schema().createTable(tableName, (table) => {
        table.string(sidFieldName).primary();
        table.json("sess").notNullable();
        table.dateTime("expired").notNullable().index();
      });
    } catch (err) {
      // Another instance may have created it at the same time
      if (!(await schema().hasTable(tableName))) throw err;
    }
  }

  private async dbCleanup() {
    const { cleanupInterval, knex, onError } = this.options;

    try {
      await this.ensureReady();
      await this.table().where("expired", "<", toDbDate(knex)).del();
    } catch (err: unknown) {
      if (!this.closed) onError(err);
    } finally {
      if (!this.closed) {
        this.cleanupTimer = setTimeout(() => {
          this.dbCleanup();
        }, cleanupInterval).unref();
      }
    }
  }
}
