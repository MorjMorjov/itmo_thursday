// Local run without a database: serves the frontend and API on one port.
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { createApp } from './app.js';
import { startChecker } from './checker.js';
import { MemoryStore } from './memory-store.js';
import { probe } from './probe.js';

const root = new URL('../../', import.meta.url);
const version = (await readFile(new URL('VERSION', root), 'utf8')).trim();
const store = new MemoryStore();
const api = createApp({ store, version });
startChecker(store, probe, { intervalSec: 5 });

const types = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
http.createServer(async (request, response) => {
  if (request.url.startsWith('/api/')) return api.emit('request', request, response);
  const file = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' }[request.url];
  if (!file) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': `${types[file.split('.')[1]]}; charset=utf-8` });
  response.end(await readFile(new URL(`frontend/${file}`, root)));
}).listen(5173, '127.0.0.1', () => console.log('http://localhost:5173'));
