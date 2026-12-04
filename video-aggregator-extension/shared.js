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

// YouTube video pages: watch, shorts, youtu.be
function isYouTubeVideo(url) {
  try {
    const u = new URL(url);
    return /(^|\.)youtube\.com$/.test(u.hostname) ? (u.pathname === '/watch' && u.searchParams.has('v')) || u.pathname.startsWith('/shorts/')
      : u.hostname === 'youtu.be' && u.pathname.length > 1;
  } catch (e) { return false; }
}

// YouTube streams can't be caught on the network (SABR) nor embedded in an extension page (error 153):
// the native helper (native-host/, yt-dlp) turns the page into an HLS stream, like a download manager does
async function youTubeStream(url) {
  try {
    const r = await chrome.runtime.sendNativeMessage('com.echoplay.youtube', { url });
    return r && r.url ? { url: r.url, type: r.type, sub: r.sub } : { error: (r && r.error) || 'YouTube yardımcısı yanıt vermedi.' };
  } catch (e) {
    return { error: (/not found/i.test(e.message) ? 'YouTube için yardımcı program kurulu değil: video-aggregator-extension/native-host/install.ps1'
      : 'YouTube yardımcısı hatası') + ' (' + e.message + ')' };
  }
}

// What to open for a tab: a stream seen on the network, else a <video> or the main player iframe
// found by scanning every frame. Returns { url, type } or { error }.
async function findVideo(tab) {
  if (isYouTubeVideo(tab.url || '')) return youTubeStream(tab.url);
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

function openPlayer(tab, url, type, sub) {
  // The player reads src, streamType (hls/mp4/video/iframe) and the page title for metadata;
  // sub: the video's own captions ({ url, label }, YouTube json3), used instead of a search by title
  const q = `src=${encodeURIComponent(url)}&streamType=${type}&tabTitle=${encodeURIComponent(tab.title || '')}`
    + (sub ? `&ytSub=${encodeURIComponent(sub.url)}&ytSubLabel=${encodeURIComponent(sub.label)}` : '');
  return chrome.tabs.create({ url: chrome.runtime.getURL('player.html?' + q), index: tab.index + 1 });
}

function buildDesktopUrl(tab, url, type, sub) {
  let referer = '';
  try {
    if (tab && tab.url && /^https?:/i.test(tab.url)) referer = new URL(tab.url).origin;
  } catch {}
  const params = new URLSearchParams({ url, type: type || 'video', title: (tab && tab.title) || '' });
  if (referer) params.set('referer', referer);
  if (sub && sub.url) {
    params.set('ytSub', sub.url);
    params.set('ytSubLabel', sub.label || 'Türkçe');
  }
  return 'echoplay://open?' + params.toString();
}

async function openInDesktop(tab, url, type, sub) {
  const protoUrl = buildDesktopUrl(tab, url, type, sub);
  const created = await chrome.tabs.create({ url: protoUrl, active: true, index: (tab && typeof tab.index === 'number') ? tab.index + 1 : undefined });
  // Close the temporary protocol-launcher tab once Windows hands off to EchoPlay
  if (created && created.id) {
    setTimeout(() => {
      chrome.tabs.get(created.id).then(t => {
        if (t && (!t.url || t.url === 'about:blank' || t.url.startsWith('echoplay://'))) {
          chrome.tabs.remove(created.id).catch(() => {});
        }
      }).catch(() => {});
    }, 3000);
  }
  return created;
}

if (typeof module !== 'undefined') module.exports = { pickStream, rootDomain, isYouTubeVideo, buildDesktopUrl };
