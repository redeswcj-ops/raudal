const $ = id => document.getElementById(id);
const msg = k => chrome.i18n.getMessage(k);
document.documentElement.lang = chrome.i18n.getUILanguage();
for (const e of document.querySelectorAll('[data-t]')) e.textContent = msg(e.dataset.t);

async function show() {
  const { consent } = await chrome.storage.local.get({ consent: false });
  $('yes').hidden = consent;
  $('no').textContent = msg(consent ? 'w_stop' : 'w_no');
  const k = await chrome.runtime.sendMessage({ hello: true });
  $('st').textContent = consent ? `${msg('w_on')} ${msg(k)}` : '';
  return k;
}
$('yes').onclick = async () => { await chrome.storage.local.set({ consent: true }); await show(); };
$('no').onclick = async () => {
  await chrome.storage.local.set({ consent: false });
  await chrome.storage.session.clear();
  await show();
  $('st').textContent = msg('w_off');
};
show();
// Al dar permiso en la aplicación o abrirla, el estado cambia solo.
setInterval(() => { if (!document.hidden && $('yes').hidden) show(); }, 3000);
