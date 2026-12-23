/** In-memory twin of PgStore for tests and local development. */
export class MemoryStore {
  sites = [];
  nextId = 1;

  async init() {}
  async ping() {}

  async list() {
    return this.sites.map(({ nextCheck, ...site }) => ({ ...site }));
  }

  async add({ name, url }) {
    if (this.sites.some((s) => s.url === url)) return null;
    const site = {
      id: this.nextId++, name, url,
      ok: null, code: null, ms: null, error: null, checkedAt: null, nextCheck: 0,
    };
    this.sites.push(site);
    const { nextCheck, ...result } = site;
    return result;
  }

  async remove(id) {
    const before = this.sites.length;
    this.sites = this.sites.filter((s) => s.id !== id);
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
  }
}
