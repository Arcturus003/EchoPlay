// Records the video streams each tab loads, and lets the player fetch them like the site does.
importScripts('shared.js', 'youtube.js');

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
const latin1Decoder = typeof TextDecoder === 'function' ? new TextDecoder('latin1') : null;
function decodeLatin1(bytes) {
  if (latin1Decoder) return latin1Decoder.decode(bytes, { stream: false });
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function isEncrypted(url, referer) {
  if (!encryptedCache.has(url)) {
    encryptedCache.set(url, (async () => {
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl && typeof setTimeout === 'function' ? setTimeout(() => ctrl.abort(), 5000) : 0;
      const signal = ctrl ? ctrl.signal : AbortSignal.timeout(5000);
      try {
        const probe = () => fetch(url, { headers: { Range: 'bytes=0-65535' }, signal });
        let r = await probe();
        if (referer && (r.status === 401 || r.status === 403)) r = await withReferer(referer, probe);   // the host checks the site
        if (!r.ok || !r.body) return false;
        // A host that ignores Range sends the whole film: read up to 64 KB and abort as soon as DRM boxes appear
        const reader = r.body.getReader();
        let head = '';
        let encrypted = false;
        while (head.length < 65536) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength) {
            // Keep a 4-byte overlap boundary by appending onto head
            head += decodeLatin1(value);
            if (/encv|enca|pssh/.test(head)) { encrypted = true; break; }
          }
        }
        if (ctrl) ctrl.abort();
        else reader.cancel().catch(() => {});
        return encrypted;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })().catch(() => false));   // can't read it: offer it as before
    if (encryptedCache.size > 200) encryptedCache.delete(encryptedCache.keys().next().value);
  }
  return encryptedCache.get(url);
}

let pageButtonEnabled = null;
async function isPageButtonEnabled() {
  if (pageButtonEnabled === null) {
    const { pageButton } = await chrome.storage.local.get('pageButton');
    pageButtonEnabled = pageButton !== false;
  }
  return pageButtonEnabled;
}
if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.pageButton) pageButtonEnabled = changes.pageButton.newValue !== false;
  });
}

const TabManager = {
  queue: Promise.resolve(),
  pages: new Map(),
  injected: new Map(),   // tabId -> page Symbol where the pill was already injected
  cachedPage: new Map(),
  cache: null,           // in-memory mirror of tabVideoUrls for this SW lifetime

  async ensureCache() {
    if (!this.cache) {
      const result = await chrome.storage.session.get('tabVideoUrls');
      this.cache = result.tabVideoUrls || {};
    }
    return this.cache;
  },

  async addVideoUrl(tabId, url, type, size, referer) {
    if (!this.pages.has(tabId)) this.pages.set(tabId, Symbol());
    const page = this.pages.get(tabId);

    // Synchronous duplicate fast-path: skip repeated range and playlist requests before storage or header checks
    if (this.cache && this.cache[tabId] && this.cachedPage.get(tabId) === page) {
      const known = this.cache[tabId].find(v => v.url === url);
      if (known && !(size > (known.size || 0))) return;
    }

    if (type === 'mp4') {
      // Pieces of the playlist already found: no check request for each. A big one can be a video of its own
      if (size < 20e6 && this.cache && this.cachedPage.get(tabId) === page && this.cache[tabId]?.some(v => v.type === 'hls' && !isAudioOnly(v.url))) return;
      // A slow header check must neither block storage nor write back after navigation.
      if (await isEncrypted(url, referer) || this.pages.get(tabId) !== page) return;
    }
    this.queue = this.queue.then(async () => {
      if (this.pages.get(tabId) !== page) return;
      const tabVideos = await this.ensureCache();
      this.cachedPage.set(tabId, page);
      const list = tabVideos[tabId] = tabVideos[tabId] || [];
      const prevLen = list.length;
      const old = list.find(v => v.url === url);
      if (old) { if (size > (old.size || 0)) old.size = size; else return; }
      else {
        list.push({ url, type, size, referer, ts: Date.now() });
        // Full: the oldest mp4 goes first. A stream cut into .mp4 pieces would push out its own playlist
        if (list.length > 50) list.splice(Math.max(0, list.findIndex(v => v.type !== 'hls')), 1);
      }
      try { await chrome.storage.session.set({ tabVideoUrls: tabVideos }); }
      catch (err) { this.cache = null; throw err; }
      // Show on the toolbar icon that this tab has something to open (set colours only on first item, text only on count change)
      if (prevLen === 0) {
        await chrome.action.setBadgeBackgroundColor({ tabId, color: '#f2b544' });
        await chrome.action.setBadgeTextColor({ tabId, color: '#1a1008' });
      }
      if (list.length !== prevLen) {
        await chrome.action.setBadgeText({ tabId, text: String(list.length) });
      }
      // Ads and previews are small mp4s: offer the button at most once per page load
      if ((type === 'hls' || size > 2e6) && this.injected.get(tabId) !== page) {
        this.injected.set(tabId, page);
        showOpenButton(tabId);
      }
    }).catch(err => console.log('[TabManager] addVideoUrl hatası:', err));
  },

  // since: keep the videos seen from that time on (and the checks still running)
  clearTab(tabId, since = Infinity) {
    if (since === Infinity) this.pages.delete(tabId);
    this.cachedPage.delete(tabId);
    this.injected.delete(tabId);
    this.queue = this.queue.then(async () => {
      const tabVideos = await this.ensureCache();
      if (tabVideos[tabId]) {
        const kept = tabVideos[tabId].filter(v => v.ts >= since);
        if (kept.length) tabVideos[tabId] = kept;
        else delete tabVideos[tabId];
        await chrome.storage.session.set({ tabVideoUrls: tabVideos });
        await chrome.action.setBadgeText({ tabId, text: kept.length ? String(kept.length) : '' }).catch(() => {});   // tab may be gone
      }
    }).catch(err => console.log('[TabManager] clearTab hatası:', err));
  }
};

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    try {
      const tabId = details.tabId;
      if (tabId === -1 || (details.statusCode !== 200 && details.statusCode !== 206)) return;
      // The player's own requests must not record videos
      if (details.initiator && details.initiator.startsWith('chrome-extension://')) return;

      let ct = '', cr = '', cl = '';
      const headers = details.responseHeaders;
      if (headers) {
        for (let i = 0; i < headers.length; i++) {
          const n = headers[i].name;
          if (!n) continue;
          const low = n.toLowerCase();
          if (low === 'content-type') ct = (headers[i].value || '').toLowerCase();
          else if (low === 'content-range') cr = headers[i].value || '';
          else if (low === 'content-length') cl = headers[i].value || '';
        }
      }

      const urlObj = new URL(details.url);
      const target = (urlObj.pathname + urlObj.search).toLowerCase();

      // DASH (.mpd) is not recorded: the player can't play it, and the page itself is a better fallback
      let videoType = null;
      if (/\.m3u8(?:[?&#]|$)/.test(target)) videoType = 'hls';
      else if (/\.mp4(?:[?&#]|$)/.test(target)) videoType = 'mp4';
      else if (ct) {
        if (ct.includes('mpegurl')) videoType = 'hls';
        // Skip HLS/DASH fMP4 segments and chunks disguised as images
        else if ((ct.includes('video/mp4') || ct.includes('video/webm')) && !/\.(gif|jpe?g|png|webp|m4s)(?:[?&#]|$)/.test(target)) videoType = 'mp4';
      }
      if (!videoType) return;

      // Full size: Content-Range "bytes 0-1/12345" on range requests, else Content-Length
      const slashIdx = cr.indexOf('/');
      const size = (slashIdx >= 0 ? parseInt(cr.slice(slashIdx + 1), 10) : 0) || parseInt(cl, 10) || 0;
      TabManager.addVideoUrl(tabId, details.url, videoType, size,
        details.initiator && details.initiator !== 'null' ? details.initiator : undefined);   // who loaded it: the Referer the host expects
    } catch (e) {}
  },
  { urls: ['<all_urls>'], types: ['xmlhttprequest', 'media', 'other'] },
  ['responseHeaders']
);

// Open the tab's video straight away (shortcut, page context menu); flash "!" on the icon if there is none
async function openFromTab(tab) {
  const r = await findVideo(tab);
  if (!r.error) return openPlayer(tab, r.url, r.type, r.sub, r.referer);
  await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
  setTimeout(async () => {
    const n = (await capturedStreams(tab.id)).length;
    chrome.action.setBadgeText({ tabId: tab.id, text: n ? String(n) : '' }).catch(() => {});
  }, 3000);
}

// Alt+Shift+V
chrome.commands.onCommand.addListener((command, tab) => { if (command === 'open-player' && tab) openFromTab(tab); });

// Popup delegates findVideo/openPlayer here so slow YouTube lookups survive if the popup closes
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = msg && (msg.tabId || sender.tab?.id);   // no tabId: the page's own button sent it
  if (msg && msg.action === 'openFromTab' && tabId) {
    (async () => {
      try {
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (!tab) return sendResponse({ error: i18n('errNoTab') });
        const r = await findVideo(tab);
        if (r.error) return sendResponse({ error: r.error });
        if (msg.target === 'desktop') {
          if (r.type === 'iframe') return sendResponse({ error: i18n('errIframeOnly') });
          const d = await openInDesktop(tab, r.url, r.type, r.sub, r.referer);
          if (d.error) return sendResponse({ error: d.error });
        } else {
          await openPlayer(tab, r.url, r.type, r.sub, r.referer);
        }
        sendResponse({ ok: true });
      } catch (e) {
        console.log('[EchoPlay] açılamadı:', e);
        sendResponse({ error: i18n('errOpen') });
      }
    })();
    return true;
  }
});

// Right click: a video, a link to a video file, or anywhere on the page
const MEDIA_LINK = ['*://*/*.mp4*', '*://*/*.m3u8*', '*://*/*.webm*', '*://*/*.mkv*', '*://*/*.mov*'];
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'video', title: i18n('menuVideo'), contexts: ['video'] });
    chrome.contextMenus.create({ id: 'link', title: i18n('menuLink'), contexts: ['link'], targetUrlPatterns: MEDIA_LINK });
    chrome.contextMenus.create({ id: 'page', title: i18n('menuPage'), contexts: ['page', 'frame'] });
  });
});

function onMenu(info, tab) {
  const url = info.menuItemId === 'video' ? info.srcUrl : info.menuItemId === 'link' ? info.linkUrl : '';
  // A blob: video (MSE) can't be opened elsewhere: fall back to what the tab loaded
  if (!url || url.startsWith('blob:')) return openFromTab(tab);
  return openPlayer(tab, url, /\.m3u8(?:[?#]|$)/i.test(new URL(url).pathname) ? 'hls' : 'video', null, originOf(info.frameUrl));
}
chrome.contextMenus.onClicked.addListener(onMenu);

chrome.tabs.onRemoved.addListener((tabId) => { TabManager.clearTab(tabId); setReferer(tabId, ''); });

// Up to 1.14 the Referer rules were dynamic ones, which outlive an update: they must not override the per-tab rule
chrome.runtime.onInstalled.addListener(async () => {
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: rules.map(r => r.id) });
});

// A new page in the tab (e.g. next episode): forget the old one's videos
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading') TabManager.clearTab(tabId);
  // The address changed without a load: such a site may have fetched the new video just before
  else if (changeInfo.url) TabManager.clearTab(tabId, Date.now() - 5000);
  const url = (tab && tab.url) || changeInfo.url || '';
  if ((changeInfo.status === 'complete' || changeInfo.url) && typeof youTubeStream === 'function' && isYouTubeVideo(url)) showOpenButton(tabId);
});

// "EchoPlay'de aç" pill in the page's corner, once per page; off when the popup switch says so
async function showOpenButton(tabId) {
  if (!(await isPageButtonEnabled())) return;
  chrome.scripting.executeScript({ target: { tabId }, func: injectOpenButton }).catch(() => {});   // chrome:// and store pages refuse
}

// Runs in the page (isolated world). Shadow DOM keeps the site's CSS out.
function injectOpenButton() {
  const url = location.href;
  if (window.__echoBtn === url) return;
  window.__echoBtn = url;
  if (document.getElementById('__echoPlayPill')) return;
  const i18n = (key) => chrome.i18n.getMessage(key);   // runs in the page: shared.js isn't there
  const host = document.createElement('div');
  host.id = '__echoPlayPill';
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
  </style><div class="pill"><button class="open" type="button"><span class="play"></span><span class="label" role="status">${i18n('pillOpen')}</span></button>
  <button class="x" type="button" aria-label="${i18n('close')}">×</button></div>`;
  const open = root.querySelector('.open'), label = root.querySelector('.label'), pill = root.querySelector('.pill');
  // A YouTube lookup takes seconds: one request at a time, and the popup's errors shown here too
  open.onclick = async () => {
    if (open.getAttribute('aria-busy') === 'true') return;
    open.setAttribute('aria-busy', 'true');
    pill.classList.remove('err');
    label.textContent = i18n('pillOpening');
    const r = await chrome.runtime.sendMessage({ action: 'openFromTab' }).catch(e => ({ error: e.message }));
    open.removeAttribute('aria-busy');
    const error = r && r.error;
    pill.classList.toggle('err', !!error);
    label.textContent = error || i18n('pillOpen');
    label.title = error || '';
  };
  root.querySelector('.x').onclick = () => host.remove();
  (document.body || document.documentElement).appendChild(host);
}

