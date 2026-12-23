import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { runDueChecks } from '../src/checker.js';
import { MemoryStore } from '../src/memory-store.js';
import { isPrivate, probe } from '../src/probe.js';

const store = new MemoryStore();
const app = createApp({ store, version: 'test' });
let base;
before(async () => {
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => app.close());
beforeEach(() => { Object.assign(store, new MemoryStore()); });

const post = (body) => fetch(`${base}/api/sites`, { method: 'POST', body: JSON.stringify(body) });

test('reports its version', async () => {
  assert.deepEqual(await (await fetch(`${base}/api/version`)).json(), { version: 'test' });
});

test('adds, lists and deletes a site', async () => {
  const created = await (await post({ url: 'example.com' })).json();
  assert.equal(created.url, 'https://example.com/');
  assert.equal(created.name, 'example.com');
  assert.equal((await post({ url: 'https://example.com' })).status, 409);
  assert.equal((await (await fetch(`${base}/api/sites`)).json()).length, 1);
  assert.equal((await fetch(`${base}/api/sites/${created.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(`${base}/api/sites/${created.id}`, { method: 'DELETE' })).status, 404);
});

test('rejects bad input', async () => {
  for (const url of ['', 'ftp://example.com', 'https://user:pass@example.com']) {
    assert.equal((await post({ url })).status, 400, url);
  }
  assert.equal((await fetch(`${base}/api/sites`, { method: 'POST', body: '{' })).status, 400);
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
});

test('checks a site once per interval', async () => {
  await store.add({ name: 'a', url: 'https://a.test/' });
  const fake = async () => ({ ok: true, code: 200, ms: 12, error: null });
  assert.equal(await runDueChecks(store, fake, 30), 1);
  assert.equal(await runDueChecks(store, fake, 30), 0);
  const [site] = await store.list();
  assert.equal(site.ok, true);
  assert.equal(site.ms, 12);
});

test('blocks internal addresses', async () => {
  for (const ip of ['127.0.0.1', '10.43.0.1', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivate(ip), true, ip);
  }
  assert.equal(isPrivate('8.8.8.8'), false);
  assert.equal(isPrivate('2606:4700::1111'), false);
  for (const url of [base, base.replace('127.0.0.1', 'localhost'), 'http://[::1]/']) {
    assert.equal((await probe(url)).error, 'Внутренний адрес запрещён', url);
  }
});

test('probe tells healthy, failing and hanging sites apart', async () => {
  const site = http.createServer((q, s) => {
    if (q.url === '/ok') s.end('ok');
    if (q.url === '/bad') s.writeHead(500).end();
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${site.address().port}`;
  const options = { allowPrivate: true, timeout: 200 };
  assert.equal((await probe(`${url}/ok`, options)).ok, true);
  assert.equal((await probe(`${url}/bad`, options)).code, 500);
  assert.equal((await probe(`${url}/hang`, options)).error, 'Нет ответа');
  site.closeAllConnections();
  site.close();
});

test('keeps history and counts uptime', async () => {
  const { id } = await store.add({ name: 'a', url: 'https://a.test/' });
  for (const ok of [true, true, false, true]) await store.saveResult(id, { ok, code: 200, ms: 10, error: null });
  const [site] = await store.list();
  assert.equal(site.uptime, 75);
  assert.deepEqual(site.history.map((c) => c.ok), [true, true, false, true]);
});

test('opens one incident per outage and closes it on recovery', async () => {
  const { id } = await store.add({ name: 'a', url: 'https://a.test/' });
  const save = (ok) => store.saveResult(id, { ok, code: null, ms: 10, error: ok ? null : 'Нет ответа' });
  await save(false);
  await save(false);
  let log = await (await fetch(`${base}/api/incidents`)).json();
  assert.equal(log.length, 1);
  assert.equal(log[0].finished, null);
  await save(true);
  log = await (await fetch(`${base}/api/incidents`)).json();
  assert.ok(log[0].finished);
});

test('exposes escaped Prometheus metrics', async () => {
  const { id } = await store.add({ name: 'a "b"', url: 'https://a.test/' });
  await store.saveResult(id, { ok: false, code: 500, ms: 1500, error: 'x' });
  const text = await (await fetch(`${base}/metrics`)).text();
  assert.match(text, /radar_build_info\{version="test"\} 1/);
  assert.ok(text.includes('radar_site_up{site="a \\"b\\"",url="https://a.test/"} 0'));
  assert.ok(text.includes('} 1.5\n'));
});

test('checks everything again on request', async () => {
  await store.add({ name: 'a', url: 'https://a.test/' });
  const fake = async () => ({ ok: true, code: 200, ms: 1, error: null });
  await runDueChecks(store, fake, 30);
  assert.equal((await fetch(`${base}/api/check`, { method: 'POST' })).status, 200);
  assert.equal(await runDueChecks(store, fake, 30), 1);
});
