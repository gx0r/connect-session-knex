# connect-session-knex

An [express-session](https://github.com/expressjs/session) store for PostgreSQL, CockroachDB, MySQL, MariaDB and SQLite, using [knex](https://knexjs.org/). Requires Node 26+.

```sh
pnpm add connect-session-knex express-session knex pg # or mysql2, sqlite3
```

```js
import session from "express-session";
import knex from "knex";
import { ConnectSessionKnexStore } from "connect-session-knex";

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: new ConnectSessionKnexStore({
      knex: knex({ client: "pg", connection: process.env.DATABASE_URL }),
    }),
  }),
);
```

## Options

| Option            | Default         | Description                                                      |
| ----------------- | --------------- | ---------------------------------------------------------------- |
| `knex`            | required        | Your knex instance                                               |
| `schemaName`      |                 | Schema containing the table; not for SQLite                      |
| `tableName`       | `"sessions"`    | Sessions table                                                   |
| `sidFieldName`    | `"sid"`         | Session ID column                                                |
| `createTable`     | `true`          | Create the table if it's missing                                 |
| `defaultMaxAge`   | `86400000`      | Session lifetime in milliseconds when the cookie has no `maxAge` |
| `cleanupInterval` | `60000`         | Milliseconds between deleting expired sessions; `0` disables     |
| `onError`         | `console.error` | Called when setup or cleanup fails in the background             |

Call `store.close()` to stop cleanup before destroying the knex instance.
