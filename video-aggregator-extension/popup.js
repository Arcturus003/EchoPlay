const statusDiv = document.getElementById('status');
const list = document.getElementById('streams');
const activeTab = chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => t);

async function open(tab, url, type, sub) {
  await openPlayer(tab, url, type, sub);
  window.close();
}

document.getElementById('findVideoBtn').addEventListener('click', async () => {
  statusDiv.hidden = true;
  const tab = await activeTab;
  const r = tab ? await findVideo(tab) : { error: 'Aktif sekme bulunamadı.' };
  if (r.error) { statusDiv.textContent = r.error; statusDiv.hidden = false; return; }
  open(tab, r.url, r.type, r.sub);
});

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
    const b = document.createElement('button');
    b.className = 'stream' + (best && s.url === best.url ? ' best' : '');
    b.title = s.url;
    b.innerHTML = '<span class="tag"></span><span class="name"></span><span class="meta"></span>';
    b.querySelector('.tag').textContent = s.type.toUpperCase();
    b.querySelector('.name').textContent = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.hostname);
    b.querySelector('.meta').textContent = [u.hostname, sizeLabel(s.size || 0)].filter(Boolean).join(' · ');
    b.addEventListener('click', () => open(tab, s.url, s.type));
    list.appendChild(b);
  }
  list.hidden = document.getElementById('streamsHead').hidden = !streams.length;
})();
