// Pure helpers shared by background.js, the popup and the unit test.

// Chooses which stream seen on a tab to open.
// list: [{ url, type: 'hls' | 'mp4', size }] in the order they were seen.
function pickStream(list) {
  const newest = [...list].reverse();
  const hls = newest.filter(i => i.type === 'hls');
  // A master playlist lists every quality; a media playlist only one
  const master = hls.find(i => /master|playlist|index/i.test(new URL(i.url).pathname));
  if (master || hls.length) return master || hls[0];
  // Ads are short: the biggest file is the film
  const mp4 = newest.filter(i => i.type === 'mp4').sort((a, b) => (b.size || 0) - (a.size || 0));
  return mp4[0] || null;
}

// Domain the Referer rule covers: the site's CDN hosts share it (cdn1.x.com, cdn2.x.com).
// Two-letter country TLDs often sit under a second level (x.co.uk, x.com.tr): keep three labels then.
function rootDomain(hostname) {
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.includes(':')) return hostname;
  const parts = hostname.split('.');
  const keep = parts.length > 2 && parts[parts.length - 1].length === 2 && parts[parts.length - 2].length <= 3 ? 3 : 2;
  return parts.slice(-keep).join('.');
}

async function capturedStreams(tabId) {
  const { tabVideoUrls = {} } = await chrome.storage.session.get('tabVideoUrls');
  return tabVideoUrls[tabId] || [];
}

// What to open for a tab: a stream seen on the network, else a <video> or the main player iframe
// found by scanning every frame. Returns { url, type } or { error }.
async function findVideo(tab) {
  const best = pickStream(await capturedStreams(tab.id));
  if (best) return best;
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content.js'] });
    const found = results.map(r => r.result).filter(r => r && r.type !== 'error');
    return found.find(r => r.type === 'video') || found.find(r => r.type === 'iframe')
      || { error: 'Sayfada video bulunamadı. Videoyu 1-2 saniye oynatıp tekrar deneyin.' };
  } catch (e) {
    return { error: 'Bu sayfaya erişilemiyor (tarayıcı sayfası veya kısıtlı site).' };
  }
}

function openPlayer(tab, url, type) {
  // The player reads src, streamType (hls/mp4/video/iframe) and the page title for metadata
  const q = `src=${encodeURIComponent(url)}&streamType=${type}&tabTitle=${encodeURIComponent(tab.title || '')}`;
  return chrome.tabs.create({ url: chrome.runtime.getURL('player.html?' + q), index: tab.index + 1 });
}

if (typeof module !== 'undefined') module.exports = { pickStream, rootDomain };
