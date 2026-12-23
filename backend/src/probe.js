import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

// The service requests URLs typed in by users, so it must never reach
// addresses inside the cluster or the local network (SSRF).
const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 3],
]) blocked.addSubnet(address, prefix, 'ipv4');
// For IPv6 only global unicast (2000::/3) is allowed.
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function isPrivate(ip) {
  if (net.isIP(ip) === 4) return blocked.check(ip, 'ipv4');
  return !globalV6.check(ip, 'ipv6');
}

function publicLookup(host, options, callback) {
  dns.lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return callback(error);
    const addresses = found.filter((a) => !isPrivate(a.address));
    if (!addresses.length) return callback(new Error('Внутренний адрес запрещён'));
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

const reasons = {
  ENOTFOUND: 'Адрес не найден',
  EAI_AGAIN: 'DNS не отвечает',
  ECONNREFUSED: 'Соединение отклонено',
  ECONNRESET: 'Соединение разорвано',
  CERT_HAS_EXPIRED: 'Сертификат истёк',
};

/** Requests the URL once and never throws. */
export function probe(target, { timeout = 8000, allowPrivate = false } = {}) {
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    let request;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, code: null, error: null, ms: Math.round(performance.now() - started), ...result });
      request?.destroy();
    };
    const timer = setTimeout(() => finish({ error: 'Нет ответа' }), timeout);
    try {
      const url = new URL(target);
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (!allowPrivate && net.isIP(host) && isPrivate(host)) {
        return finish({ error: 'Внутренний адрес запрещён' });
      }
      request = (url.protocol === 'https:' ? https : http).get(url, {
        agent: false,
        headers: { 'user-agent': 'radar-uptime/1.0' },
        ...(allowPrivate ? {} : { lookup: publicLookup }),
      }, (response) => {
        const code = response.statusCode;
        const ok = code >= 200 && code < 400;
        finish({ ok, code, error: ok ? null : `Код ответа ${code}` });
      });
      request.on('error', (e) => finish({ error: reasons[e.code] ?? e.message }));
    } catch (e) {
      finish({ error: e.message });
    }
  });
}
