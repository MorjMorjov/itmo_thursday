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
    el('div', { className: 'ms', textContent: site.ok ? `${site.ms} мс` : '—' }),
    remove);
}

function render(sites) {
  const down = sites.filter((s) => s.ok === false).length;
  $('summary').textContent = !sites.length ? 'Пока пусто'
    : down ? `Недоступно: ${down} из ${sites.length}` : `Сайтов под наблюдением: ${sites.length}`;
  $('summary').className = down ? 'alarm' : '';
  $('sites').replaceChildren(...sites.length
    ? sites.map(card)
    : [el('li', { className: 'empty', textContent: 'Добавьте первый сайт, и радар начнёт проверять его каждые 30 секунд.' })]);
}

async function refresh() {
  // Keep keyboard focus: do not redraw a list the user is working in.
  if ($('sites').contains(document.activeElement)) return;
  try {
    render(await api('sites'));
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

refresh();
setInterval(refresh, 3000);
