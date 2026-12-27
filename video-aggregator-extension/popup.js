document.documentElement.lang = chrome.i18n.getUILanguage();
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = i18n(el.dataset.i18n);
document.getElementById('openDesktopBtn').title = i18n('openDesktopTitle');

const statusDiv = document.getElementById('status');
const list = document.getElementById('streams');
const activeTab = chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => t);

async function open(tab, url, type, referer) {
  await openPlayer(tab, url, type, null, referer);
  window.close();
}

// The protocol hand-off can't report back: say what happens next, and what it needs
function sentToDesktop() {
  statusDiv.className = 'info';
  statusDiv.textContent = i18n('sentToDesktop');
  statusDiv.hidden = false;
}
const showError = (text) => { statusDiv.className = ''; statusDiv.textContent = text; statusDiv.hidden = false; };

const findBtn = document.getElementById('findVideoBtn');
const deskBtn = document.getElementById('openDesktopBtn');
async function triggerOpen(target) {
  if (findBtn.disabled || deskBtn.disabled) return;
  findBtn.disabled = deskBtn.disabled = true;
  statusDiv.hidden = true;
  try {
    const tab = await activeTab;
    if (!tab) return showError(i18n('errNoTab'));
    const r = await chrome.runtime.sendMessage({ action: 'openFromTab', tabId: tab.id, target });
    if (r && r.error) return showError(r.error);
    if (target === 'desktop') sentToDesktop(); else window.close();
  } finally {
    findBtn.disabled = deskBtn.disabled = false;
  }
}
findBtn.addEventListener('click', () => triggerOpen('browser'));
deskBtn.addEventListener('click', () => triggerOpen('desktop'));

const sizeLabel = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : '');

// Every stream seen on the tab, newest first, so the user can pick another than the automatic choice
(async () => {
  const tab = await activeTab;
  if (!tab) return;
  const seen = await capturedStreams(tab.id);
  const best = pickStream(seen);
  const streams = seen.slice().reverse().slice(0, 12);
  for (const s of streams) {
    const u = new URL(s.url);
    const row = document.createElement('div');
    row.className = 'stream-row';
    const b = document.createElement('button');
    b.className = 'stream' + (best && s.url === best.url ? ' best' : '');
    b.title = s.url;
    b.innerHTML = '<span class="tag"></span><span class="name"></span><span class="meta"></span>';
    // An audio rendition plays with no picture: say so, or it looks like the film
    b.querySelector('.tag').textContent = s.type === 'hls' && isAudioOnly(s.url) ? i18n('audioTag') : s.type.toUpperCase();
    const rawName = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    let safeName = rawName;
    try { safeName = decodeURIComponent(rawName); } catch {}
    b.querySelector('.name').textContent = safeName;
    b.querySelector('.meta').textContent = [u.hostname, sizeLabel(s.size || 0)].filter(Boolean).join(' · ');
    b.addEventListener('click', () => open(tab, s.url, s.type, s.referer));
    const d = document.createElement('button');
    d.className = 'stream-desk';
    d.title = i18n('openDesktopTitle');
    d.setAttribute('aria-label', d.title);
    d.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
    d.addEventListener('click', async () => { const r = await openInDesktop(tab, s.url, s.type, null, s.referer); if (r.error) showError(r.error); else sentToDesktop(); });
    row.append(b, d);
    list.appendChild(row);
  }
  list.hidden = document.getElementById('streamsHead').hidden = !streams.length;
})();

const pageButton = document.getElementById('pageButton');
chrome.storage.local.get('pageButton').then(r => { pageButton.checked = r.pageButton !== false; });
pageButton.addEventListener('change', () => chrome.storage.local.set({ pageButton: pageButton.checked }));
