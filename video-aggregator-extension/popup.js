const statusDiv = document.getElementById('status');
const list = document.getElementById('streams');
const activeTab = chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => t);

async function open(tab, url, type, sub) {
  await openPlayer(tab, url, type, sub);
  window.close();
}

const findBtn = document.getElementById('findVideoBtn');
const deskBtn = document.getElementById('openDesktopBtn');
async function triggerOpen(target) {
  if (findBtn.disabled || deskBtn.disabled) return;
  findBtn.disabled = deskBtn.disabled = true;
  statusDiv.hidden = true;
  try {
    const tab = await activeTab;
    if (!tab) { statusDiv.textContent = 'Aktif sekme bulunamadı.'; statusDiv.hidden = false; return; }
    const r = await chrome.runtime.sendMessage({ action: 'openFromTab', tabId: tab.id, target });
    if (r && r.error) { statusDiv.textContent = r.error; statusDiv.hidden = false; return; }
    window.close();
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
    b.querySelector('.tag').textContent = s.type.toUpperCase();
    const rawName = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    let safeName = rawName;
    try { safeName = decodeURIComponent(rawName); } catch {}
    b.querySelector('.name').textContent = safeName;
    b.querySelector('.meta').textContent = [u.hostname, sizeLabel(s.size || 0)].filter(Boolean).join(' · ');
    b.addEventListener('click', () => open(tab, s.url, s.type));
    const d = document.createElement('button');
    d.className = 'stream-desk';
    d.title = 'Masaüstü EchoPlay uygulamasında aç';
    d.textContent = '🖥';
    d.addEventListener('click', async () => { await openInDesktop(tab, s.url, s.type); window.close(); });
    row.append(b, d);
    list.appendChild(row);
  }
  list.hidden = document.getElementById('streamsHead').hidden = !streams.length;
})();

const pageButton = document.getElementById('pageButton');
chrome.storage.local.get('pageButton').then(r => { pageButton.checked = r.pageButton !== false; });
pageButton.addEventListener('change', () => chrome.storage.local.set({ pageButton: pageButton.checked }));
