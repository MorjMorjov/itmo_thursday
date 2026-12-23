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
    return (await this.pool.query(`SELECT ${COLUMNS} FROM sites ORDER BY id`)).rows;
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
    await this.pool.query(
      `UPDATE sites SET ok = $2, code = $3, ms = $4, error = $5, checked_at = now()
       WHERE id = $1`, [id, ok, code, ms, error]);
  }
}
