const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function api(path, options) {
  const response = await fetch(`/api/${path}`, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'Сервер не отвечает');
  return body;
}

/** Bar per check: height is response time, colour is the result. */
function chart(history) {
  const max = Math.max(200, ...history.map((c) => c.ms));
  const box = el('div', { className: 'chart' }, ...history.map((c) => {
    const bar = el('i', { className: c.ok ? '' : 'bad', title: c.ok ? `${c.ms} мс` : 'Недоступен' });
    bar.style.height = c.ok ? `${Math.max(8, 100 * c.ms / max)}%` : '100%';
    return bar;
  }));
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `Последние проверки: ${history.length}, сбоев: ${history.filter((c) => !c.ok).length}`);
  return box;
}

const percent = (value) => (value === null ? '—' : `${(Math.floor(value * 10) / 10).toLocaleString('ru')}%`);

const stateOf = (site) => (site.ok === null ? 'wait' : site.ok ? 'up' : 'down');

function card(site) {
  const state = stateOf(site);
  const remove = el('button', { type: 'button', className: 'remove', textContent: 'Удалить' });
  remove.setAttribute('aria-label', `Удалить ${site.name}`);
  remove.onclick = () => act(() => api(`sites/${site.id}`, { method: 'DELETE' }));
  return el('li', { className: `site ${state}` },
    el('div', { className: 'who' },
      el('strong', { textContent: site.name }),
      el('a', { href: site.url, target: '_blank', rel: 'noreferrer', textContent: site.url })),
    el('div', { className: 'state', textContent: { wait: 'Проверяется', up: 'Работает', down: site.error }[state] }),
    chart(site.history),
    el('div', { className: 'uptime', textContent: percent(site.uptime), title: 'Доступность за 24 часа' }),
    el('div', { className: 'ms', textContent: site.ok ? `${site.ms} мс` : '—' }),
    remove);
}

// Response time to distance: the rings are 100 ms, 500 ms and 2 s.
function distance({ ok, ms }) {
  if (!ok) return 100;
  const stops = [[0, 10], [100, 33], [500, 67], [2000, 97]];
  for (let i = 1; i < stops.length; i++) {
    const [[ms0, r0], [ms1, r1]] = [stops[i - 1], stops[i]];
    if (ms <= ms1) return r0 + (r1 - r0) * (ms - ms0) / (ms1 - ms0);
  }
  return 97;
}

function svg(tag, attributes, text = '') {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.textContent = text;
  return node;
}

function renderRadar(sites) {
  $('blips').replaceChildren(...sites.filter((s) => s.ok !== null).map((site) => {
    const angle = site.id * 2.39996; // golden angle spreads the sites evenly
    const x = Math.cos(angle) * distance(site);
    const y = Math.sin(angle) * distance(site);
    const blip = svg('g', { class: site.ok ? 'up' : 'down' });
    blip.append(
      svg('circle', { cx: x, cy: y, r: 3.5 }),
      svg('text', { x: x + (x > 40 ? -6 : 6), y: y + 2, 'text-anchor': x > 40 ? 'end' : 'start' }, site.name.slice(0, 18)));
    return blip;
  }));
  const down = sites.filter((s) => s.ok === false);
  $('headline').textContent = !sites.length ? 'Радар ждёт первый сайт'
    : down.length ? `Не отвечает: ${down.map((s) => s.name).join(', ')}`
      : sites.some((s) => s.ok === null) ? 'Идёт первая проверка' : 'Все сайты работают';
}

function render(sites) {
  renderRadar(sites);
  const down = sites.filter((s) => s.ok === false).length;
  $('summary').textContent = !sites.length ? 'Пока пусто'
    : down ? `Недоступно: ${down} из ${sites.length}` : `Сайтов под наблюдением: ${sites.length}`;
  $('summary').className = down ? 'alarm' : '';
  $('sites').replaceChildren(...sites.length
    ? sites.map(card)
    : [el('li', { className: 'empty', textContent: 'Добавьте первый сайт, и радар начнёт проверять его каждые 30 секунд.' })]);
}

const time = (iso) => new Date(iso).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function duration({ started, finished }) {
  const seconds = Math.max(0, Math.round((new Date(finished ?? Date.now()) - new Date(started)) / 1000));
  if (seconds < 60) return `${seconds} с`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} мин`;
  return `${Math.floor(seconds / 3600)} ч ${Math.floor(seconds % 3600 / 60)} мин`;
}

function renderIncidents(incidents) {
  $('incidents').replaceChildren(...incidents.length
    ? incidents.map((i) => el('li', { className: i.finished ? '' : 'open' },
      el('time', { textContent: time(i.started) }),
      el('strong', { textContent: i.name }),
      el('span', { textContent: i.error }),
      el('span', { textContent: i.finished ? `Длился ${duration(i)}` : `Идёт ${duration(i)}` })))
    : [el('li', { className: 'empty', textContent: 'Сбоев не было.' })]);
}

async function refresh() {
  // Keep keyboard focus: do not redraw a list the user is working in.
  if ($('sites').contains(document.activeElement)) return;
  try {
    render(await api('sites'));
    renderIncidents(await api('incidents'));
    $('version').textContent = `v${(await api('version')).version}`;
  } catch {
    $('summary').textContent = 'Нет связи с сервером';
    $('summary').className = 'alarm';
  }
}

async function act(work) {
  $('error').textContent = '';
  try {
    await work();
  } catch (e) {
    $('error').textContent = e.message;
  }
  document.activeElement?.blur();
  await refresh();
}

$('add').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  act(async () => {
    await api('sites', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    form.reset();
  });
};

$('check').onclick = () => act(() => api('check', { method: 'POST' }));

refresh();
setInterval(refresh, 3000);
