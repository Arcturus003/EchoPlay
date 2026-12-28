// Pure helpers shared by background.js, the popup and the unit test.

// Text in the browser's language (_locales/). The unit tests have no chrome.i18n: there the key itself comes back.
const i18n = (key) => globalThis.chrome?.i18n?.getMessage(key) || key;

// Chooses which stream seen on a tab to open.
// list: [{ url, type: 'hls' | 'mp4', size }] in the order they were seen. Always the best quality on offer.
const pathParts = (url) => new URL(url).pathname.split('/');
// A master playlist lists every quality; a media playlist only one
const isMasterName = (url) => /master|playlist|index/i.test(pathParts(url).pop());
// The audio rendition of a master with separate audio (sublist_aud1.txt, audio_eng.m3u8, audio/index.m3u8): no picture
const isAudioOnly = (url) => {
  const [dir, name] = pathParts(url).slice(-2);
  return /(?:^|[^a-z])aud(?:io)?(?:[^a-z]|$)/i.test(name) || /^audio(?:[_-]?(?:\d+|[a-z]{2,3}))?$/i.test(dir);
};

function pickStream(list, preferMaster = true) {
  const newest = [...list].reverse();
  const all = newest.filter(i => i.type === 'hls');
  const videoHls = all.filter(i => !isAudioOnly(i.url));
  const mp4 = newest.filter(i => i.type === 'mp4');
  const hls = videoHls.length || mp4.length ? videoHls : all;
  const master = hls.find(i => /master/i.test(pathParts(i.url).pop()));
  if (preferMaster && master) return master;
  // Only media playlists: the tallest resolution named in the URL (1080p, 720.m3u8), else the newest
  const res = (i) => Math.max(0, ...(new URL(i.url).pathname.match(/(?<!\d)(2160|1440|1080|720|576|480|360|240)(?!\d)/g) || []).map(Number));
  // "index" and "playlist" name masters, but also each quality's own list (1080p/index.m3u8)
  const named = hls.filter(i => isMasterName(i.url));
  if (hls.length) {
    const rank = i => res(i) + (isMasterName(i.url) ? 1 : 0);
    const best = hls.reduce((b, i) => rank(i) > rank(b) ? i : b);
    if (!preferMaster) return best;
    // One in a folder above lists the qualities below it
    const dir = (i) => i.url.split('?')[0].replace(/[^/]+$/, '');
    return named.reduce((b, i) => dir(i).length < dir(b).length && dir(b).startsWith(dir(i)) ? i : b, best);
  }
  // Ads are short: the biggest file is the film
  return mp4.sort((a, b) => (b.size || 0) - (a.size || 0))[0] || null;
}

const originOf = (url) => (/^https?:/i.test(url || '') ? new URL(url).origin : '');

// Hosts that only serve their own site check the Referer, and a stream's segments often sit on another domain than
// its playlist: every request the extension makes from this tab (-1: the service worker) carries the site's Referer.
// Not the intro/outro lookups: those services have no business knowing the site.
function setReferer(tabId, referer) {
  const id = tabId + 10;   // rule 1 is the frame rule
  return chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: !referer ? [] : [{
      id,
      priority: 2,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'Referer', operation: 'set', value: referer + '/' },
          { header: 'Origin', operation: 'set', value: referer }
        ]
      },
      condition: { tabIds: [tabId], initiatorDomains: [chrome.runtime.id], excludedRequestDomains: ['anilist.co', 'aniskip.com'],
        resourceTypes: ['xmlhttprequest', 'media'] }
    }]
  });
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

// The service worker's own requests share one Referer rule: one site's at a time
let refererQueue = Promise.resolve();
function withReferer(referer, run) {
  const job = refererQueue.then(async () => {
    await setReferer(-1, referer);
    try { return await run(); } finally { await setReferer(-1, ''); }
  });
  refererQueue = job.catch(() => {});
  return job;
}

// What to open for a tab: a stream seen on the network, else a <video> or the main player iframe
// found by scanning every frame. Returns { url, type } or { error }.
async function findVideo(tab) {
  // youtube.js is empty in the Chrome Web Store edition
  if (isYouTubeVideo(tab.url || '')) return typeof youTubeStream === 'function' ? youTubeStream(tab.url) : { error: i18n('errYouTube') };
  const streams = await capturedStreams(tab.id);
  const best = pickStream(streams);
  if (best?.type === 'hls') {
    const highest = pickStream(streams, false);
    if (best === highest && isMasterName(best.url)) return best;
    return withReferer(best.referer || originOf(tab.url), async () => {
      // A parent named index.m3u8 can itself be a low-resolution rendition.
      if (best !== highest) return await isMasterPlaylist(best.url) ? best : highest;
      return (await siblingMaster(best)) || best;
    }).catch(() => highest);
  }
  if (best) return best;
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content.js'] });
    if (results.some(r => r.result && r.result.url === 'DRM')) return { error: i18n('errDrm') };
    const found = results.map(r => r.result).filter(r => r && r.type !== 'error');
    return found.find(r => r.type === 'video') || found.find(r => r.type === 'iframe')
      || { error: i18n('errNoVideo') };
  } catch (e) {
    return { error: i18n('errNoAccess') };
  }
}

async function isMasterPlaylist(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    const text = r.ok ? await r.text() : '';
    return text.startsWith('#EXTM3U') && text.includes('#EXT-X-STREAM-INF');
  } catch { return false; }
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
    if (await isMasterPlaylist(m.href)) return { ...media, url: m.href };
  }
  return null;
}

// referer: the origin that loaded the stream (often the site's embedded player, not the page itself)
async function openPlayer(tab, url, type, sub, referer) {
  // The player reads src, streamType (hls/mp4/video/iframe) and the page title for metadata;
  // sub: the video's own captions ({ url, label }, YouTube json3), used instead of a search by title
  const q = `src=${encodeURIComponent(url)}&streamType=${type}&tabTitle=${encodeURIComponent(tab.title || '')}`
    + (sub ? `&ytSub=${encodeURIComponent(sub.url)}&ytSubLabel=${encodeURIComponent(sub.label)}` : '');
  // The rule needs the tab's id and must be there before the player's first request: a blank tab first. It comes to
  // the front last, as that closes the popup, which may be running this
  const player = await chrome.tabs.create({ url: 'about:blank', index: tab.index + 1, active: false });
  await setReferer(player.id, referer || originOf(tab.url));
  return chrome.tabs.update(player.id, { url: chrome.runtime.getURL('player.html?' + q), active: true });
}

// echoplay://open?... for the desktop app; referer as for openPlayer
function buildDesktopUrl(tab, url, type, sub, referer) {
  referer = referer || originOf(tab && tab.url);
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
  if (r && r.error) return { error: i18n(r.error) + (r.detail ? ` (${r.detail})` : '') };
  await chrome.tabs.update(tab.id, { url: link });
  return {};
}

if (typeof module !== 'undefined') module.exports = { pickStream, isYouTubeVideo, findVideo, buildDesktopUrl, isAudioOnly };
