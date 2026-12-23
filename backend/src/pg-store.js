import pg from 'pg';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS sites (
    id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name       text NOT NULL,
    url        text NOT NULL UNIQUE,
    ok         boolean,
    code       integer,
    ms         integer,
    error      text,
    checked_at timestamptz,
    next_check timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS checks (
    site_id integer NOT NULL REFERENCES sites ON DELETE CASCADE,
    at      timestamptz NOT NULL DEFAULT now(),
    ok      boolean NOT NULL,
    ms      integer NOT NULL
  );
  CREATE INDEX IF NOT EXISTS checks_site_at ON checks (site_id, at DESC);
  CREATE TABLE IF NOT EXISTS incidents (
    id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    site_id  integer NOT NULL REFERENCES sites ON DELETE CASCADE,
    error    text,
    started  timestamptz NOT NULL DEFAULT now(),
    finished timestamptz
  );
  CREATE UNIQUE INDEX IF NOT EXISTS incidents_open ON incidents (site_id) WHERE finished IS NULL;
`;

const COLUMNS = 'id, name, url, ok, code, ms, error, checked_at AS "checkedAt"';

export class PgStore {
  // Connection settings come from the standard PG* environment variables.
  pool = new pg.Pool({ max: 5, connectionTimeoutMillis: 3000 });

  constructor() {
    this.pool.on('error', (e) => console.error('db connection lost:', e.message));
  }

  async transaction(work) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  async init() {
    await this.transaction(async (db) => {
      // Replicas start together: only one may change the schema at a time.
      await db.query('SELECT pg_advisory_xact_lock(4242)');
      await db.query(SCHEMA);
    });
  }

  async ping() {
    await this.pool.query('SELECT 1');
  }

  async list() {
    const { rows } = await this.pool.query(`
      SELECT ${COLUMNS},
        (SELECT coalesce(json_agg(json_build_object('ok', c.ok, 'ms', c.ms) ORDER BY c.at), '[]')
           FROM (SELECT * FROM checks WHERE site_id = sites.id ORDER BY at DESC LIMIT 30) c) AS history,
        (SELECT (100.0 * count(*) FILTER (WHERE c.ok) / nullif(count(*), 0))::float
           FROM checks c WHERE c.site_id = sites.id AND c.at > now() - interval '24 hours') AS uptime
      FROM sites ORDER BY id`);
    return rows;
  }

  async add({ name, url }) {
    const { rows } = await this.pool.query(
      `INSERT INTO sites (name, url) VALUES ($1, $2)
       ON CONFLICT (url) DO NOTHING RETURNING ${COLUMNS}`, [name, url]);
    return rows[0] ?? null;
  }

  async remove(id) {
    return (await this.pool.query('DELETE FROM sites WHERE id = $1', [id])).rowCount > 0;
  }

  // SKIP LOCKED lets every replica take its own share of the sites.
  async claimDue(intervalSec) {
    const { rows } = await this.pool.query(
      `UPDATE sites SET next_check = now() + make_interval(secs => $1)
       WHERE id IN (SELECT id FROM sites WHERE next_check <= now() FOR UPDATE SKIP LOCKED)
       RETURNING id, url`, [intervalSec]);
    return rows;
  }

  async saveResult(id, { ok, code, ms, error }) {
    await this.transaction(async (db) => {
      const updated = await db.query(
        `UPDATE sites SET ok = $2, code = $3, ms = $4, error = $5, checked_at = now()
         WHERE id = $1`, [id, ok, code, ms, error]);
      if (!updated.rowCount) return; // deleted while being checked
      await db.query('INSERT INTO checks (site_id, ok, ms) VALUES ($1, $2, $3)', [id, ok, ms]);
      await db.query("DELETE FROM checks WHERE site_id = $1 AND at < now() - interval '7 days'", [id]);
      if (ok) {
        await db.query('UPDATE incidents SET finished = now() WHERE site_id = $1 AND finished IS NULL', [id]);
      } else {
        await db.query(
          `INSERT INTO incidents (site_id, error) VALUES ($1, $2)
           ON CONFLICT (site_id) WHERE finished IS NULL DO NOTHING`, [id, error]);
      }
    });
  }

  async checkNow() {
    await this.pool.query('UPDATE sites SET next_check = now()');
  }

  async incidents() {
    return (await this.pool.query(
      `SELECT i.id, s.name, i.error, i.started, i.finished
       FROM incidents i JOIN sites s ON s.id = i.site_id
       ORDER BY i.started DESC LIMIT 20`)).rows;
  }
}
