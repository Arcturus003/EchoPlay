// Native messaging host: the extension sends a YouTube page URL, this answers with a stream the
// player can open. YouTube's own page only has SABR streams and the embed refuses extension pages
// (error 153), so like a download manager the work is done outside the browser, by yt-dlp.
const { execFile, spawn } = require('node:child_process');

const YTDLP = process.env.ECHOPLAY_YTDLP || 'yt-dlp';
const YOUTUBE = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)$/i;

// An HLS master playlist carries every quality plus the audio, and the player already plays HLS.
// Muxed files (video+audio in one URL) are the fallback; video-only DASH files would play silent.
function pick(info) {
  const formats = info.formats || [];
  const sub = pickSubtitle(info);
  const hls = formats.find(f => /m3u8/.test(f.protocol || '') && f.manifest_url);
  if (hls) return { url: hls.manifest_url, type: 'hls', title: info.title || '', sub };
  const muxed = formats.filter(f => f.url && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none' && /^https?$/.test(f.protocol || 'https'))
    .sort((a, b) => (b.height || 0) - (a.height || 0));
  if (muxed[0]) return { url: muxed[0].url, type: 'mp4', title: info.title || '', sub };
  return { error: 'Bu video için oynatılabilir akış bulunamadı.' };
}

// The video's own captions, Turkish first: written ones, then speech recognition in Turkish
// ("tr-orig" on a Turkish video), then YouTube's translation into Turkish, then written ones in any language.
// json3, not VTT: auto-caption VTT repeats every line word by word (SubtitleEngine.youtubeJson3ToVtt).
function pickSubtitle(info) {
  const manual = info.subtitles || {}, auto = info.automatic_captions || {};
  const other = Object.keys(manual).find(l => l !== 'live_chat');
  const choice = [[manual.tr, 'Türkçe'], [auto['tr-orig'], 'Türkçe (otomatik)'], [auto.tr, 'Türkçe (otomatik çeviri)'], [other && manual[other], other]]
    .find(([list]) => list && list.some(f => f.ext === 'json3'));
  if (!choice) return null;
  return { url: choice[0].find(f => f.ext === 'json3').url, label: choice[1] };
}

function resolve(pageUrl) {
  return new Promise((done) => {
    let u;
    try { u = new URL(pageUrl); } catch (e) { return done({ error: 'Geçersiz adres.' }); }
    // Only YouTube pages: this runs a program on the user's machine with the URL as its argument
    if (!/^https?:$/.test(u.protocol) || !YOUTUBE.test(u.hostname)) return done({ error: 'Yalnızca YouTube adresleri desteklenir.' });
    execFile(YTDLP, ['-J', '--no-warnings', '--no-playlist', '--', u.href], { maxBuffer: 64 * 1024 * 1024, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return done({ error: err.code === 'ENOENT' ? 'yt-dlp bulunamadı (PATH).' : 'yt-dlp: ' + String(stderr || err.message).trim().split('\n').pop() });
      try { done(pick(JSON.parse(stdout))); } catch (e) { done({ error: 'yt-dlp çıktısı okunamadı.' }); }
    });
  });
}

// "Masaüstünde aç": start EchoPlay with the echoplay:// link, or pass it to the open one (single instance).
// Chrome blocks an external protocol that an extension sets on a tab without a click in that tab, and the Windows
// shell, asked from Chrome's helper process, answered "no app for echoplay": so run the registered command itself.
// No shell: the link carries & characters; no commas either (explorer.exe, the Store fallback, splits on them). Only echoplay://open links, so a page can't make this run anything else.
// The Store edition has no such key (its package registers echoplay://): then the link goes to Windows protocol activation.
const PROTOCOL_KEY = 'HKCU\\Software\\Classes\\echoplay\\shell\\open\\command';

// `"C:\...\electron.exe" "C:\...\akilli-oynatici" "%1"` (run from the project) or `"C:\...\EchoPlay.exe" "%1"` (installed)
function protocolCommand(regOutput, link) {
  const line = String(regOutput).split(/\r?\n/).find(l => /REG_(EXPAND_)?SZ/.test(l));
  if (!line) return null;
  const parts = [...line.replace(/^.*?REG_(?:EXPAND_)?SZ\s+/, '').matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]);
  if (!parts.length) return null;
  return { exe: parts[0], args: parts.slice(1).map(a => a === '%1' ? link : a) };
}

// Registry command first (GitHub edition wins when both are installed), else explorer.exe hands the link to Windows
function launchCommand(regOutput, link) {
  return protocolCommand(regOutput, link) || { exe: 'explorer.exe', args: [link] };
}

function openDesktop(link) {
  return new Promise((done) => {
    if (typeof link !== 'string' || !/^echoplay:\/\/open\?/i.test(link) || /[",\s]/.test(link)) return done({ error: 'Geçersiz EchoPlay bağlantısı.' });
    execFile('reg', ['query', PROTOCOL_KEY, '/ve'], { windowsHide: true }, (err, stdout) => {
      const cmd = launchCommand(err ? '' : stdout, link);
      try {
        const p = spawn(cmd.exe, cmd.args, { detached: true, stdio: 'ignore' });
        p.on('error', e => done({ error: 'EchoPlay açılamadı: ' + e.message }));
        p.on('spawn', () => { p.unref(); done({ ok: true }); });
      } catch (e) { done({ error: 'EchoPlay açılamadı: ' + e.message }); }
    });
  });
}

// Chrome's framing: 4-byte little-endian length, then UTF-8 JSON, on stdin and stdout
function send(obj, done) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = Buffer.alloc(4); head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]), done);
}

if (require.main === module) {
  let buf = Buffer.alloc(0);
  process.stdin.on('data', async (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (buf.length < 4) return;
    const len = buf.readUInt32LE(0);
    if (buf.length < 4 + len) return;
    let msg = {};
    try { msg = JSON.parse(buf.subarray(4, 4 + len).toString('utf8')); } catch (e) {}
    buf = buf.subarray(4 + len);
    const answer = msg.action === 'openDesktop' ? await openDesktop(msg.link) : await resolve(msg.url);
    send(answer, () => process.exit(0));   // one request per connection (sendNativeMessage)
  });
}

module.exports = { pick, resolve, openDesktop, protocolCommand, launchCommand };
