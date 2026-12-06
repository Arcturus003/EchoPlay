// Bu fonksiyon sayfa bağlamında çalışır ve sonucu popup'a döner.
(function() {
  // 1. YouTube'da mıyız? Doğrudan YouTube sayfasındaysak embed linkine çevir.
  const host = window.location.hostname;
  if ((host === 'youtube.com' || host.endsWith('.youtube.com')) && window.location.pathname === '/watch') {
    const urlParams = new URLSearchParams(window.location.search);
    const videoId = urlParams.get('v');
    if (videoId && /^[\w-]{11}$/.test(videoId)) {
      return { type: 'iframe', url: 'https://www.youtube.com/embed/' + videoId };
    }
  }

  // 2. <video> etiketleri: reklam/önizleme değil, ekrandaki en büyüğü (eşitse oynayanı) al
  const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
  const videos = [...document.querySelectorAll('video')]
    .map(v => ({ v, src: v.currentSrc || v.src || (v.querySelector('source[src]') || {}).src || '' }))
    .filter(x => x.src && area(x.v) >= 200 * 100)
    .sort((a, b) => area(b.v) - area(a.v) || a.v.paused - b.v.paused);
  if (videos.length) {
    // DRM (Prime Video, Netflix...): neither the player nor the page in an iframe can show it
    if (videos[0].v.mediaKeys) return { type: 'error', url: 'DRM' };
    const src = videos[0].src;
    // A blob: stream (MSE) can't be opened elsewhere: show the page's own player instead
    // referer: this frame's origin, which the video host may check (an embedded player, not the page)
    return src.startsWith('blob:') ? { type: 'iframe', url: window.location.href } : { type: 'video', url: src, referer: window.location.origin };
  }

  // 3. İframeleri tara: Genellikle anime sitelerinde video oynatıcı en büyük iframe'dir.
  const iframes = Array.from(document.querySelectorAll('iframe'));
  let bestIframe = null;
  let maxArea = 0;

  for (let i = 0; i < iframes.length; i++) {
    const iframe = iframes[i];
    const src = iframe.src;
    
    // Geçersiz veya reklam/login iframelerini atla
    if (!src || !/^https?:\/\//i.test(src) || src.includes('accounts.youtube.com') || src.includes('doubleclick.net')) {
      continue;
    }

    // İframe alanını (genişlik * yükseklik) hesapla
    const rect = iframe.getBoundingClientRect();
    const area = rect.width * rect.height;

    // Eğer iframe makul bir boyuttaysa (en az 300x200) ve şu ana kadarki en büyükse kaydet
    if (rect.width >= 300 && rect.height >= 200 && area > maxArea) {
      maxArea = area;
      bestIframe = src;
    }
  }

  if (bestIframe) {
    return { type: 'iframe', url: bestIframe };
  }

  // 4. Hiçbir şey bulunamadı
  return { type: 'error', url: 'NOT_FOUND' };
})();
