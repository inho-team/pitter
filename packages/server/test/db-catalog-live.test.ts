import { expect, test } from 'vitest'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { Hono } from 'hono'
import { Client } from 'pg'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import { SshOpener } from '../src/connections/ssh-opener.js'
import { mountDbRoutes } from '../src/connections/db-routes.js'
import { DbConnectionCreate, DbObjectPage, DbObjectDetail, DbSchemaPage } from '@pitter/protocol'

// Opt in with a local postgres:18 image. This never connects to an existing database.
test.runIf(process.env.PITTER_DB_CATALOG_LIVE === '1')(
  'inspect PostgreSQL 18 through the database HTTP routes',
  async () => {
    const password = randomUUID()
    const docker = (...args: string[]) =>
      execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, POSTGRES_PASSWORD: password } }).trim()
    const id = docker(
      'run',
      '--rm',
      '-d',
      '--pull=never',
      '-p',
      '127.0.0.1::5432',
      '--tmpfs',
      '/var/lib/postgresql',
      '-e',
      'POSTGRES_PASSWORD',
      'postgres:18',
    )
    try {
      const port = Number(docker('port', id, '5432/tcp').split(':').at(-1))
      const config = {
        host: '127.0.0.1',
        port,
        user: 'postgres',
        database: 'postgres',
        password,
        connectionTimeoutMillis: 750,
      }
      let admin: Client | undefined
      for (let i = 0; i < 60; i++) {
        const client = new Client(config)
        try {
          await client.connect()
          admin = client
          break
        } catch {
          await client.end().catch(() => {})
          await wait(250)
        }
      }
      if (!admin) throw Error('No test database')
      try {
        await admin.query(`
        CREATE ROLE reader LOGIN PASSWORD '${password}';
        CREATE SCHEMA "Sales/A";
        CREATE TABLE "Sales/A".parent (a integer,b integer,PRIMARY KEY(a,b));
        CREATE TABLE "Sales/A".child (one integer, two integer, "Title" text NOT NULL DEFAULT 'entry', FOREIGN KEY(one,two) REFERENCES "Sales/A".parent(a,b));
        CREATE VIEW "Sales/A".visible AS SELECT one FROM "Sales/A".child;
        CREATE MATERIALIZED VIEW "Sales/A".summary AS SELECT one FROM "Sales/A".child;
        CREATE INDEX by_title ON "Sales/A".child ("Title");
        COMMENT ON COLUMN "Sales/A".child."Title" IS 'item label';
        COMMENT ON TABLE "Sales/A".child IS 'special note';
        CREATE FUNCTION "Sales/A".calc(integer) RETURNS integer LANGUAGE SQL AS 'SELECT $1';
        CREATE FUNCTION "Sales/A".calc(text) RETURNS text LANGUAGE SQL AS 'SELECT $1';
        CREATE TABLE "Sales/A".".." (n integer);
        GRANT USAGE ON SCHEMA "Sales/A" TO reader;
        GRANT SELECT ON ALL TABLES IN SCHEMA "Sales/A" TO reader;
        CREATE TABLE "Sales/A".private (n text);
        CREATE SCHEMA hidden;
        CREATE TABLE hidden.keys (n integer PRIMARY KEY);
        CREATE DOMAIN public.required_value AS integer NOT NULL;
        CREATE TABLE "Sales/A".partial (
          n public.required_value REFERENCES hidden.keys,
          secret text,
          length_hint integer GENERATED ALWAYS AS (length(secret)) STORED
        );
        GRANT SELECT (n, length_hint) ON "Sales/A".partial TO reader;
        GRANT SELECT ON hidden.keys TO reader;
        DO $$ BEGIN FOR i IN 1..105 LOOP EXECUTE format('CREATE TABLE public.page_%s (n int)',i); END LOOP; END $$;
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO reader;
      `)
      } finally {
        await admin.end()
      }
      const records = () => ({ list: () => [], save: () => {}, delete: () => {} })
      const store = new ConnectionsStore(
        { connections: records(), connectionSecrets: records(), connectionHostKeys: records() },
        { seal: async (s) => Buffer.from(s), open: async (b) => b.toString() },
      )
      const app = new Hono()
      const db = await store.saveDatabase(
        DbConnectionCreate.parse({
          kind: 'db',
          engine: 'postgres',
          ssl: 'disable',
          name: 'test',
          host: config.host,
          port,
          database: 'postgres',
          user: 'reader',
          production: true,
          secrets: { password },
        }),
      )
      mountDbRoutes(app, store, new SshOpener({ store, log: () => {} }))
      const get = async (path: string) => {
        const res = await app.request('/api/v1/db-connections/' + db.id + path)
        const body = await res.json()
        expect(res.status, path + ' ' + JSON.stringify(body).slice(0, 100)).toBe(200)
        return body
      }
      expect(DbSchemaPage.parse(await get('/schemas')).schemas).toContain('Sales/A')
      const list = async (q: string) => DbObjectPage.parse(await get('/objects?' + q))
      const objects = (await list('schema=Sales%2FA')).objects
      expect(objects).toHaveLength(8)
      expect(objects.map((x) => x.name)).not.toContain('private')
      expect(objects.filter((x) => x.name === 'calc')).toHaveLength(2)
      for (const entry of objects) {
        const path =
          entry.name === '..'
            ? '/objects?schema=Sales%2FA&name=..&'
            : '/objects/Sales%2FA/' + encodeURIComponent(entry.name) + '?'
        const d = DbObjectDetail.parse(await get(path + 'kind=' + entry.kind + '&oid=' + entry.oid))
        expect(d.object).toEqual(entry)
        if (entry.name === 'partial') {
          expect(d.columns).toMatchObject([
            { name: 'n', nullable: false },
            { name: 'length_hint', defaultValue: null },
          ])
          expect(d.foreignKeys).toEqual([])
        }
        if (entry.name === 'child') {
          expect(d.foreignKeys[0]).toMatchObject({
            columns: ['one', 'two'],
            references: ['a', 'b'],
            table: 'parent',
            schema: 'Sales/A',
          })
          expect(d.indexes.some((x) => x.name === 'by_title')).toBe(true)
          expect(d.columns.find((x) => x.name === 'Title')).toMatchObject({
            comment: 'item label',
            nullable: false,
            defaultValue: expect.stringContaining('entry'),
          })
        }
        if (entry.name === 'parent') expect(d.columns.filter((c) => c.primary)).toHaveLength(2)
      }
      expect(objects.map((x) => x.kind)).toEqual(expect.arrayContaining(['table', 'view', 'materialized', 'function']))
      expect((await list('q=special&comments=true')).objects.map((x) => x.name)).toEqual(['child'])
      expect((await list('q=special')).objects).toHaveLength(0)
      expect((await list('q=page_&limit=100')).objects).toHaveLength(100)
      expect((await list('q=page_&offset=100')).objects).toHaveLength(5)
    } finally {
      docker('stop', '-t', '1', id)
    }
  },
  60000,
)
