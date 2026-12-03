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

const TabManager = {
  queue: Promise.resolve(),

  addVideoUrl(tabId, url, type, size) {
    this.queue = this.queue.then(async () => {
      const result = await chrome.storage.session.get('tabVideoUrls');
      const tabVideos = result.tabVideoUrls || {};
      const list = tabVideos[tabId] = tabVideos[tabId] || [];
      const old = list.find(v => v.url === url);
      if (old) { if (size > (old.size || 0)) old.size = size; else return; }
      else {
        list.push({ url, type, size });
        if (list.length > 50) list.splice(0, list.length - 50);
      }
      await chrome.storage.session.set({ tabVideoUrls: tabVideos });
      // Show on the toolbar icon that this tab has something to open
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#d81b60' });
      await chrome.action.setBadgeText({ tabId, text: String(list.length) });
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
      if (tabId !== -1) TabManager.addVideoUrl(tabId, details.url, videoType, size);

      // Hosts that only serve their own site (Referer check): send the site's Referer from the player too
      const initOrigin = (details.initiator && details.initiator !== 'null') ? details.initiator : urlObj.origin;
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
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.action === 'openFromTab' && msg.tabId) {
    (async () => {
      const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
      if (!tab) return sendResponse({ error: 'Aktif sekme bulunamadı.' });
      const r = await findVideo(tab);
      if (r.error) return sendResponse({ error: r.error });
      await openPlayer(tab, r.url, r.type, r.sub);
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
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' || changeInfo.url) TabManager.clearTab(tabId);
});

