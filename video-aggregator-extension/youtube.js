// GitHub edition only: pack-ext.js --store ships this file empty (the Chrome Web Store doesn't allow it).
// YouTube streams can't be caught on the network (SABR) nor embedded in an extension page (error 153):
// the native helper (native-host/, yt-dlp) turns the page into an HLS stream, like a download manager does
// Its texts are here, not in _locales/: the store edition must not carry them. Keys: the helper's error codes (host.js)
const YT_ERRORS = {
  noAnswer: ['YouTube yardımcısı yanıt vermedi.', 'The YouTube helper did not answer.'],
  notInstalled: ['YouTube için yardımcı program kurulu değil: video-aggregator-extension/native-host/install.ps1', 'The YouTube helper is not installed: video-aggregator-extension/native-host/install.ps1'],
  failed: ['YouTube yardımcısı hatası', 'YouTube helper error'],
  noStream: ['Bu video için oynatılabilir akış bulunamadı.', 'No playable stream was found for this video.'],
  badUrl: ['Geçersiz adres.', 'Invalid address.'],
  onlyYouTube: ['Yalnızca YouTube adresleri desteklenir.', 'Only YouTube addresses are supported.'],
  noYtdlp: ['yt-dlp bulunamadı (PATH).', 'yt-dlp was not found (PATH).'],
  ytdlp: ['yt-dlp hatası', 'yt-dlp error'],
  badOutput: ['yt-dlp çıktısı okunamadı.', 'The output of yt-dlp could not be read.']
};
function ytError(code, detail) {
  const text = YT_ERRORS[code]?.[chrome.i18n.getUILanguage().startsWith('tr') ? 0 : 1] || code;
  return { error: text + (detail ? ` (${detail})` : '') };
}
async function youTubeStream(url) {
  try {
    const r = await chrome.runtime.sendNativeMessage('com.echoplay.youtube', { url });
    return r && r.url ? { url: r.url, type: r.type, sub: r.sub } : ytError((r && r.error) || 'noAnswer', r && r.detail);
  } catch (e) {
    return ytError(/not found/i.test(e.message) ? 'notInstalled' : 'failed', e.message);
  }
}
