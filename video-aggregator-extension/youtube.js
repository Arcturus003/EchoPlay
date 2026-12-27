// GitHub edition only: pack-ext.js --store ships this file empty (the Chrome Web Store doesn't allow it).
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
