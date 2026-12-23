/** In-memory twin of PgStore for tests and local development. */
export class MemoryStore {
  sites = [];
  nextId = 1;
  log = [];

  async init() {}
  async ping() {}

  async list() {
    return this.sites.map(({ nextCheck, checks, ...site }) => ({
      ...site,
      history: checks.slice(-30),
      uptime: checks.length ? 100 * checks.filter((c) => c.ok).length / checks.length : null,
    }));
  }

  async add({ name, url }) {
    if (this.sites.some((s) => s.url === url)) return null;
    const site = {
      id: this.nextId++, name, url,
      ok: null, code: null, ms: null, error: null, checkedAt: null, nextCheck: 0, checks: [],
    };
    this.sites.push(site);
    const { nextCheck, checks, ...result } = site;
    return result;
  }

  async remove(id) {
    const before = this.sites.length;
    this.sites = this.sites.filter((s) => s.id !== id);
    this.log = this.log.filter((i) => i.siteId !== id);
    return this.sites.length < before;
  }

  async claimDue(intervalSec) {
    const now = Date.now();
    const due = this.sites.filter((s) => s.nextCheck <= now);
    for (const site of due) site.nextCheck = now + intervalSec * 1000;
    return due.map(({ id, url }) => ({ id, url }));
  }

  async saveResult(id, { ok, code, ms, error }) {
    const site = this.sites.find((s) => s.id === id);
    if (!site) return;
    Object.assign(site, { ok, code, ms, error, checkedAt: new Date().toISOString() });
    site.checks.push({ ok, ms });
    const open = this.log.find((i) => i.siteId === id && !i.finished);
    if (ok && open) open.finished = new Date().toISOString();
    if (!ok && !open) {
      this.log.unshift({ id: this.nextId++, siteId: id, name: site.name, error, started: new Date().toISOString(), finished: null });
    }
  }

  async checkNow() {
    for (const site of this.sites) site.nextCheck = 0;
  }

  async incidents() {
    return this.log.slice(0, 20).map(({ siteId, ...incident }) => incident);
  }
}
