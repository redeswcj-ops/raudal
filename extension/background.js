const APP = 'http://127.0.0.1:17890/api/ext/';
const DEFAULTS = { enabled: true, minMB: 1, skipHosts: '' };

const msg = (k, ...a) => chrome.i18n.getMessage(k, a.map(String));

// Sin el permiso que se da en bienvenida.html no se lee ni se envía nada.
const consent = async () => (await chrome.storage.local.get({ consent: false })).consent;
const welcome = () => chrome.tabs.create({ url: chrome.runtime.getURL('bienvenida.html') });

// Se abre una sola vez, también en las copias que ya estaban instaladas antes de pedir permiso.
chrome.storage.local.get({ consent: false, welcomed: false }).then(async s => {
  if (s.consent || s.welcomed) return;
  await chrome.storage.local.set({ welcomed: true });
  await welcome();
});

async function send(op, body, ms = 12000) {
  if (!await consent()) throw Object.assign(new Error(msg('consent')), { status: 'consent' });
  const r = await fetch(APP + op, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
  return j;
}
async function cookiesFor(url) {
  const list = await chrome.cookies.getAll({ url });
  return list.map(c => `${c.name}=${c.value}`).join('; ');
}
const note = message => chrome.notifications.create({ type: 'basic', iconUrl: 'icon.png', title: msg('name'), message });

// El navegador retiene la descarga hasta llamar a suggest(). Si la app no puede con ella, sigue aquí.
if (chrome.downloads.onDeterminingFilename) chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  capture(item).then(taken => {
    if (!taken) return suggest();
    chrome.downloads.cancel(item.id, () => { void chrome.runtime.lastError; suggest(); chrome.downloads.erase({ id: item.id }); });
  }, () => suggest());
  return true;
});
// Firefox no permite retener la descarga: sigue su curso y se cancela solo cuando la app la acepta.
else chrome.downloads.onCreated.addListener(async item => {
  try {
    if (item.state !== 'in_progress' || !await capture(item)) return;
    await chrome.downloads.cancel(item.id).catch(() => {});
    // Un archivo rápido puede terminar antes de que la aplicación conteste: su copia sobra.
    const [now] = await chrome.downloads.search({ id: item.id });
    if (now?.state === 'complete') await chrome.downloads.removeFile(item.id);
    await chrome.downloads.erase({ id: item.id });
  } catch {}
});

async function capture(item) {
  const cfg = await chrome.storage.local.get(DEFAULTS);
  const url = item.finalUrl || item.url;
  if (!await consent() || !cfg.enabled || item.incognito || !/^https?:/.test(url)) return false;
  if (item.byExtensionId && item.byExtensionId !== chrome.runtime.id) return false;
  if (item.totalBytes > 0 && item.totalBytes < cfg.minMB * 1048576) return false;
  const host = new URL(url).hostname;
  if (cfg.skipHosts.split(/[\s,]+/).some(h => h && (host === h || host.endsWith('.' + h)))) return false;
  const r = await send('capture', {
    url, name: item.filename.split(/[\\/]/).pop(), size: item.totalBytes, mime: item.mime, referrer: item.referrer, cookies: await cookiesFor(url), userAgent: navigator.userAgent,
  });
  return r.accepted;
}

async function addUrl(url, tab, type, extra) {
  if (!await consent()) throw Object.assign(new Error(msg('consent')), { status: 'consent' });
  return send('add', { ...await source(url, tab), type, ...extra });
}
const source = async (url, tab) => ({ url, referrer: tab?.url, cookies: tab?.incognito ? '' : await cookiesFor(url), userAgent: navigator.userAgent });

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'one', title: msg('one'), contexts: ['link', 'image', 'video', 'audio'] });
    chrome.contextMenus.create({ id: 'all', title: msg('all'), contexts: ['page', 'link', 'selection'] });
  });
});
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!await consent()) return welcome();
  try {
    if (info.menuItemId === 'one') { await addUrl(info.linkUrl || info.srcUrl, tab, ''); return note(msg('added')); }
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: () => [...new Set([...document.links].map(a => a.href.split('#')[0]).concat([...document.querySelectorAll('img,video,audio,source')].map(e => e.src)))].filter(u => /^https?:/.test(u)),
    });
    const r = await send('links', { links: result });
    note(msg('sent', r.count));
  } catch (e) { note(msg(e.status === 403 ? 'pair' : 'noapp')); }
});

// Vídeo y audio de la pestaña: solo se anotan las direcciones, en memoria de sesión.
let queue = Promise.resolve();
const update = (tabId, f) => (queue = queue.then(async () => {
  if (!await consent()) return;
  const k = 'tab' + tabId, v = (await chrome.storage.session.get(k))[k] ?? [];
  const n = f(v);
  await chrome.storage.session.set({ [k]: n });
  chrome.action.setBadgeText({ tabId, text: n.length ? String(n.length) : '' }).catch(() => {});
}).catch(() => {}));
chrome.webRequest.onHeadersReceived.addListener(d => {
  if (d.tabId < 0) return;
  if (d.type === 'main_frame') return void update(d.tabId, () => []);
  const head = n => d.responseHeaders?.find(x => x.name.toLowerCase() === n)?.value ?? '';
  const type = head('content-type').split(';')[0].toLowerCase();
  const list = /mpegurl|dash\+xml/.test(type) || /\.(m3u8|mpd)($|\?)/.test(d.url);
  const media = /^(video|audio)\//.test(type) && !/mp2t|iso\.segment/.test(type);
  const size = +(head('content-range').split('/')[1] || head('content-length')) || 0;
  if (!list && (!media || size < 500000)) return;
  update(d.tabId, l => l.some(x => x.url === d.url) || l.length >= 30 ? l : [...l, { url: d.url, type, size, list }]);
}, { urls: ['http://*/*', 'https://*/*'], types: ['main_frame', 'media', 'xmlhttprequest', 'other'] }, ['responseHeaders']);
chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove('tab' + id));

chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m.hello) send('hello', {}, 2000).then(() => reply('connected'), e => reply(e.status === 403 ? 'pair' : e.status === 'consent' ? 'consent' : 'closed'));
  if (m.welcome) welcome().then(() => reply());
  if (m.look) chrome.tabs.get(m.tabId).then(async t => send('look', await source(m.look, t), 30000)).then(reply, e => reply({ error: e.message }));
  if (m.add) chrome.tabs.get(m.tabId).then(t => addUrl(m.add, t, m.type, m.list ? { name: t.title, video: m.video } : {})).then(() => reply({ ok: true }), e => reply({ error: e.message }));
  return true;
});
