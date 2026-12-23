import http from 'node:http';
import { renderMetrics } from './metrics.js';

const MAX_SITES = 50;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 10_000) throw new HttpError(413, 'Слишком большой запрос');
  }
  try {
    return JSON.parse(body) ?? {};
  } catch {
    throw new HttpError(400, 'Нужен JSON');
  }
}

export function parseSite({ name, url }) {
  let parsed;
  try {
    const text = String(url ?? '').trim();
    parsed = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new HttpError(400, 'Проверьте адрес сайта');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new HttpError(400, 'Подходят только http и https');
  if (parsed.username || parsed.password) throw new HttpError(400, 'Адрес не должен содержать пароль');
  if (parsed.href.length > 500) throw new HttpError(400, 'Адрес слишком длинный');
  return { name: String(name ?? '').trim().slice(0, 60) || parsed.hostname, url: parsed.href };
}

export function createApp({ store, version }) {
  const routes = [
    ['GET', /^\/api\/live$/, () => ({ ok: true })],
    ['GET', /^\/api\/health$/, async () => { await store.ping(); return { ok: true }; }],
    ['GET', /^\/api\/version$/, () => ({ version })],
    ['GET', /^\/api\/sites$/, () => store.list()],
    ['GET', /^\/api\/incidents$/, () => store.incidents()],
    // Outside /api/, so the frontend proxy does not expose it.
    ['GET', /^\/metrics$/, async () => renderMetrics(await store.list(), version)],
    ['POST', /^\/api\/sites$/, async (request) => {
      const site = parseSite(await readJson(request));
      if ((await store.list()).length >= MAX_SITES) throw new HttpError(409, `Можно следить максимум за ${MAX_SITES} сайтами`);
      const created = await store.add(site);
      if (!created) throw new HttpError(409, 'Этот сайт уже на радаре');
      return created;
    }],
    ['POST', /^\/api\/check$/, async () => { await store.checkNow(); return { ok: true }; }],
    ['DELETE', /^\/api\/sites\/(\d{1,9})$/, async (_, id) => {
      if (!await store.remove(Number(id))) throw new HttpError(404, 'Сайт не найден');
      return { ok: true };
    }],
  ];

  return http.createServer(async (request, response) => {
    let status = 200;
    let body;
    let type = 'application/json; charset=utf-8';
    try {
      const path = request.url.split('?')[0];
      const route = routes.find(([method, pattern]) => method === request.method && pattern.test(path));
      if (!route) throw new HttpError(404, 'Не найдено');
      body = await route[2](request, ...path.match(route[1]).slice(1));
      if (typeof body === 'string') type = 'text/plain; version=0.0.4; charset=utf-8';
      else body = JSON.stringify(body);
    } catch (e) {
      status = e.status ?? 503;
      if (!e.status) console.error(request.method, request.url, e.message);
      type = 'application/json; charset=utf-8';
      body = JSON.stringify({ error: e.status ? e.message : 'Сервис временно недоступен' });
    }
    response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    response.end(body);
  });
}
