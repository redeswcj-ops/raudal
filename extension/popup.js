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
    b.onclick = async () => { const r = await chrome.runtime.sendMessage({ add: m.url, type: m.type, tabId: tab.id }); b.textContent = r.error ? msg('fail', r.error) : msg('ok'); b.disabled = true; };
    $('media').append(b);
  }
});
