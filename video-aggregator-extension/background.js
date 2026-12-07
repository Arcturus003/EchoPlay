// Records the video streams each tab loads, and lets the player fetch them like the site does.
importScripts('shared.js');

// Remove frame blocking only for frames the player page opens. A static rule had no initiator
// condition and stripped X-Frame-Options/CSP on every site, leaving all of them frameable.
chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [1],
  addRules: [{
    id: 1,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        { header: 'X-Frame-Options', operation: 'remove' },
        { header: 'Content-Security-Policy', operation: 'remove' }
      ]
    },
    condition: { initiatorDomains: [chrome.runtime.id], resourceTypes: ['sub_frame'] }
  }]
}).catch(err => console.log('[DNR] frame rule:', err));

// DRM sites (Prime Video...) serve each DASH quality as one Widevine-encrypted .mp4: the player can't decrypt it
// and shows coloured stripes, so such files are never offered. Their header carries encv/enca/pssh boxes.
// Answers are kept per URL: the site fetches byte ranges of the same file every few seconds.
const encryptedCache = new Map();
function isEncrypted(url) {
  if (!encryptedCache.has(url)) {
    encryptedCache.set(url, (async () => {
      // Time limit: this runs inside TabManager.queue, so a host that never answers would stall every tab
      const r = await fetch(url, { headers: { Range: 'bytes=0-65535' }, signal: AbortSignal.timeout(5000) });
      if (!r.ok || !r.body) return false;
      // A host that ignores Range sends the whole film: read the first 64 KB only
      const reader = r.body.getReader();
      let head = '';
      while (head.length < 65536) {
        const { done, value } = await reader.read();
        if (done) break;
        head += new TextDecoder('latin1').decode(value);
      }
      reader.cancel().catch(() => {});
      return /encv|enca|pssh/.test(head);
    })().catch(() => false));   // can't read it: offer it as before
    if (encryptedCache.size > 200) encryptedCache.delete(encryptedCache.keys().next().value);
  }
  return encryptedCache.get(url);
}

const TabManager = {
  queue: Promise.resolve(),

  addVideoUrl(tabId, url, type, size, referer) {
    this.queue = this.queue.then(async () => {
      const result = await chrome.storage.session.get('tabVideoUrls');
      const tabVideos = result.tabVideoUrls || {};
      const list = tabVideos[tabId] = tabVideos[tabId] || [];
      const old = list.find(v => v.url === url);
      if (old) { if (size > (old.size || 0)) old.size = size; else return; }
      else if (type === 'mp4' && await isEncrypted(url)) return;
      else {
        list.push({ url, type, size, referer });
        if (list.length > 50) list.splice(0, list.length - 50);
      }
      await chrome.storage.session.set({ tabVideoUrls: tabVideos });
      // Show on the toolbar icon that this tab has something to open
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#f2b544' });
      await chrome.action.setBadgeTextColor({ tabId, color: '#1a1008' });
      await chrome.action.setBadgeText({ tabId, text: String(list.length) });
      // Ads and previews are small mp4s: offer the button only for a stream or a full-size file
      if (type === 'hls' || size > 2e6) showOpenButton(tabId);
    }).catch(err => console.log('[TabManager] addVideoUrl hatası:', err));
  },

  // One rule per video host domain, capped at 100 rules: avoids two conflicting priority-2 rules on shared CDNs
  // and keeps long browser sessions from growing dynamic rules without bound.
  // Rules outlive the site's tab on purpose: the player tab keeps streaming after it is closed.
  setRefererRule(initiator, domain) {
    this.queue = this.queue.then(async () => {
      const s = await chrome.storage.session.get(['refererRules', 'nextRuleId']);
      const refererRules = s.refererRules || {};
      let id = refererRules[domain], nextRuleId = s.nextRuleId || 1000;
      const removeRuleIds = [];
      if (id) {
        delete refererRules[domain];   // move to newest position for LRU cap
        removeRuleIds.push(id);
      } else {
        id = nextRuleId++;
        const keys = Object.keys(refererRules);
        if (keys.length >= 100) {
          const oldest = keys[0];
          removeRuleIds.push(refererRules[oldest]);
          delete refererRules[oldest];
        }
      }
      refererRules[domain] = id;
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds,
        addRules: [{
          id,
          priority: 2,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Referer', operation: 'set', value: initiator + '/' },
              { header: 'Origin', operation: 'set', value: initiator }
            ]
          },
          condition: { requestDomains: [domain], initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest', 'media'] }
        }]
      });
      await chrome.storage.session.set({ refererRules, nextRuleId });
    }).catch(err => console.log('[DNR] Referer kuralı hatası:', err));
  },

  clearTab(tabId) {
    this.queue = this.queue.then(async () => {
      const vidResult = await chrome.storage.session.get('tabVideoUrls');
      const tabVideos = vidResult.tabVideoUrls || {};
      if (tabVideos[tabId]) {
        delete tabVideos[tabId];
        await chrome.storage.session.set({ tabVideoUrls: tabVideos });
        await chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});   // tab may be gone
      }
    }).catch(err => console.log('[TabManager] clearTab hatası:', err));
  }
};

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    try {
      // The player's own requests must not record videos or add a second Referer rule for the same domain
      if (details.initiator && details.initiator.startsWith('chrome-extension://')) return;
      const tabId = details.tabId;
      const urlObj = new URL(details.url);
      const target = (urlObj.pathname + urlObj.search).toLowerCase();
      const header = (name) => (details.responseHeaders || []).find(h => h.name.toLowerCase() === name)?.value || '';

      // DASH (.mpd) is not recorded: the player can't play it, and the page itself is a better fallback
      let videoType = null;
      if (/\.m3u8(?:[?&#]|$)/.test(target)) videoType = 'hls';
      else if (/\.mp4(?:[?&#]|$)/.test(target)) videoType = 'mp4';
      else {
        const ct = header('content-type').toLowerCase();
        if (ct.includes('mpegurl')) videoType = 'hls';
        // Skip HLS/DASH fMP4 segments and chunks disguised as images
        else if ((ct.includes('video/mp4') || ct.includes('video/webm')) && !/\.(gif|jpe?g|png|webp|m4s)(?:[?&#]|$)/.test(target)) videoType = 'mp4';
      }
      if (!videoType) return;

      // Full size: Content-Range "bytes 0-1/12345" on range requests, else Content-Length
      const size = parseInt(header('content-range').split('/')[1], 10) || parseInt(header('content-length'), 10) || 0;
      // Hosts that only serve their own site (Referer check): send the site's Referer from the player too
      const initOrigin = (details.initiator && details.initiator !== 'null') ? details.initiator : urlObj.origin;
      if (tabId !== -1) TabManager.addVideoUrl(tabId, details.url, videoType, size,
        details.initiator && details.initiator !== 'null' ? details.initiator : undefined);   // who loaded it: the Referer the host expects
      TabManager.setRefererRule(initOrigin, rootDomain(urlObj.hostname));
    } catch (e) {}
  },
  { urls: ['<all_urls>'], types: ['xmlhttprequest', 'media', 'other'] },
  ['responseHeaders']
);

// Open the tab's video straight away (shortcut, page context menu); flash "!" on the icon if there is none
async function openFromTab(tab) {
  const r = await findVideo(tab);
  if (!r.error) return openPlayer(tab, r.url, r.type, r.sub);
  await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
  setTimeout(async () => {
    const n = (await capturedStreams(tab.id)).length;
    chrome.action.setBadgeText({ tabId: tab.id, text: n ? String(n) : '' }).catch(() => {});
  }, 3000);
}

// Alt+Shift+V
chrome.commands.onCommand.addListener((command, tab) => { if (command === 'open-player' && tab) openFromTab(tab); });

// Popup delegates findVideo/openPlayer here so slow YouTube yt-dlp runs survive if the popup closes
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = msg && (msg.tabId || sender.tab?.id);   // no tabId: the page's own button sent it
  if (msg && msg.action === 'openFromTab' && tabId) {
    (async () => {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) return sendResponse({ error: 'Aktif sekme bulunamadı.' });
      const r = await findVideo(tab);
      if (r.error) return sendResponse({ error: r.error });
      if (msg.target === 'desktop') {
        if (r.type === 'iframe') return sendResponse({ error: 'Bu sayfa yalnızca tarayıcı içi gömülü oynatıcı (iframe) destekliyor.' });
        const d = await openInDesktop(tab, r.url, r.type, r.sub, r.referer);
        if (d.error) return sendResponse({ error: d.error });
      } else {
        await openPlayer(tab, r.url, r.type, r.sub);
      }
      sendResponse({ ok: true });
    })();
    return true;
  }
});

// Right click: a video, a link to a video file, or anywhere on the page
const MEDIA_LINK = ['*://*/*.mp4*', '*://*/*.m3u8*', '*://*/*.webm*', '*://*/*.mkv*', '*://*/*.mov*'];
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'video', title: 'Bu videoyu Benim Oynatıcım ile aç', contexts: ['video'] });
    chrome.contextMenus.create({ id: 'link', title: 'Bağlantıyı Benim Oynatıcım ile aç', contexts: ['link'], targetUrlPatterns: MEDIA_LINK });
    chrome.contextMenus.create({ id: 'page', title: 'Sayfadaki videoyu Benim Oynatıcım ile aç', contexts: ['page', 'frame'] });
  });
});

function onMenu(info, tab) {
  const url = info.menuItemId === 'video' ? info.srcUrl : info.menuItemId === 'link' ? info.linkUrl : '';
  // A blob: video (MSE) can't be opened elsewhere: fall back to what the tab loaded
  if (!url || url.startsWith('blob:')) return openFromTab(tab);
  return openPlayer(tab, url, /\.m3u8(?:[?#]|$)/i.test(new URL(url).pathname) ? 'hls' : 'video');
}
chrome.contextMenus.onClicked.addListener(onMenu);

chrome.tabs.onRemoved.addListener((tabId) => TabManager.clearTab(tabId));

// Dynamic rules survive a browser restart but their numbering (session storage) doesn't: start clean,
// or a stale rule would send an old site's Referer to a host another site uses now
function clearRefererRules() {
  TabManager.queue = TabManager.queue.then(async () => {
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    if (rules.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: rules.map(r => r.id) });
    await chrome.storage.session.remove(['refererRules', 'nextRuleId']);
  }).catch(err => console.log('[DNR] eski kurallar silinemedi:', err));
  return TabManager.queue;
}
chrome.runtime.onStartup.addListener(clearRefererRules);
chrome.runtime.onInstalled.addListener(clearRefererRules);

// A new page in the tab (e.g. next episode): forget the old one's videos (Referer rules stay for the player)
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' || changeInfo.url) TabManager.clearTab(tabId);
  if (changeInfo.status === 'complete' && isYouTubeVideo(tab.url || '')) showOpenButton(tabId);
});

// "EchoPlay'de aç" pill in the page's corner, once per page; off when the popup switch says so
async function showOpenButton(tabId) {
  const { pageButton } = await chrome.storage.local.get('pageButton');
  if (pageButton === false) return;
  chrome.scripting.executeScript({ target: { tabId }, func: injectOpenButton }).catch(() => {});   // chrome:// and store pages refuse
}

// Runs in the page (isolated world). Shadow DOM keeps the site's CSS out.
function injectOpenButton() {
  if (window.__echoBtn) return;
  window.__echoBtn = true;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .pill{display:flex;align-items:center;gap:8px;padding:9px 10px 9px 14px;border-radius:999px;background:#1a1311;color:#f4efe6;
      font:600 14px/1 "Segoe UI",system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.45);border:1px solid #3a2a24;
      animation:in .35s cubic-bezier(.2,.8,.2,1)}
    @keyframes in{from{opacity:0;transform:translateY(12px)}}
    @media (prefers-reduced-motion:reduce){.pill{animation:none}}
    button{all:unset;cursor:pointer;display:flex;align-items:center;gap:8px}
    .open:hover{color:#f7c565}.open:focus-visible,.x:focus-visible{outline:2px solid #f2b544;outline-offset:3px;border-radius:6px}
    .play{width:22px;height:22px;border-radius:50%;background:#f2b544;display:grid;place-items:center}
    .play::after{content:"";margin-left:2px;border-left:8px solid #1a1008;border-top:5px solid transparent;border-bottom:5px solid transparent}
    .x{color:#a08f7d;font-size:18px;padding:0 4px}.x:hover{color:#f4efe6}
    .label{max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.err .label{color:#f2b544}
    .open[aria-busy="true"]{cursor:progress;color:#c9bcab}
  </style><div class="pill"><button class="open" type="button"><span class="play"></span><span class="label" role="status">EchoPlay'de aç</span></button>
  <button class="x" type="button" aria-label="Kapat">×</button></div>`;
  const open = root.querySelector('.open'), label = root.querySelector('.label'), pill = root.querySelector('.pill');
  // yt-dlp takes seconds on YouTube: one request at a time, and the popup's errors shown here too
  open.onclick = async () => {
    if (open.getAttribute('aria-busy') === 'true') return;
    open.setAttribute('aria-busy', 'true');
    pill.classList.remove('err');
    label.textContent = 'Açılıyor…';
    const r = await chrome.runtime.sendMessage({ action: 'openFromTab' }).catch(e => ({ error: e.message }));
    open.removeAttribute('aria-busy');
    const error = r && r.error;
    pill.classList.toggle('err', !!error);
    label.textContent = error || "EchoPlay'de aç";
    label.title = error || '';
  };
  root.querySelector('.x').onclick = () => host.remove();
  (document.body || document.documentElement).appendChild(host);
}

