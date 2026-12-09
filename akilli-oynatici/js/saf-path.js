// Android picker document ids -> file paths. ffmpeg and the Node side need a real path; the picker
// (Storage Access Framework) only gives "volume:relative/path" ids. Ids that are not paths
// (media store "video:42", downloads "msf:123") give null: the app then opens the file the web way.
(function (root) {
    function safToPath(docId) {
        if (typeof docId !== 'string') return null;
        const i = docId.indexOf(':');
        if (i < 1) return null;
        const volume = docId.slice(0, i), rest = docId.slice(i + 1);
        let base;
        if (volume === 'raw') return rest.startsWith('/') && !rest.split('/').includes('..') ? rest : null;
        if (volume === 'primary') base = '/storage/emulated/0';
        else if (volume === 'home') base = '/storage/emulated/0/Documents';   // the "Documents" root
        else if (/^[0-9A-F]{4}-[0-9A-F]{4}$/i.test(volume)) base = '/storage/' + volume;   // SD card / USB drive
        else return null;
        const parts = rest.split('/').filter(Boolean);
        if (parts.includes('..')) return null;
        return parts.length ? base + '/' + parts.join('/') : base;
    }
    if (typeof module === 'object' && module.exports) module.exports = { safToPath };
    else root.safToPath = safToPath;
})(this);
