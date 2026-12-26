const $ = id => document.getElementById(id);
const msg = (k, ...a) => chrome.i18n.getMessage(k, a);
document.documentElement.lang = chrome.i18n.getUILanguage();
for (const e of document.querySelectorAll('[data-t]')) e.textContent = msg(e.dataset.t);
chrome.runtime.sendMessage({ hello: true }).then(k => { $('st').textContent = msg(k); $('activate').hidden = k !== 'consent'; });
for (const id of ['activate', 'privacy']) $(id).onclick = async e => { e.preventDefault(); await chrome.runtime.sendMessage({ welcome: true }); window.close(); };
chrome.storage.local.get({ enabled: true, minMB: 1, skipHosts: '' }).then(c => {
  $('enabled').checked = c.enabled; $('minMB').value = c.minMB; $('skipHosts').value = c.skipHosts;
});
$('enabled').onchange = e => chrome.storage.local.set({ enabled: e.target.checked });
$('minMB').onchange = e => chrome.storage.local.set({ minMB: Math.max(0, +e.target.value || 0) });
$('skipHosts').onchange = e => chrome.storage.local.set({ skipHosts: e.target.value });
chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
  const k = 'tab' + tab.id;
  for (const m of (await chrome.storage.session.get(k))[k] ?? []) {
    const b = document.createElement('button');
    const name = new URL(m.url).pathname.split('/').pop() || m.url;
    b.textContent = msg('get', name + (m.size ? ` (${(m.size / 1048576).toFixed(1)} MB)` : ''));
    const get = async video => { const r = await chrome.runtime.sendMessage({ add: m.url, type: m.type, tabId: tab.id, list: m.list, video }); b.textContent = r.error ? msg('fail', r.error) : msg('ok'); b.disabled = true; };
    b.onclick = async () => {
      if (!m.list) return get();
      b.disabled = true; b.textContent = msg('looking');
      const r = await chrome.runtime.sendMessage({ look: m.url, tabId: tab.id });
      if (r.error || !r.video) { b.textContent = msg('fail', r.error ?? ''); return; }
      b.disabled = false;
      const v = r.video, ask = options(v);
      b.textContent = msg('get', name);
      b.before(...ask.rows);
      b.onclick = () => { for (const x of ask.rows) x.remove(); return get(ask.value()); };
      if (!ask.rows.length) b.click();
    };
    $('media').append(b);
  }
});

function trackName({ lang: l, name }, ui) {
  let n = '';
  try { n = l && l !== 'und' ? new Intl.DisplayNames([ui], { type: 'language' }).of(l) : ''; } catch { n = l; }
  return !n ? name : !name || /^(stream|audio|text|track|sub\w*)?[-_ ]?\d*$/i.test(name) || [n, l].some(x => x.toLowerCase() === name.toLowerCase()) ? n : `${n} (${name})`;
}

/** Listas para elegir calidad, audio y subtítulos; solo salen las que tienen más de una opción. */
function options(v) {
  const rows = [], ui = chrome.i18n.getUILanguage(), named = (x, i, all) => { const n = trackName(x, ui); return [x.id, !n ? x.id : x.name && !n.includes(x.name) && all.some(y => y !== x && trackName(y, ui) === n) ? `${n} (${x.name})` : n]; };
  const list = (key, opts, value) => {
    const s = document.createElement('select'), l = document.createElement('label');
    s.append(...opts.map(([id, text]) => new Option(text, id, id === value, id === value)));
    l.append(msg(key), s); rows.push(l);
    return s;
  };
  const mb = x => { const n = Math.max(1, Math.round(x.size / 1048576)) + ' MB'; return !x.size ? '' : ', ' + (x.most ? msg('upto', n) : '≈ ' + n); };
  const qs = v.qualities.map(x => [x.id, (x.height ? `${x.height}p${x.fps > 30 ? Math.round(x.fps) : ''}${x.hdr ? ' HDR' : ''}` : x.bandwidth ? `${(x.bandwidth / 1e6).toFixed(1)} Mb/s` : 'Original') + mb(x)]);
  if (v.audioOnly && qs.length) qs.push(['audio', msg('onlyaudio')]);
  const q = qs.length > 1 && list('quality', qs, v.quality), a = v.audios.length > 1 && list('audio', v.audios.map(named), v.audio);
  const s = v.subs.length && list('subs', [['', msg('nosubs')], ...v.subs.map(named), ...(v.subs.length > 1 ? [['*', msg('allsubs')]] : [])], '');
  return { rows, value: () => ({ quality: q ? q.value : v.quality, audio: a ? a.value : v.audio, subs: !s || !s.value ? [] : s.value === '*' ? v.subs.map(x => x.id) : [s.value] }) };
}
