import type pg from "pg"

export type Check = { name: string; ok: boolean; detail: string }

/**
 * Qualifies a PostgreSQL service for TeamFlow without changing it. Every statement reads the catalog or sets a
 * transaction-local value that ends with the transaction, so it is safe to run against a staging or production
 * database with the runtime login. All checks use one connection the way a transaction pooler does: other people's
 * transactions follow on the same server connection, so nothing may be left behind.
 */
export async function checkDatabase(pool: pg.Pool, options: { tls: boolean; schemaVersion: number }) {
  const client = await pool.connect()
  const checks: Check[] = []
  const run = async (name: string, body: () => Promise<{ ok: boolean; detail: string }>) => {
    try {
      checks.push({ name, ...(await body()) })
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      checks.push({ name, ok: false, detail: `failed: ${(error as Error).message}` })
    }
  }
  const one = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await client.query<T>(sql, values)).rows[0] as T

  try {
    await run("version", async () => {
      const { v } = await one<{ v: string }>("SELECT current_setting('server_version_num') AS v")
      const major = Math.floor(Number(v) / 10000)
      return { ok: major === 18, detail: `PostgreSQL ${major}; TeamFlow evidence is for 18` }
    })

    if (options.tls) {
      await run("transport", async () => {
        const row = await one<{ ssl: boolean }>("SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()")
        return { ok: row?.ssl === true, detail: row?.ssl ? "TLS in use" : "this connection is not encrypted" }
      })
    }

    await run("runtime role", async () => {
      const r = await one<{
        name: string
        flags: string[]
        member: string[]
        owned: number
        create: boolean
      }>(`
        SELECT r.rolname AS name,
          array_remove(ARRAY[CASE WHEN r.rolsuper THEN 'superuser' END, CASE WHEN r.rolcreaterole THEN 'createrole' END,
            CASE WHEN r.rolcreatedb THEN 'createdb' END, CASE WHEN r.rolbypassrls THEN 'bypassrls' END,
            CASE WHEN r.rolreplication THEN 'replication' END], NULL) AS flags,
          COALESCE((SELECT array_agg(g.rolname::text ORDER BY g.rolname) FROM pg_roles g
                     WHERE g.oid <> r.oid AND pg_has_role(r.oid, g.oid, 'MEMBER')), '{}'::text[]) AS member,
          (SELECT count(*)::int FROM pg_tables t WHERE t.schemaname = 'public' AND t.tableowner = r.rolname) AS owned,
          has_schema_privilege(r.oid, 'public', 'CREATE') AS "create"
        FROM pg_roles r WHERE r.rolname = current_user`)
      const problems = [
        r.name === "teamflow_app" ? "" : `login is ${r.name}, not teamflow_app`,
        ...r.flags.map((flag) => `has ${flag}`),
        ...r.member.map((role) => `is a member of ${role}`),
        r.owned ? `owns ${r.owned} tables` : "",
        r.create ? "can create objects in public" : "",
      ].filter(Boolean)
      return {
        ok: !problems.length,
        detail: problems.join("; ") || "teamflow_app, no elevated attribute or membership",
      }
    })

    await run("table grants", async () => {
      const { rows } = await client.query<{ table_name: string; privilege_type: string }>(
        `SELECT table_name, privilege_type FROM information_schema.role_table_grants
          WHERE grantee = current_user AND table_schema = 'public'
            AND (privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER')
              OR (privilege_type = 'DELETE' AND table_name <> 'sessions'))`,
      )
      return {
        ok: !rows.length,
        detail: rows.length
          ? rows.map((row) => `${row.privilege_type} on ${row.table_name}`).join(", ")
          : "no truncate, trigger or delete outside sessions",
      }
    })

    await run("row security", async () => {
      const { rows } = await client.query<{ name: string; enabled: boolean }>(
        `SELECT c.relname AS name, c.relrowsecurity AS enabled FROM pg_class c
          WHERE c.oid IN (SELECT polrelid FROM pg_policy) ORDER BY c.relname`,
      )
      const off = rows.filter((row) => !row.enabled).map((row) => row.name)
      return {
        ok: rows.length >= 10 && !off.length,
        detail: off.length
          ? `policies without row security on ${off.join(", ")}`
          : `${rows.length} tables with policies`,
      }
    })

    await run("scope ends with the transaction", async () => {
      const read = async () =>
        (await one<{ v: string | null }>("SELECT current_setting('teamflow.business', true) AS v")).v
      const before = await read()
      const pid = (await one<{ p: number }>("SELECT pg_backend_pid() AS p")).p
      await client.query("BEGIN")
      await client.query("SELECT set_config('teamflow.business', '00000000-0000-4000-8000-0000000000aa', true)")
      const inside = await read()
      await client.query("COMMIT")
      const afterCommit = await read()
      await client.query("BEGIN")
      await client.query("SELECT set_config('teamflow.business', '00000000-0000-4000-8000-0000000000bb', true)")
      await client.query("ROLLBACK")
      const afterRollback = await read()
      const clean = (value: string | null) => !value
      const same = pid === (await one<{ p: number }>("SELECT pg_backend_pid() AS p")).p
      return {
        ok: clean(before) && Boolean(inside) && clean(afterCommit) && clean(afterRollback) && same,
        detail: `empty before, set inside, empty after commit and after rollback on one connection (pid ${pid})`,
      }
    })

    await run("timeouts end with the transaction", async () => {
      const read = async () => (await one<{ v: string }>("SELECT current_setting('statement_timeout') AS v")).v
      const before = await read()
      await client.query("BEGIN")
      await client.query("SET LOCAL statement_timeout = '1234ms'")
      const inside = await read()
      await client.query("COMMIT")
      const after = await read()
      return {
        ok: inside === "1234ms" && after === before,
        detail: `${before} outside, ${inside} inside, ${after} after`,
      }
    })

    await run("advisory locks end with the transaction", async () => {
      await client.query("BEGIN")
      await client.query("SELECT pg_advisory_xact_lock(424658204)")
      await client.query("COMMIT")
      const row = await one<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()",
      )
      return { ok: row.n === 0, detail: `${row.n} advisory locks held after commit` }
    })

    await run("btree_gist and exclusions", async () => {
      const row = await one<{ ext: boolean; excl: number }>(
        `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') AS ext,
                (SELECT count(*)::int FROM pg_constraint WHERE contype = 'x') AS excl`,
      )
      return {
        ok: row.ext && row.excl > 0,
        detail: `extension ${row.ext ? "installed" : "missing"}, ${row.excl} exclusion constraints`,
      }
    })

    await run("schema version", async () => {
      const row = await one<{ v: number }>("SELECT max(version)::int AS v FROM schema_migrations")
      return {
        ok: row.v === options.schemaVersion,
        detail: `schema v${row.v}, expected v${options.schemaVersion}`,
      }
    })

    await run("no session state left", async () => {
      const row = await one<{ prepared: number; channels: number; temp: number }>(
        `SELECT (SELECT count(*)::int FROM pg_prepared_statements) AS prepared,
                (SELECT count(*)::int FROM pg_listening_channels()) AS channels,
                (SELECT count(*)::int FROM pg_class WHERE relpersistence = 't' AND relnamespace = pg_my_temp_schema()) AS temp`,
      )
      const left = row.prepared + row.channels + row.temp
      return {
        ok: left === 0,
        detail: `${row.prepared} prepared statements, ${row.channels} listeners, ${row.temp} temporary tables`,
      }
    })
  } finally {
    client.release()
  }
  return checks
}

const hazards: Array<[string, RegExp]> = [
  [
    "a session-level SET",
    /["'`;]\s*(?:SET|set)\s+(?!LOCAL\b|local\b)(?:(?:SESSION|session)\s+)?[a-z_.]+\s*(?:=|TO\b|to\b)/,
  ],
  ["a session-level set_config", /set_config\([^)]*,\s*false\s*\)/i],
  ["a session advisory lock", /pg_(?:try_)?advisory_(?:lock|unlock)(?:_all)?\b/],
  [
    "LISTEN, NOTIFY, LOAD, DISCARD or SQL PREPARE",
    /["'`]\s*(?:LISTEN|NOTIFY|UNLISTEN|LOAD|DISCARD|PREPARE|DEALLOCATE)\s/,
  ],
  ["a temporary table", /CREATE\s+(?:GLOBAL\s+|LOCAL\s+)?TEMP(?:ORARY)?\s/i],
  ["a cursor that outlives its transaction", /WITH\s+HOLD\b/i],
  [
    "SET ROLE or SESSION AUTHORIZATION",
    /["'`;]\s*(?:SET|RESET)\s+(?:SESSION\s+)?(?:ROLE|SESSION\s+AUTHORIZATION)\b/,
  ],
]

/** Finds server code that leans on one server connection staying with one client, which a transaction pooler breaks. */
export function poolingHazards(sources: Array<{ path: string; text: string }>): Check {
  const found: string[] = []
  for (const { path, text } of sources) {
    for (const [index, line] of text.split("\n").entries()) {
      for (const [name, pattern] of hazards) if (pattern.test(line)) found.push(`${path}:${index + 1} ${name}`)
    }
  }
  return {
    name: "transaction pooling hazards in the server code",
    ok: !found.length,
    detail: found.join("; ") || "none: scope, timeouts and locks are all transaction-local",
  }
}
