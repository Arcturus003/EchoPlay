// Pure helpers shared by background.js, the popup and the unit test.

// Chooses which stream seen on a tab to open.
// list: [{ url, type: 'hls' | 'mp4', size }] in the order they were seen. Always the best quality on offer.
// A master playlist lists every quality; a media playlist only one
const isMasterName = (url) => /master|playlist|index/i.test(new URL(url).pathname);
// The audio rendition of a master with separate audio (sublist_aud1.txt, audio_eng.m3u8): no picture
const isAudioOnly = (url) => /(?:^|[^a-z])aud(?:io)?(?:[^a-z]|$)/i.test(new URL(url).pathname.split('/').pop());

function pickStream(list) {
  const newest = [...list].reverse();
  const all = newest.filter(i => i.type === 'hls');
  const master = all.find(i => isMasterName(i.url));
  if (master) return master;
  const hls = all.some(i => !isAudioOnly(i.url)) ? all.filter(i => !isAudioOnly(i.url)) : all;
  // Only media playlists: the tallest resolution named in the URL (1080p, 720.m3u8), else the newest
  const res = (i) => Math.max(0, ...(new URL(i.url).pathname.match(/(?<!d)(2160|1440|1080|720|576|480|360|240)(?!d)/g) || []).map(Number));
  if (hls.length) return hls.reduce((b, i) => res(i) > res(b) ? i : b);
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
  if (best && best.type === 'hls' && !isMasterName(best.url)) return (await siblingMaster(best)) || best;
  if (best) return best;
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content.js'] });
    if (results.some(r => r.result && r.result.url === 'DRM')) return { error: 'DRM korumalı video: EchoPlay oynatamaz.' };
    const found = results.map(r => r.result).filter(r => r && r.type !== 'error');
    return found.find(r => r.type === 'video') || found.find(r => r.type === 'iframe')
      || { error: 'Sayfada video bulunamadı. Videoyu 1-2 saniye oynatıp tekrar deneyin.' };
  } catch (e) {
    return { error: 'Bu sayfaya erişilemiyor (tarayıcı sayfası veya kısıtlı site).' };
  }
}

// Only media playlists were seen (the master came from the browser cache, which webRequest doesn't report).
// A media playlist plays one quality, and with separate audio no sound or no picture: try the master that
// usually sits next to it under a common name, same extension and query (the CDN token).
async function siblingMaster(media) {
  const u = new URL(media.url);
  const ext = (u.pathname.match(/\.[a-z0-9]+$/i) || [''])[0];
  for (const name of ['master', 'playlist', 'index']) {
    const m = new URL(u);
    m.pathname = u.pathname.replace(/[^/]+$/, name + ext);
    try {
      const r = await fetch(m.href, { signal: AbortSignal.timeout(4000) });
      const text = r.ok ? await r.text() : '';
      if (text.startsWith('#EXTM3U') && text.includes('#EXT-X-STREAM-INF')) return { ...media, url: m.href };
    } catch (e) {}
  }
  return null;
}

function openPlayer(tab, url, type, sub) {
  // The player reads src, streamType (hls/mp4/video/iframe) and the page title for metadata;
  // sub: the video's own captions ({ url, label }, YouTube json3), used instead of a search by title
  const q = `src=${encodeURIComponent(url)}&streamType=${type}&tabTitle=${encodeURIComponent(tab.title || '')}`
    + (sub ? `&ytSub=${encodeURIComponent(sub.url)}&ytSubLabel=${encodeURIComponent(sub.label)}` : '');
  return chrome.tabs.create({ url: chrome.runtime.getURL('player.html?' + q), index: tab.index + 1 });
}

// echoplay://open?... for the desktop app. referer: the origin that loaded the stream (often the site's
// embedded player, not the page itself): the host checks it, as the browser player's Referer rule does.
function buildDesktopUrl(tab, url, type, sub, referer) {
  if (!referer) {
    try { if (tab && tab.url && /^https?:/i.test(tab.url)) referer = new URL(tab.url).origin; } catch {}
  }
  const params = new URLSearchParams({ url, type: type || 'video', title: (tab && tab.title) || '' });
  if (referer) params.set('referer', referer);
  if (sub && sub.url) {
    params.set('ytSub', sub.url);
    params.set('ytSubLabel', sub.label || 'Türkçe');
  }
  return 'echoplay://open?' + params.toString();
}

// The native helper starts EchoPlay with the link: Chrome blocks an external protocol set on a tab by an extension
// unless the user clicked in that tab, and then nothing happens at all. Only without the helper, try the tab:
// the page stays and Chrome may ask "EchoPlay açılsın mı?" over it. Returns { error } when the helper refused.
async function openInDesktop(tab, url, type, sub, referer) {
  const link = buildDesktopUrl(tab, url, type, sub, referer);
  let r;
  try { r = await chrome.runtime.sendNativeMessage('com.echoplay.youtube', { action: 'openDesktop', link }); } catch (e) {}
  if (r && r.ok) return {};
  if (r && r.error) return { error: r.error };
  await chrome.tabs.update(tab.id, { url: link });
  return {};
}

if (typeof module !== 'undefined') module.exports = { pickStream, rootDomain, isYouTubeVideo, buildDesktopUrl, isAudioOnly };
