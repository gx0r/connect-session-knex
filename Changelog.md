# Change Log

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project adheres to Semantic Versioning.

## 6.0.0

Existing session tables keep working on supported databases; no migration is needed.

- **Breaking:** Require Node 26+, for the built-in `Temporal` API
- **Breaking:** Only support databases where knex `onConflict().merge()` works: PostgreSQL 9.5+, CockroachDB, MySQL 5.7.8+, MariaDB and SQLite 3.24+
- **Breaking:** Drop MSSQL and Oracle. Unsupported databases, including Redshift, now throw on construction
- **Breaking:** `knex` (3.3+) and `express-session` are now peer dependencies, leaving no direct dependencies
- **Breaking:** The `knex` option is required. It no longer defaults to a SQLite file
- **Breaking:** Rename `onDbCleanupError` to `onError`, as it also reports setup failures
- **Breaking:** Unknown options throw instead of being ignored
- **Breaking:** `store.options` and `store.nextDbCleanup` are now private. Use `store.close()` to stop cleanup
- Add `schemaName`, for tables outside the default schema
- Add `defaultMaxAge`, the lifetime of sessions whose cookie has no `maxAge` (still 24 hours by default)
- Fix active sessions without a cookie `maxAge` expiring 24 hours after they were last saved. `touch` now extends them
- **Breaking:** Store methods given a callback report errors only to the callback, and no longer also reject. Without a callback they still reject
- Fix database errors crashing the process with an unhandled rejection
- Fix requests hanging when `touch` fails
- Fix crashing, or never recovering, when the database is down at startup. Setup is now retried, and failures go to `onError` while cleanup is enabled. To fail fast, `await store.ready`
- Fix startup errors when several instances create the table at once
- Fix duplicate key errors on concurrent writes in PostgreSQL
- Fix mixed-case `sidFieldName` in PostgreSQL, and `tableName` values that need quoting in MySQL and SQLite
- Fix source maps, which pointed to missing files
- Use the knex query builder for all queries, removing database-specific SQL
- Stop tracking `dist` in git; it is built on install and publish
- Replace ESLint and Prettier with oxlint and oxfmt, and npm with pnpm

## 5.0.0

- Rewritten in TypeScript (with class syntax and async/await) targeting modern Node 18+
- Tests rewritten to use Node test runner
- eslint
- prettier
- ES Module examples (.mjs)
- Configuation options improved

## 4.0.2

- Revert drop Bluebird

## 4.0.1

- Improve typings

## 4.0.0

- Knex 3

## 3.0.0

- Knex 2.0.0

## 2.1.2

- [bump knex to 1.0.2](https://github.com/gx0r/connect-session-knex/pull/95)

## 2.1.1

- [Updated for compatability with Knex 0.95.0+](https://github.com/gx0r/connect-session-knex/pull/82)
- [Fix default export in typings](https://github.com/gx0r/connect-session-knex/pull/89)

## 2.1.0

- [Add disableDbCleanup option](https://github.com/gx0r/connect-session-knex/pull/78)
- [Add Postgres support for case sensitive custom tablename](https://github.com/gx0r/connect-session-knex/pull/79)
- [Added 'lint' script to package.json](https://github.com/gx0r/connect-session-knex/pull/80)
- [Implemented store.all() method](https://github.com/gx0r/connect-session-knex/pull/81)

## 2.0.0

- [Fix typings for createtable option](https://github.com/gx0r/connect-session-knex/pull/73) (As this fix is a typing change, a major version was incremented)

## 1.7.3

- [Fix handling datatype in older mysql versions(< 5.7.8)](https://github.com/gx0r/connect-session-knex/pull/68)

## 1.7.2

- Bug fix: fixed a typo. 'creatable' -> 'createtable'

## 1.7.1

- [Fix missing argument on next tick of dbCleanup](https://github.com/gx0r/connect-session-knex/pull/65)
- Split the lib into 1. lib 2. tests 3. examples 4. typings to make it more maintainable
- Added Changelog.md

## 1.7.0

- Added Typescript lib interface (index.d.ts)
- Added Airbnb Eslint configs and recommendations.
- Auto fixed many lint errors
- Removed NodeJS v8 testing from Travis
- Added instructions for testing
- Tests now require a password when running locally (While still the same when running on Travis) I did that because both dbs refused to connect locally without a password
- Auto lint both examples
- Moved many functions out of the lib's main closure, to make the code more clear and enforce the purity of these functions. Only the Store class is what remains in the closure (Because it requires the session object)
- Added knex to main dependencies instead of dev dependencies.
