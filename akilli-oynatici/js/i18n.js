// Interface language. The page is written in Turkish; this swaps every text node and title / aria-label /
// placeholder for the chosen language as it reaches the page, so the rest of the code keeps its Turkish strings.
// A row: [Turkish, English, Português (Brasil), Deutsch, Français, Nederlands, Bahasa Indonesia].
// {} is any text kept as is (a title), {*} a known phrase that gets translated too (a language name), {#} a number.
// A translation fills them in order; {l} lowercases the translated phrase.
// A row starting with ~ is a fragment, replaced inside longer messages ("(12 diyalog)").
(function (root) {
    const LANGS = [['tr', 'Türkçe'], ['en', 'English'], ['pb', 'Português (Brasil)'], ['de', 'Deutsch'],
        ['fr', 'Français'], ['nl', 'Nederlands'], ['id', 'Bahasa Indonesia']];
    const ROWS = [
        // Start screen and top bar
        ['Bir video ya da klasör bırak, başlayalım', 'Drop a video or folder to get started', 'Solte um vídeo ou uma pasta para começar', 'Zieh ein Video oder einen Ordner hierher, um loszulegen', 'Déposez une vidéo ou un dossier pour commencer', 'Sleep een video of map hierheen om te beginnen', 'Tarik video atau folder ke sini untuk mulai'],
        ['Bir video ya da klasör seç, başlayalım', 'Pick a video or folder to get started', 'Escolha um vídeo ou uma pasta para começar', 'Wähle ein Video oder einen Ordner, um loszulegen', 'Choisissez une vidéo ou un dossier pour commencer', 'Kies een video of map om te beginnen', 'Pilih video atau folder untuk mulai'],
        ['Video, klasör ya da altyazı (.srt, .vtt) dosyasını bu pencereye sürükleyip bırakabilirsin', 'You can drag a video, folder or subtitle file (.srt, .vtt) into this window', 'Você pode arrastar um vídeo, uma pasta ou uma legenda (.srt, .vtt) para esta janela', 'Du kannst ein Video, einen Ordner oder eine Untertiteldatei (.srt, .vtt) in dieses Fenster ziehen', 'Vous pouvez glisser une vidéo, un dossier ou un fichier de sous-titres (.srt, .vtt) dans cette fenêtre', 'Je kunt een video, map of ondertitelbestand (.srt, .vtt) naar dit venster slepen', 'Kamu bisa menyeret video, folder, atau file subtitle (.srt, .vtt) ke jendela ini'],
        ['Dosya seç', 'Choose file', 'Escolher arquivo', 'Datei wählen', 'Choisir un fichier', 'Bestand kiezen', 'Pilih file'],
        ['Klasör seç', 'Choose folder', 'Escolher pasta', 'Ordner wählen', 'Choisir un dossier', 'Map kiezen', 'Pilih folder'],
        ['Videoları açabilmek için dosya erişimine izin ver', 'Allow file access to open videos', 'Permita o acesso aos arquivos para abrir vídeos', 'Erlaube den Dateizugriff, um Videos zu öffnen', 'Autorisez l’accès aux fichiers pour ouvrir des vidéos', 'Geef toegang tot bestanden om video’s te openen', 'Izinkan akses file untuk membuka video'],
        ['Arayüz dili', 'Language', 'Idioma', 'Sprache', 'Langue', 'Taal', 'Bahasa'],
        ['Video yükleniyor...', 'Loading video…', 'Carregando vídeo…', 'Video wird geladen …', 'Chargement de la vidéo…', 'Video laden…', 'Memuat video…'],
        ['Video Bekleniyor...', 'Waiting for a video…', 'Aguardando um vídeo…', 'Warte auf ein Video …', 'En attente d’une vidéo…', 'Wachten op een video…', 'Menunggu video…'],
        ['Video aç', 'Open video', 'Abrir vídeo', 'Video öffnen', 'Ouvrir une vidéo', 'Video openen', 'Buka video'],
        ['Klasörü sırayla oynat', 'Play a folder in order', 'Reproduzir uma pasta em sequência', 'Ordner der Reihe nach abspielen', 'Lire un dossier dans l’ordre', 'Map op volgorde afspelen', 'Putar folder berurutan'],
        ['Oynatma listesi', 'Playlist', 'Playlist', 'Wiedergabeliste', 'Playlist', 'Afspeellijst', 'Daftar putar'],
        ['Videoyu indir', 'Download video', 'Baixar vídeo', 'Video herunterladen', 'Télécharger la vidéo', 'Video downloaden', 'Unduh video'],
        ['Altyazıyı sese eşitle', 'Sync subtitles to audio', 'Sincronizar legenda com o áudio', 'Untertitel an den Ton anpassen', 'Synchroniser les sous-titres sur le son', 'Ondertiteling synchroniseren met audio', 'Sinkronkan subtitle dengan audio'],
        ['Altyazıyı sese eşitle: sesi dinler, altyazıyı ilk konuşmaya oturtur (G / H ile elle kaydır)', 'Sync subtitles to audio: finds the first line of dialogue and lines the subtitles up with it (G / H to shift by hand)', 'Sincronizar legenda com o áudio: encontra a primeira fala e alinha a legenda a ela (G / H para ajustar manualmente)', 'Untertitel an den Ton anpassen: erkennt den ersten Dialog und richtet die Untertitel daran aus (G / H zum Verschieben von Hand)', 'Synchroniser les sous-titres sur le son : repère la première réplique et cale les sous-titres dessus (G / H pour décaler à la main)', 'Ondertiteling synchroniseren met audio: zoekt de eerste dialoog en lijnt de ondertiteling daarop uit (G / H om handmatig te verschuiven)', 'Sinkronkan subtitle dengan audio: mencari dialog pertama lalu menyelaraskan subtitle (G / H untuk geser manual)'],

        // Player controls
        ['Oynat', 'Play', 'Reproduzir', 'Abspielen', 'Lecture', 'Afspelen', 'Putar'],
        ['Oynat / duraklat', 'Play / pause', 'Reproduzir / pausar', 'Wiedergabe / Pause', 'Lecture / pause', 'Afspelen / pauzeren', 'Putar / jeda'],
        ['Boşluk', 'Space', 'Espaço', 'Leertaste', 'Espace', 'Spatie', 'Spasi'],
        ['10 saniye geri', 'Back 10 seconds', 'Voltar 10 segundos', '10 Sekunden zurück', 'Reculer de 10 secondes', '10 seconden terug', 'Mundur 10 detik'],
        ['10 saniye ileri', 'Forward 10 seconds', 'Avançar 10 segundos', '10 Sekunden vor', 'Avancer de 10 secondes', '10 seconden vooruit', 'Maju 10 detik'],
        ['{#} Saniye Geri', 'Back {} seconds', 'Voltar {} segundos', '{} Sekunden zurück', 'Reculer de {} secondes', '{} seconden terug', 'Mundur {} detik'],
        ['{#} Saniye İleri', 'Forward {} seconds', 'Avançar {} segundos', '{} Sekunden vor', 'Avancer de {} secondes', '{} seconden vooruit', 'Maju {} detik'],
        ['Sonraki bölüm', 'Next episode', 'Próximo episódio', 'Nächste Folge', 'Épisode suivant', 'Volgende aflevering', 'Episode berikutnya'],
        ['Ses ve altyazı', 'Audio and subtitles', 'Áudio e legendas', 'Audio und Untertitel', 'Audio et sous-titres', 'Audio en ondertiteling', 'Audio dan subtitle'],
        ['Ses ve Altyazı', 'Audio and subtitles', 'Áudio e legendas', 'Audio und Untertitel', 'Audio et sous-titres', 'Audio en ondertiteling', 'Audio dan subtitle'],
        ['Varsayılan', 'Default', 'Padrão', 'Standard', 'Par défaut', 'Standaard', 'Default'],
        ['Ses Dili', 'Audio language', 'Idioma do áudio', 'Audiosprache', 'Langue audio', 'Audiotaal', 'Bahasa audio'],
        ['Altyazı', 'Subtitles', 'Legendas', 'Untertitel', 'Sous-titres', 'Ondertiteling', 'Subtitle'],
        ['Altyazıyı ekranda gizle', 'Hide subtitles on screen', 'Ocultar legendas na tela', 'Untertitel ausblenden', 'Masquer les sous-titres', 'Ondertiteling verbergen', 'Sembunyikan subtitle'],
        ['Ekranda görünür', 'Shown on screen', 'Visíveis na tela', 'Eingeblendet', 'Affichés', 'Zichtbaar', 'Ditampilkan'],
        ['Ekranda gizli', 'Hidden on screen', 'Ocultas na tela', 'Ausgeblendet', 'Masqués', 'Verborgen', 'Disembunyikan'],
        ['Kapalı', 'Off', 'Desligado', 'Aus', 'Désactivé', 'Uit', 'Mati'],
        ['Açık', 'On', 'Ligado', 'An', 'Activé', 'Aan', 'Nyala'],
        ['Kapat', 'Turn off', 'Desligar', 'Ausschalten', 'Désactiver', 'Uitzetten', 'Matikan'],
        ['Gizle', 'Hide', 'Ocultar', 'Ausblenden', 'Masquer', 'Verbergen', 'Sembunyikan'],
        ['Altyazıyı bu sese göre eşitle', 'Sync subtitles to this audio track', 'Sincronizar legenda com esta faixa de áudio', 'Untertitel an diese Tonspur anpassen', 'Synchroniser les sous-titres sur cette piste audio', 'Ondertiteling synchroniseren met dit audiospoor', 'Sinkronkan subtitle dengan trek audio ini'],
        ['Otomatik ara', 'Search automatically', 'Buscar automaticamente', 'Automatisch suchen', 'Rechercher automatiquement', 'Automatisch zoeken', 'Cari otomatis'],
        ['Anime/Dizi adı...', 'Anime or series title…', 'Nome do anime ou da série…', 'Anime- oder Serientitel …', 'Titre de l’anime ou de la série…', 'Titel van anime of serie…', 'Judul anime atau serial…'],
        ['Altyazı ara', 'Search subtitles', 'Buscar legendas', 'Untertitel suchen', 'Rechercher des sous-titres', 'Ondertiteling zoeken', 'Cari subtitle'],
        ['Altyazı dosyası yükle', 'Load a subtitle file', 'Carregar arquivo de legenda', 'Untertiteldatei laden', 'Charger un fichier de sous-titres', 'Ondertitelbestand laden', 'Muat file subtitle'],
        ['Yükle', 'Load', 'Carregar', 'Laden', 'Charger', 'Laden', 'Muat'],
        ['Yüklenen altyazıyı kaldır', 'Remove the loaded subtitles', 'Remover a legenda carregada', 'Geladene Untertitel entfernen', 'Retirer les sous-titres chargés', 'Geladen ondertiteling verwijderen', 'Hapus subtitle yang dimuat'],
        ['Kaldır', 'Remove', 'Remover', 'Entfernen', 'Retirer', 'Verwijderen', 'Hapus'],
        ['Sesi kapat / aç', 'Mute / unmute', 'Silenciar / ativar som', 'Stumm / Ton an', 'Couper / rétablir le son', 'Dempen / dempen opheffen', 'Bisukan / bunyikan'],
        ['Sesi kapat / aç (↑ ↓ ile ses düzeyi)', 'Mute / unmute (↑ ↓ for volume)', 'Silenciar / ativar som (↑ ↓ para o volume)', 'Stumm / Ton an (↑ ↓ für die Lautstärke)', 'Couper / rétablir le son (↑ ↓ pour le volume)', 'Dempen / dempen opheffen (↑ ↓ voor het volume)', 'Bisukan / bunyikan (↑ ↓ untuk volume)'],
        ['Konuşmasız yerleri atla', 'Skip parts without dialogue', 'Pular trechos sem diálogo', 'Stellen ohne Dialog überspringen', 'Passer les passages sans dialogue', 'Stukken zonder dialoog overslaan', 'Lewati bagian tanpa dialog'],
        ['Konuşmasız yerleri atla (kapalı)', 'Skip parts without dialogue (off)', 'Pular trechos sem diálogo (desligado)', 'Stellen ohne Dialog überspringen (aus)', 'Passer les passages sans dialogue (désactivé)', 'Stukken zonder dialoog overslaan (uit)', 'Lewati bagian tanpa dialog (mati)'],
        ['Konuşmasız yerleri atla (açık)', 'Skip parts without dialogue (on)', 'Pular trechos sem diálogo (ligado)', 'Stellen ohne Dialog überspringen (an)', 'Passer les passages sans dialogue (activé)', 'Stukken zonder dialoog overslaan (aan)', 'Lewati bagian tanpa dialog (nyala)'],
        ['Küçük pencere', 'Mini player', 'Miniplayer', 'Miniplayer', 'Mini-lecteur', 'Miniplayer', 'Pemutar mini'],
        ['Normal boyuta dön', 'Back to normal size', 'Voltar ao tamanho normal', 'Zurück zur normalen Größe', 'Revenir à la taille normale', 'Terug naar normaal formaat', 'Kembali ke ukuran normal'],
        ['Ayarlar', 'Settings', 'Configurações', 'Einstellungen', 'Paramètres', 'Instellingen', 'Pengaturan'],
        ['Tam ekran', 'Full screen', 'Tela cheia', 'Vollbild', 'Plein écran', 'Volledig scherm', 'Layar penuh'],
        ['Hız', 'Speed', 'Velocidade', 'Tempo', 'Vitesse', 'Snelheid', 'Kecepatan'],
        ['Kalite', 'Quality', 'Qualidade', 'Qualität', 'Qualité', 'Kwaliteit', 'Kualitas'],
        ['1x (Normal)', '1x (Normal)', '1x (Normal)', '1x (Normal)', '1x (Normale)', '1x (Normaal)', '1x (Normal)'],
        ['Otomatik', 'Auto', 'Automático', 'Automatisch', 'Auto', 'Automatisch', 'Otomatis'],
        ['Otomatik · {}', 'Auto · {}', 'Automático · {}', 'Automatisch · {}', 'Auto · {}', 'Automatisch · {}', 'Otomatis · {}'],
        ['Araçlar', 'Tools', 'Ferramentas', 'Werkzeuge', 'Outils', 'Extra', 'Alat'],
        ['Görüntü & Ses', 'Picture & sound', 'Imagem e som', 'Bild & Ton', 'Image et son', 'Beeld en geluid', 'Gambar & suara'],

        // Tools tab
        ['Ekran görüntüsü', 'Screenshot', 'Captura de tela', 'Bildschirmfoto', 'Capture d’écran', 'Schermafbeelding', 'Tangkapan layar'],
        ['Görüntü iyileştirme', 'Picture enhancement', 'Melhoria de imagem', 'Bildverbesserung', 'Amélioration de l’image', 'Beeldverbetering', 'Peningkatan gambar'],
        ['Görüntü iyileştirme: {*}', 'Picture enhancement: {}', 'Melhoria de imagem: {}', 'Bildverbesserung: {}', 'Amélioration de l’image : {}', 'Beeldverbetering: {}', 'Peningkatan gambar: {}'],
        ['Görüntü', 'Picture', 'Imagem', 'Bild', 'Image', 'Beeld', 'Gambar'],
        ['Görüntü ve ses', 'Picture and sound', 'Imagem e som', 'Bild und Ton', 'Image et son', 'Beeld en geluid', 'Gambar dan suara'],
        ['Oynatma', 'Playback', 'Reprodução', 'Wiedergabe', 'Lecture', 'Afspelen', 'Pemutaran'],
        ['Görüntü: {*}', 'Picture: {}', 'Imagem: {}', 'Bild: {}', 'Image : {}', 'Beeld: {}', 'Gambar: {}'],
        ['Gece modu (ses dengeleme)', 'Night mode (evens out the volume)', 'Modo noturno (equilibra o volume)', 'Nachtmodus (gleicht die Lautstärke aus)', 'Mode nuit (égalise le volume)', 'Nachtmodus (vlakt het volume af)', 'Mode malam (meratakan volume)'],
        ['Gece modu açık', 'Night mode on', 'Modo noturno ligado', 'Nachtmodus an', 'Mode nuit activé', 'Nachtmodus aan', 'Mode malam nyala'],
        ['Gece modu kapalı', 'Night mode off', 'Modo noturno desligado', 'Nachtmodus aus', 'Mode nuit désactivé', 'Nachtmodus uit', 'Mode malam mati'],
        ['Otomatik sonraki video', 'Autoplay next video', 'Reproduzir o próximo vídeo automaticamente', 'Nächstes Video automatisch abspielen', 'Lecture automatique de la vidéo suivante', 'Volgende video automatisch afspelen', 'Putar video berikutnya otomatis'],
        ['Açılışta altyazı ara', 'Find subtitles when a video opens', 'Buscar legendas ao abrir um vídeo', 'Untertitel beim Öffnen suchen', 'Chercher des sous-titres à l’ouverture', 'Ondertiteling zoeken bij het openen', 'Cari subtitle saat video dibuka'],
        ['Opening/ending otomatik atla', 'Skip openings and endings automatically', 'Pular aberturas e encerramentos automaticamente', 'Openings und Endings automatisch überspringen', 'Passer les génériques automatiquement', 'Openings en endings automatisch overslaan', 'Lewati opening dan ending otomatis'],
        ['Ses gecikmesi ({}): {}', 'Audio delay ({}): {}', 'Atraso do áudio ({}): {}', 'Audioverzögerung ({}): {}', 'Décalage audio ({}) : {}', 'Audiovertraging ({}): {}', 'Jeda audio ({}): {}'],
        ['Ses gecikmesi: {}', 'Audio delay: {}', 'Atraso do áudio: {}', 'Audioverzögerung: {}', 'Décalage audio : {}', 'Audiovertraging: {}', 'Jeda audio: {}'],
        ['Ses gecikmesi yalnızca yerel dosyalarda', 'Audio delay only works with local files', 'O atraso do áudio só funciona com arquivos locais', 'Audioverzögerung geht nur bei lokalen Dateien', 'Le décalage audio ne fonctionne qu’avec les fichiers locaux', 'Audiovertraging werkt alleen bij lokale bestanden', 'Jeda audio hanya untuk file lokal'],
        ['Bölüm', 'Chapter', 'Capítulo', 'Kapitel', 'Chapitre', 'Hoofdstuk', 'Bab'],
        ['Bölüm {#}', 'Chapter {}', 'Capítulo {}', 'Kapitel {}', 'Chapitre {}', 'Hoofdstuk {}', 'Bab {}'],
        ['Son bölümdesin', 'This is the last chapter', 'Este é o último capítulo', 'Das ist das letzte Kapitel', 'C’est le dernier chapitre', 'Dit is het laatste hoofdstuk', 'Ini bab terakhir'],
        ['A-B döngü', 'A-B repeat', 'Repetição A-B', 'A-B-Wiederholung', 'Boucle A-B', 'A-B-herhaling', 'Ulang A-B'],
        ['A koy', 'Set A', 'Marcar A', 'A setzen', 'Placer A', 'A instellen', 'Tandai A'],
        ['B koy', 'Set B', 'Marcar B', 'B setzen', 'Placer B', 'B instellen', 'Tandai B'],
        ["B, A'dan sonra olmalı", 'B must come after A', 'O ponto B precisa vir depois do A', 'B muss nach A liegen', 'B doit se trouver après A', 'B moet na A komen', 'B harus setelah A'],
        ['Döngü: {} – {}', 'Repeat: {} – {}', 'Repetição: {} – {}', 'Wiederholung: {} – {}', 'Boucle : {} – {}', 'Herhaling: {} – {}', 'Ulang: {} – {}'],
        ['Döngü kapalı', 'Repeat off', 'Repetição desligada', 'Wiederholung aus', 'Boucle désactivée', 'Herhaling uit', 'Ulang mati'],
        ['Uyku zamanlayıcı', 'Sleep timer', 'Timer de desligamento', 'Sleep-Timer', 'Minuterie de mise en veille', 'Slaaptimer', 'Timer tidur'],
        ['Yok', 'None', 'Nenhum', 'Aus', 'Aucun', 'Geen', 'Tidak ada'],
        ['Bölüm sonu', 'End of episode', 'Fim do episódio', 'Folgenende', 'Fin de l’épisode', 'Einde aflevering', 'Akhir episode'],
        ['{#}dk', '{} min', '{} min', '{} Min.', '{} min', '{} min', '{} mnt'],
        ['{#} sn', '{} s', '{} s', '{} s', '{} s', '{} s', '{} dtk'],
        ['Uyku zamanlayıcı kapalı', 'Sleep timer off', 'Timer de desligamento desativado', 'Sleep-Timer aus', 'Minuterie désactivée', 'Slaaptimer uit', 'Timer tidur mati'],
        ['Bölüm bitince duracak', 'Will stop when the episode ends', 'Vai parar quando o episódio acabar', 'Stoppt am Ende der Folge', 'S’arrêtera à la fin de l’épisode', 'Stopt aan het eind van de aflevering', 'Akan berhenti saat episode selesai'],
        ['{#} dakika sonra duracak', 'Will stop in {} minutes', 'Vai parar em {} minutos', 'Stoppt in {} Minuten', 'S’arrêtera dans {} minutes', 'Stopt over {} minuten', 'Akan berhenti dalam {} menit'],
        ['Uyku zamanlayıcı: durduruldu', 'Sleep timer: paused', 'Timer de desligamento: pausado', 'Sleep-Timer: angehalten', 'Minuterie : lecture en pause', 'Slaaptimer: gepauzeerd', 'Timer tidur: dijeda'],
        ['Uyku zamanlayıcı: bölüm bitti', 'Sleep timer: episode over', 'Timer de desligamento: episódio terminou', 'Sleep-Timer: Folge zu Ende', 'Minuterie : épisode terminé', 'Slaaptimer: aflevering afgelopen', 'Timer tidur: episode selesai'],
        ['Atlama süresi', 'Skip length', 'Duração do salto', 'Sprungweite', 'Durée du saut', 'Spronglengte', 'Durasi lompatan'],
        ['Sığdır', 'Fit', 'Ajustar', 'Einpassen', 'Ajuster', 'Passend', 'Pas'],
        ['Doldur', 'Fill', 'Preencher', 'Füllen', 'Remplir', 'Vullen', 'Penuh'],
        ['Uzat', 'Stretch', 'Esticar', 'Strecken', 'Étirer', 'Uitrekken', 'Regang'],
        ['Hafif', 'Light', 'Leve', 'Leicht', 'Léger', 'Licht', 'Ringan'],
        ['Güçlü', 'Strong', 'Forte', 'Stark', 'Fort', 'Sterk', 'Kuat'],

        // Picture & sound tab
        ['Görüntü filtreleri bu videoda kullanılamıyor', 'Picture filters aren’t available for this video', 'Os filtros de imagem não estão disponíveis neste vídeo', 'Bildfilter sind für dieses Video nicht verfügbar', 'Les filtres d’image ne sont pas disponibles pour cette vidéo', 'Beeldfilters zijn niet beschikbaar voor deze video', 'Filter gambar tidak tersedia untuk video ini'],
        ['Anime4K bu cihazda çok yavaş, kapatıldı', 'Anime4K is too slow on this device, so it was turned off', 'O Anime4K ficou lento demais neste aparelho e foi desativado', 'Anime4K ist auf diesem Gerät zu langsam und wurde ausgeschaltet', 'Anime4K est trop lent sur cet appareil, il a été désactivé', 'Anime4K is te traag op dit apparaat en is uitgezet', 'Anime4K terlalu lambat di perangkat ini, jadi dimatikan'],
        ['Anime4K çalışmadı', 'Anime4K didn’t work', 'O Anime4K não funcionou', 'Anime4K hat nicht funktioniert', 'Anime4K n’a pas fonctionné', 'Anime4K werkte niet', 'Anime4K tidak berjalan'],
        ['Anime4K çalışmadı: ekran kartı WebGPU desteklemiyor', 'Anime4K didn’t work: your graphics card doesn’t support WebGPU', 'O Anime4K não funcionou: sua placa de vídeo não suporta WebGPU', 'Anime4K hat nicht funktioniert: Deine Grafikkarte unterstützt kein WebGPU', 'Anime4K n’a pas fonctionné : votre carte graphique ne prend pas en charge WebGPU', 'Anime4K werkte niet: je videokaart ondersteunt geen WebGPU', 'Anime4K tidak berjalan: kartu grafismu tidak mendukung WebGPU'],
        ['Ekran kartı WebGPU desteklemiyor', 'Your graphics card doesn’t support WebGPU', 'Sua placa de vídeo não suporta WebGPU', 'Deine Grafikkarte unterstützt kein WebGPU', 'Votre carte graphique ne prend pas en charge WebGPU', 'Je videokaart ondersteunt geen WebGPU', 'Kartu grafismu tidak mendukung WebGPU'],
        ['Ekran kartı WebGL desteklemiyor', 'Your graphics card doesn’t support WebGL', 'Sua placa de vídeo não suporta WebGL', 'Deine Grafikkarte unterstützt kein WebGL', 'Votre carte graphique ne prend pas en charge WebGL', 'Je videokaart ondersteunt geen WebGL', 'Kartu grafismu tidak mendukung WebGL'],
        ['Telefonda çok yavaş', 'Too slow on a phone', 'Lento demais no celular', 'Auf dem Handy zu langsam', 'Trop lent sur un téléphone', 'Te traag op een telefoon', 'Terlalu lambat di ponsel'],
        ['Ses ekolayzırı bu videoda kullanılamıyor', 'The equalizer isn’t available for this video', 'O equalizador não está disponível neste vídeo', 'Der Equalizer ist für dieses Video nicht verfügbar', 'L’égaliseur n’est pas disponible pour cette vidéo', 'De equalizer is niet beschikbaar voor deze video', 'Equalizer tidak tersedia untuk video ini'],
        ['Sıfırla', 'Reset', 'Redefinir', 'Zurücksetzen', 'Réinitialiser', 'Herstellen', 'Atur ulang'],
        ['Parlaklık', 'Brightness', 'Brilho', 'Helligkeit', 'Luminosité', 'Helderheid', 'Kecerahan'],
        ['Kontrast', 'Contrast', 'Contraste', 'Kontrast', 'Contraste', 'Contrast', 'Kontras'],
        ['Doygunluk', 'Saturation', 'Saturação', 'Sättigung', 'Saturation', 'Verzadiging', 'Saturasi'],
        ['Döndür ({}°)', 'Rotate ({}°)', 'Girar ({}°)', 'Drehen ({}°)', 'Pivoter ({}°)', 'Draaien ({}°)', 'Putar ({}°)'],
        ['Aynala', 'Mirror', 'Espelhar', 'Spiegeln', 'Miroir', 'Spiegelen', 'Cermin'],
        ['Video filtreleri', 'Video filters', 'Filtros de vídeo', 'Videofilter', 'Filtres vidéo', 'Videofilters', 'Filter video'],
        ['Büyütme', 'Upscaling', 'Aumento de resolução', 'Hochskalierung', 'Mise à l’échelle', 'Opschalen', 'Upscaling'],
        ['Standart', 'Standard', 'Padrão', 'Standard', 'Standard', 'Standaard', 'Standar'],
        ['Netleştirme', 'Sharpening', 'Nitidez', 'Schärfen', 'Netteté', 'Verscherpen', 'Penajaman'],
        ['Gürültü azaltma', 'Noise reduction', 'Redução de ruído', 'Rauschminderung', 'Réduction du bruit', 'Ruisonderdrukking', 'Pengurang noise'],
        ['Derin renkler', 'Smooth gradients', 'Degradês suaves', 'Glatte Farbverläufe', 'Dégradés lisses', 'Vloeiende kleurovergangen', 'Gradasi halus'],
        ['Renkler', 'Colors', 'Cores', 'Farben', 'Couleurs', 'Kleuren', 'Warna'],
        ['Doğal', 'Natural', 'Natural', 'Natürlich', 'Naturel', 'Natuurlijk', 'Alami'],
        ['Canlı', 'Vivid', 'Vívido', 'Lebendig', 'Éclatant', 'Levendig', 'Cerah'],
        ['Sıcak', 'Warm', 'Quente', 'Warm', 'Chaud', 'Warm', 'Hangat'],
        ['Soğuk', 'Cool', 'Frio', 'Kühl', 'Froid', 'Koel', 'Sejuk'],
        ['Pastel', 'Pastel', 'Pastel', 'Pastell', 'Pastel', 'Pastel', 'Pastel'],
        ['Ses modları', 'Sound modes', 'Modos de som', 'Klangmodi', 'Modes audio', 'Geluidsmodi', 'Mode suara'],
        ['Müzik', 'Music', 'Música', 'Musik', 'Musique', 'Muziek', 'Musik'],
        ['Aksiyon & Vurgu', 'Action & impact', 'Ação e impacto', 'Action & Wucht', 'Action et impact', 'Actie & impact', 'Aksi & hentakan'],
        ['Sinematik', 'Cinematic', 'Cinema', 'Kino', 'Cinéma', 'Filmisch', 'Sinematik'],
        ['Diyalog', 'Dialogue', 'Diálogos', 'Dialoge', 'Dialogues', 'Dialoog', 'Dialog'],
        ['Bas', 'Bass', 'Graves', 'Bass', 'Basses', 'Bas', 'Bass'],

        // Subtitles tab
        ['Klasik', 'Classic', 'Clássico', 'Klassisch', 'Classique', 'Klassiek', 'Klasik'],
        ['El yazısı', 'Handwriting', 'Manuscrita', 'Handschrift', 'Manuscrite', 'Handschrift', 'Tulisan tangan'],
        ['Küçük harf', 'Small caps', 'Versalete', 'Kapitälchen', 'Petites capitales', 'Kleinkapitalen', 'Kapital kecil'],
        ['Beyaz', 'White', 'Branco', 'Weiß', 'Blanc', 'Wit', 'Putih'],
        ['Sarı', 'Yellow', 'Amarelo', 'Gelb', 'Jaune', 'Geel', 'Kuning'],
        ['Camgöbeği', 'Cyan', 'Ciano', 'Cyan', 'Cyan', 'Cyaan', 'Sian'],
        ['Yeşil', 'Green', 'Verde', 'Grün', 'Vert', 'Groen', 'Hijau'],
        ['Mavi', 'Blue', 'Azul', 'Blau', 'Bleu', 'Blauw', 'Biru'],
        ['Pembe', 'Pink', 'Rosa', 'Pink', 'Rose', 'Roze', 'Merah muda'],
        ['Kırmızı', 'Red', 'Vermelho', 'Rot', 'Rouge', 'Rood', 'Merah'],
        ['Siyah', 'Black', 'Preto', 'Schwarz', 'Noir', 'Zwart', 'Hitam'],
        ['Kontur', 'Outline', 'Contorno', 'Kontur', 'Contour', 'Omlijning', 'Garis tepi'],
        ['Gölge', 'Shadow', 'Sombra', 'Schatten', 'Ombre', 'Schaduw', 'Bayangan'],
        ['Kabarık', 'Raised', 'Relevo', 'Erhaben', 'En relief', 'Verhoogd', 'Timbul'],
        ['Çökük', 'Sunken', 'Rebaixado', 'Vertieft', 'En creux', 'Verdiept', 'Cekung'],
        ['Işıma', 'Glow', 'Brilho externo', 'Leuchten', 'Halo', 'Gloed', 'Pendar'],
        ['Sinema', 'Cinema', 'Cinema', 'Kino', 'Cinéma', 'Bioscoop', 'Bioskop'],
        ['Kutulu', 'Boxed', 'Com caixa', 'Mit Kasten', 'Encadré', 'Met kader', 'Berkotak'],
        ['Altyazı gizlendi', 'Subtitles hidden', 'Legendas ocultas', 'Untertitel ausgeblendet', 'Sous-titres masqués', 'Ondertiteling verborgen', 'Subtitle disembunyikan'],
        ['Altyazı gizlendi (V ile geri aç)', 'Subtitles hidden (press V to show them)', 'Legendas ocultas (V para mostrar)', 'Untertitel ausgeblendet (V zum Einblenden)', 'Sous-titres masqués (V pour les afficher)', 'Ondertiteling verborgen (V om te tonen)', 'Subtitle disembunyikan (tekan V untuk menampilkan)'],
        ['Altyazı görünür', 'Subtitles shown', 'Legendas visíveis', 'Untertitel eingeblendet', 'Sous-titres affichés', 'Ondertiteling zichtbaar', 'Subtitle ditampilkan'],
        ['Altyazı üstte', 'Subtitles at the top', 'Legendas em cima', 'Untertitel oben', 'Sous-titres en haut', 'Ondertiteling boven', 'Subtitle di atas'],
        ['Altyazı altta', 'Subtitles at the bottom', 'Legendas embaixo', 'Untertitel unten', 'Sous-titres en bas', 'Ondertiteling onder', 'Subtitle di bawah'],
        ['Kaldığın yerden devam ediyoruz.', 'Picking up where you left off.', 'Continuando de onde você parou.', 'Es geht da weiter, wo du aufgehört hast.', 'On reprend là où vous vous étiez arrêté.', 'We gaan verder waar je was gebleven.', 'Lanjut dari bagian terakhir yang kamu tonton.'],
        ['Hazır mısın?', 'Ready?', 'Pronto?', 'Bereit?', 'Prêt ?', 'Klaar?', 'Siap?'],
        ['Görünür', 'Shown', 'Visível', 'Sichtbar', 'Affichés', 'Zichtbaar', 'Tampil'],
        ['Gizli', 'Hidden', 'Oculto', 'Ausgeblendet', 'Masqués', 'Verborgen', 'Tersembunyi'],
        ['Konum', 'Position', 'Posição', 'Position', 'Position', 'Positie', 'Posisi'],
        ['Alt', 'Bottom', 'Embaixo', 'Unten', 'En bas', 'Onder', 'Bawah'],
        ['Üst', 'Top', 'Em cima', 'Oben', 'En haut', 'Boven', 'Atas'],
        ['Arama dili', 'Search language', 'Idioma da busca', 'Suchsprache', 'Langue de recherche', 'Zoektaal', 'Bahasa pencarian'],
        ['Otomatik arama bu dili arar, bulamazsa İngilizceye döner.', 'Automatic search looks for this language and falls back to English if it finds none.', 'A busca automática procura este idioma e, se não encontrar, usa inglês.', 'Die automatische Suche sucht diese Sprache und nimmt Englisch, wenn sie nichts findet.', 'La recherche automatique cherche cette langue, puis l’anglais si elle ne trouve rien.', 'Automatisch zoeken zoekt in deze taal en valt terug op Engels als er niets is.', 'Pencarian otomatis mencari bahasa ini, lalu beralih ke bahasa Inggris jika tidak ada.'],
        ['Hazır stiller', 'Presets', 'Estilos prontos', 'Vorlagen', 'Styles prédéfinis', 'Voorinstellingen', 'Gaya siap pakai'],
        ['Yazı tipi', 'Font', 'Fonte', 'Schriftart', 'Police', 'Lettertype', 'Font'],
        ['Boyut', 'Size', 'Tamanho', 'Größe', 'Taille', 'Grootte', 'Ukuran'],
        ['Kalın', 'Bold', 'Negrito', 'Fett', 'Gras', 'Vet', 'Tebal'],
        ['Yazı rengi', 'Text color', 'Cor do texto', 'Textfarbe', 'Couleur du texte', 'Tekstkleur', 'Warna teks'],
        ['Opaklık', 'Opacity', 'Opacidade', 'Deckkraft', 'Opacité', 'Dekking', 'Opasitas'],
        ['Kenar', 'Edge', 'Borda', 'Rand', 'Bordure', 'Rand', 'Tepi'],
        ['Arka plan kutusu', 'Background box', 'Caixa de fundo', 'Hintergrundkasten', 'Fond', 'Achtergrondvak', 'Kotak latar'],
        ['ASS altyazılar', 'ASS subtitles', 'Legendas ASS', 'ASS-Untertitel', 'Sous-titres ASS', 'ASS-ondertiteling', 'Subtitle ASS'],
        ['Stil', 'Style', 'Estilo', 'Stil', 'Style', 'Stijl', 'Gaya'],
        ['Ayarlarım', 'My settings', 'Minhas configurações', 'Meine Einstellungen', 'Mes réglages', 'Mijn instellingen', 'Pengaturanku'],
        ['Orijinal', 'Original', 'Original', 'Original', 'Original', 'Origineel', 'Asli'],
        ['Tabelalar ve şarkı sözleri her zaman orijinal kalır.', 'Signs and song lyrics always keep their original look.', 'Placas e letras de música sempre mantêm o visual original.', 'Schilder und Liedtexte behalten immer ihr Original-Aussehen.', 'Les panneaux et les paroles gardent toujours leur style d’origine.', 'Borden en songteksten houden altijd hun originele stijl.', 'Tulisan papan dan lirik lagu selalu memakai gaya aslinya.'],
        ['İkinci altyazı', 'Second subtitles', 'Segunda legenda', 'Zweite Untertitel', 'Seconds sous-titres', 'Tweede ondertiteling', 'Subtitle kedua'],
        ['İkinci altyazı: {} ({#} Diyalog)', 'Second subtitles: {} ({} lines)', 'Segunda legenda: {} ({} falas)', 'Zweite Untertitel: {} ({} Zeilen)', 'Seconds sous-titres : {} ({} répliques)', 'Tweede ondertiteling: {} ({} regels)', 'Subtitle kedua: {} ({} baris)'],
        ['Dosyadan', 'From a file', 'De um arquivo', 'Aus Datei', 'Depuis un fichier', 'Uit bestand', 'Dari file'],
        ['Dosya', 'File', 'Arquivo', 'Datei', 'Fichier', 'Bestand', 'File'],
        ['Gömülüden', 'Embedded', 'Embutida', 'Eingebettet', 'Intégrés', 'Ingebed', 'Bawaan'],
        ['Altyazı dilini seç', 'Choose a subtitle language', 'Escolha o idioma da legenda', 'Wähle eine Untertitelsprache', 'Choisissez la langue des sous-titres', 'Kies een ondertiteltaal', 'Pilih bahasa subtitle'],
        ['Videoda yakılmış altyazı var gibi, otomatik arama yapılmadı', 'This video seems to have burned-in subtitles, so no automatic search was done', 'Este vídeo parece ter legendas gravadas na imagem, então a busca automática não foi feita', 'Dieses Video scheint eingebrannte Untertitel zu haben, daher wurde nicht automatisch gesucht', 'Cette vidéo semble avoir des sous-titres incrustés, la recherche automatique n’a pas été lancée', 'Deze video lijkt ingebrande ondertiteling te hebben, dus er is niet automatisch gezocht', 'Video ini sepertinya sudah punya subtitle tertanam, jadi pencarian otomatis tidak dijalankan'],
        ['Altyazı ayıklanıyor: {}', 'Extracting subtitles: {}', 'Extraindo legenda: {}', 'Untertitel werden extrahiert: {}', 'Extraction des sous-titres : {}', 'Ondertiteling uitpakken: {}', 'Mengekstrak subtitle: {}'],
        ['Gömülü altyazı okunamadı', 'Couldn’t read the embedded subtitles', 'Não foi possível ler a legenda embutida', 'Eingebettete Untertitel konnten nicht gelesen werden', 'Impossible de lire les sous-titres intégrés', 'Ingebedde ondertiteling kon niet worden gelezen', 'Subtitle bawaan tidak bisa dibaca'],
        ['Altyazı okunamadı', 'Couldn’t read the subtitles', 'Não foi possível ler a legenda', 'Untertitel konnten nicht gelesen werden', 'Impossible de lire les sous-titres', 'Ondertiteling kon niet worden gelezen', 'Subtitle tidak bisa dibaca'],

        // Start screen history and folders
        ['Son izlenenler', 'Recently watched', 'Vistos recentemente', 'Zuletzt angesehen', 'Regardés récemment', 'Onlangs bekeken', 'Terakhir ditonton'],
        ['Klasörler', 'Folders', 'Pastas', 'Ordner', 'Dossiers', 'Mappen', 'Folder'],
        ['{} klasörünü kaldır', 'Remove the {} folder', 'Remover a pasta {}', 'Ordner {} entfernen', 'Retirer le dossier {}', 'Map {} verwijderen', 'Hapus folder {}'],
        ['{} listeden kaldırılsın mı?', 'Remove {} from the list?', 'Remover {} da lista?', '{} aus der Liste entfernen?', 'Retirer {} de la liste ?', '{} uit de lijst verwijderen?', 'Hapus {} dari daftar?'],
        ['Klasördeki dosyalar silinmez, yalnızca bu listeden çıkar.', 'The files in the folder aren’t deleted; the folder only leaves this list.', 'Os arquivos da pasta não são apagados; ela só sai desta lista.', 'Die Dateien im Ordner werden nicht gelöscht, er verschwindet nur aus dieser Liste.', 'Les fichiers du dossier ne sont pas supprimés ; il disparaît seulement de cette liste.', 'De bestanden in de map worden niet verwijderd; de map verdwijnt alleen uit deze lijst.', 'File di dalam folder tidak dihapus, folder hanya keluar dari daftar ini.'],
        ['Vazgeç', 'Cancel', 'Cancelar', 'Abbrechen', 'Annuler', 'Annuleren', 'Batal'],
        ['İptal', 'Cancel', 'Cancelar', 'Abbrechen', 'Annuler', 'Annuleren', 'Batal'],
        ['Önceki', 'Previous', 'Anterior', 'Zurück', 'Précédent', 'Vorige', 'Sebelumnya'],
        ['Sonraki', 'Next', 'Próximo', 'Weiter', 'Suivant', 'Volgende', 'Berikutnya'],
        ['{#}. sezon', 'Season {}', 'Temporada {}', 'Staffel {}', 'Saison {}', 'Seizoen {}', 'Musim {}'],
        ['B{#}', 'E{}', 'E{}', 'E{}', 'E{}', 'E{}', 'E{}'],
        ['Sezon tamamlandı, hepsini izledin', 'Season finished, you’ve watched it all', 'Temporada concluída, você assistiu a tudo', 'Staffel beendet, du hast alles gesehen', 'Saison terminée, vous avez tout vu', 'Seizoen uit, je hebt alles gezien', 'Musim selesai, semuanya sudah kamu tonton'],
        ['Sıradaki bölüm seni bekliyor', 'Your next episode is waiting', 'Seu próximo episódio está esperando', 'Deine nächste Folge wartet', 'Votre prochain épisode vous attend', 'Je volgende aflevering staat klaar', 'Episode berikutnya sudah menunggu'],
        ['İzledin', 'Watched', 'Assistido', 'Gesehen', 'Vu', 'Bekeken', 'Sudah ditonton'],
        ['{} izlendi · {#} dakika kaldı', '{} watched · {} min left', '{} assistidos · faltam {} min', '{} gesehen · noch {} Min.', '{} regardées · encore {} min', '{} bekeken · nog {} min', '{} ditonton · sisa {} menit'],
        ['/{#} izlendi', '/{} watched', '/{} assistidos', '/{} gesehen', '/{} vus', '/{} bekeken', '/{} ditonton'],
        ['{} izlendi', '{} · watched', '{} · assistido', '{} · gesehen', '{} · vu', '{} · bekeken', '{} · sudah ditonton'],
        ['Son bölümü yeniden izle', 'Rewatch the last episode', 'Rever o último episódio', 'Letzte Folge nochmal ansehen', 'Revoir le dernier épisode', 'Laatste aflevering opnieuw kijken', 'Tonton ulang episode terakhir'],
        ['Sıradakini oynat', 'Play next', 'Reproduzir o próximo', 'Nächste abspielen', 'Lire le suivant', 'Volgende afspelen', 'Putar berikutnya'],
        ['Yeniden izle', 'Watch again', 'Assistir de novo', 'Nochmal ansehen', 'Revoir', 'Opnieuw kijken', 'Tonton lagi'],
        ['Devam et', 'Resume', 'Continuar', 'Fortsetzen', 'Reprendre', 'Verder kijken', 'Lanjutkan'],
        ['Baştan başlat', 'Start over', 'Começar do início', 'Von vorne', 'Reprendre au début', 'Opnieuw beginnen', 'Mulai dari awal'],
        ['Henüz başlanmadı', 'Not started yet', 'Ainda não começou', 'Noch nicht begonnen', 'Pas encore commencé', 'Nog niet begonnen', 'Belum dimulai'],
        ['Sezon tamamlandı', 'Season finished', 'Temporada concluída', 'Staffel beendet', 'Saison terminée', 'Seizoen uit', 'Musim selesai'],
        ['{} · {#} bölümün sonuncusunu bitirdin', '{} · you’ve finished the last of {} episodes', '{} · você terminou o último de {} episódios', '{} · du hast die letzte von {} Folgen gesehen', '{} · vous avez terminé le dernier des {} épisodes', '{} · je hebt de laatste van {} afleveringen gezien', '{} · kamu sudah menamatkan episode terakhir dari {} episode'],
        ['Sıradaki bölüm', 'Up next', 'A seguir', 'Als Nächstes', 'À suivre', 'Hierna', 'Selanjutnya'],
        ['Sıradaki bölüm · B{#}', 'Up next · E{}', 'A seguir · E{}', 'Als Nächstes · E{}', 'À suivre · E{}', 'Hierna · E{}', 'Selanjutnya · E{}'],
        ['Şimdi oynat', 'Play now', 'Reproduzir agora', 'Jetzt abspielen', 'Lire maintenant', 'Nu afspelen', 'Putar sekarang'],
        ['Kaldığın yerden: {}', 'Resumed at {}', 'Retomado em {}', 'Fortgesetzt bei {}', 'Reprise à {}', 'Verder vanaf {}', 'Dilanjutkan dari {}'],
        ['Klasörde video yok', 'No videos in this folder', 'Nenhum vídeo nesta pasta', 'Keine Videos in diesem Ordner', 'Aucune vidéo dans ce dossier', 'Geen video’s in deze map', 'Tidak ada video di folder ini'],
        ['Klasör bulunamadı ya da içinde video yok', 'Folder not found, or it has no videos', 'Pasta não encontrada ou sem vídeos', 'Ordner nicht gefunden oder ohne Videos', 'Dossier introuvable ou sans vidéo', 'Map niet gevonden of zonder video’s', 'Folder tidak ditemukan atau tidak berisi video'],
        ['Klasör okunamadı', 'Couldn’t read the folder', 'Não foi possível ler a pasta', 'Ordner konnte nicht gelesen werden', 'Impossible de lire le dossier', 'Map kon niet worden gelezen', 'Folder tidak bisa dibaca'],
        ['Son videodasın', 'This is the last video', 'Este é o último vídeo', 'Das ist das letzte Video', 'C’est la dernière vidéo', 'Dit is de laatste video', 'Ini video terakhir'],
        ['İlk videodasın', 'This is the first video', 'Este é o primeiro vídeo', 'Das ist das erste Video', 'C’est la première vidéo', 'Dit is de eerste video', 'Ini video pertama'],
        ['Otomatik geçiş iptal', 'Autoplay canceled', 'Reprodução automática cancelada', 'Automatische Wiedergabe abgebrochen', 'Lecture automatique annulée', 'Automatisch afspelen geannuleerd', 'Putar otomatis dibatalkan'],
        ['Bu bölüm için gizle', 'Hide for this episode', 'Ocultar neste episódio', 'Für diese Folge ausblenden', 'Masquer pour cet épisode', 'Verbergen voor deze aflevering', 'Sembunyikan untuk episode ini'],
        ['Atlamak için → tuşuna basılı tut', 'Hold → to skip', 'Segure → para pular', '→ gedrückt halten zum Überspringen', 'Maintenez → pour passer', 'Houd → ingedrukt om over te slaan', 'Tahan → untuk melewati'],
        ["Opening'i Atla", 'Skip opening', 'Pular abertura', 'Opening überspringen', 'Passer le générique', 'Opening overslaan', 'Lewati opening'],
        ["Ending'i Atla", 'Skip ending', 'Pular encerramento', 'Ending überspringen', 'Passer le générique de fin', 'Ending overslaan', 'Lewati ending'],
        ['Özeti Atla', 'Skip recap', 'Pular recapitulação', 'Rückblick überspringen', 'Passer le récap', 'Samenvatting overslaan', 'Lewati rekap'],
        ['Fragmanı Atla', 'Skip preview', 'Pular prévia', 'Vorschau überspringen', 'Passer l’aperçu', 'Preview overslaan', 'Lewati cuplikan'],
        ['Özet', 'Recap', 'Recapitulação', 'Rückblick', 'Récap', 'Samenvatting', 'Rekap'],
        ['Fragman', 'Preview', 'Prévia', 'Vorschau', 'Aperçu', 'Preview', 'Cuplikan'],
        ['{*} atlandı', '{} skipped', 'Pulado: {}', '{} übersprungen', '{} passé', '{} overgeslagen', '{} dilewati'],
        ['Kaydedildi: {}', 'Saved: {}', 'Salvo: {}', 'Gespeichert: {}', 'Enregistré : {}', 'Opgeslagen: {}', 'Disimpan: {}'],
        ['Ekran görüntüsü alınamadı', 'Couldn’t take a screenshot', 'Não foi possível capturar a tela', 'Bildschirmfoto fehlgeschlagen', 'Impossible de faire une capture d’écran', 'Schermafbeelding maken mislukt', 'Gagal mengambil tangkapan layar'],
        ['Bu videoda ekran görüntüsü alınamıyor', 'Screenshots aren’t available for this video', 'Não é possível capturar a tela deste vídeo', 'Von diesem Video sind keine Bildschirmfotos möglich', 'Impossible de faire une capture de cette vidéo', 'Van deze video kun je geen schermafbeelding maken', 'Tangkapan layar tidak tersedia untuk video ini'],
        ['Ses motoru başlatılamadı', 'Couldn’t start the audio engine', 'Não foi possível iniciar o mecanismo de áudio', 'Audio-Engine konnte nicht gestartet werden', 'Impossible de démarrer le moteur audio', 'Audio-engine kon niet starten', 'Mesin audio gagal dimulai'],

        // Subtitle search and sync messages
        ['Kayıtlı altyazı', 'Saved subtitles', 'Legenda salva', 'Gespeicherte Untertitel', 'Sous-titres enregistrés', 'Opgeslagen ondertiteling', 'Subtitle tersimpan'],
        ['Senkronlu Altyazı', 'Synced subtitles', 'Legenda sincronizada', 'Synchronisierte Untertitel', 'Sous-titres synchronisés', 'Gesynchroniseerde ondertiteling', 'Subtitle tersinkron'],
        ['Özel Altyazı', 'Your subtitles', 'Sua legenda', 'Eigene Untertitel', 'Vos sous-titres', 'Eigen ondertiteling', 'Subtitle milikmu'],
        ['Gömülü Altyazı', 'Embedded subtitles', 'Legenda embutida', 'Eingebettete Untertitel', 'Sous-titres intégrés', 'Ingebedde ondertiteling', 'Subtitle bawaan'],
        ['Senkron: {}', 'Sync: {}', 'Sincronia: {}', 'Versatz: {}', 'Décalage : {}', 'Sync: {}', 'Sinkron: {}'],
        ['Altyazı aranıyor...', 'Searching for subtitles…', 'Buscando legendas…', 'Suche Untertitel …', 'Recherche de sous-titres…', 'Ondertiteling zoeken…', 'Mencari subtitle…'],
        ['Altyazı bulunamadı', 'No subtitles found', 'Nenhuma legenda encontrada', 'Keine Untertitel gefunden', 'Aucun sous-titre trouvé', 'Geen ondertiteling gevonden', 'Subtitle tidak ditemukan'],
        ['(Menüden orijinal adıyla aramayı deneyin)', '(Try searching for the original title in the menu)', '(Tente buscar pelo título original no menu)', '(Versuch es im Menü mit dem Originaltitel)', '(Essayez de chercher le titre original dans le menu)', '(Probeer in het menu op de originele titel te zoeken)', '(Coba cari dengan judul aslinya di menu)'],
        ['Bulunan altyazı bu videonun sesine uymuyor', 'The subtitles found don’t match this video’s audio', 'A legenda encontrada não combina com o áudio deste vídeo', 'Die gefundenen Untertitel passen nicht zum Ton dieses Videos', 'Les sous-titres trouvés ne correspondent pas au son de cette vidéo', 'De gevonden ondertiteling past niet bij de audio van deze video', 'Subtitle yang ditemukan tidak cocok dengan audio video ini'],
        ['YouTube altyazısı: {} ({#} diyalog)', 'YouTube captions: {} ({} lines)', 'Legendas do YouTube: {} ({} falas)', 'YouTube-Untertitel: {} ({} Zeilen)', 'Sous-titres YouTube : {} ({} répliques)', 'YouTube-ondertiteling: {} ({} regels)', 'Subtitle YouTube: {} ({} baris)'],
        ['Bu bölüm için altyazı yok', 'No subtitles for this episode', 'Sem legendas para este episódio', 'Keine Untertitel für diese Folge', 'Pas de sous-titres pour cet épisode', 'Geen ondertiteling voor deze aflevering', 'Tidak ada subtitle untuk episode ini'],
        ['"{}" bulunamadı', 'Couldn’t find "{}"', '"{}" não encontrado', '„{}“ nicht gefunden', '« {} » introuvable', '"{}" niet gevonden', '"{}" tidak ditemukan'],
        ['"{}" için IMDb kaydı bulunamadı', 'No IMDb entry found for "{}"', 'Nenhum registro no IMDb para "{}"', 'Kein IMDb-Eintrag für „{}“ gefunden', 'Aucune fiche IMDb pour « {} »', 'Geen IMDb-vermelding gevonden voor "{}"', 'Data IMDb untuk "{}" tidak ditemukan'],
        ['Kaynaklarda bu bölüm için {*} veya İngilizce altyazı yok', 'No {} or English subtitles for this episode in any source', 'Nenhuma fonte tem legenda em {l} ou inglês para este episódio', 'Keine Quelle hat Untertitel auf {} oder Englisch für diese Folge', 'Aucune source n’a de sous-titres en {l} ou en anglais pour cet épisode', 'Geen bron heeft {} of Engelse ondertiteling voor deze aflevering', 'Tidak ada subtitle {} atau Inggris untuk episode ini di sumber mana pun'],
        ['Kaynaklarda bu bölüm için {*} altyazı yok', 'No {} subtitles for this episode in any source', 'Nenhuma fonte tem legenda em {l} para este episódio', 'Keine Quelle hat Untertitel auf {} für diese Folge', 'Aucune source n’a de sous-titres en {l} pour cet épisode', 'Geen bron heeft {} ondertiteling voor deze aflevering', 'Tidak ada subtitle {} untuk episode ini di sumber mana pun'],
        ['Altyazı dosyaları indirilemedi', 'Couldn’t download the subtitle files', 'Não foi possível baixar os arquivos de legenda', 'Untertiteldateien konnten nicht geladen werden', 'Impossible de télécharger les fichiers de sous-titres', 'Ondertitelbestanden downloaden mislukt', 'Gagal mengunduh file subtitle'],
        ['Altyazı İndirildi ({#} diyalog)', 'Subtitles downloaded ({} lines)', 'Legenda baixada ({} falas)', 'Untertitel heruntergeladen ({} Zeilen)', 'Sous-titres téléchargés ({} répliques)', 'Ondertiteling gedownload ({} regels)', 'Subtitle diunduh ({} baris)'],
        ['Altyazı indirilemedi. İnternet bağlantını kontrol edip menüden yeniden ara.', 'Couldn’t download subtitles. Check your internet connection and search again from the menu.', 'Não foi possível baixar a legenda. Verifique sua conexão e busque de novo pelo menu.', 'Untertitel konnten nicht geladen werden. Prüfe deine Internetverbindung und such im Menü erneut.', 'Impossible de télécharger les sous-titres. Vérifiez votre connexion Internet et relancez la recherche depuis le menu.', 'Ondertiteling downloaden mislukt. Controleer je internetverbinding en zoek opnieuw via het menu.', 'Gagal mengunduh subtitle. Periksa koneksi internet lalu cari lagi dari menu.'],
        ['Altyazı indirilemedi. Bağlantını kontrol edip yeniden dene.', 'Couldn’t download subtitles. Check your connection and try again.', 'Não foi possível baixar a legenda. Verifique sua conexão e tente de novo.', 'Untertitel konnten nicht geladen werden. Prüfe deine Verbindung und versuch es erneut.', 'Impossible de télécharger les sous-titres. Vérifiez votre connexion et réessayez.', 'Ondertiteling downloaden mislukt. Controleer je verbinding en probeer het opnieuw.', 'Gagal mengunduh subtitle. Periksa koneksi lalu coba lagi.'],
        ['Altyazı indiriliyor...', 'Downloading subtitles…', 'Baixando legenda…', 'Untertitel werden geladen …', 'Téléchargement des sous-titres…', 'Ondertiteling downloaden…', 'Mengunduh subtitle…'],
        ['Bu altyazı bu bölümün sesine uymuyor (başka sezon ya da bölüm olabilir)', 'These subtitles don’t match this episode’s audio (they may be for another season or episode)', 'Esta legenda não combina com o áudio deste episódio (pode ser de outra temporada ou episódio)', 'Diese Untertitel passen nicht zum Ton dieser Folge (vielleicht eine andere Staffel oder Folge)', 'Ces sous-titres ne correspondent pas au son de cet épisode (peut-être une autre saison ou un autre épisode)', 'Deze ondertiteling past niet bij de audio van deze aflevering (misschien een ander seizoen of een andere aflevering)', 'Subtitle ini tidak cocok dengan audio episode ini (mungkin untuk musim atau episode lain)'],
        ['Lütfen anime adını yazın', 'Enter a title first', 'Digite um título primeiro', 'Gib zuerst einen Titel ein', 'Saisissez d’abord un titre', 'Voer eerst een titel in', 'Masukkan judul dulu'],
        ['Altyazı yüklendi', 'Subtitles loaded', 'Legenda carregada', 'Untertitel geladen', 'Sous-titres chargés', 'Ondertiteling geladen', 'Subtitle dimuat'],
        ['Altyazı yüklendi ({#} diyalog)', 'Subtitles loaded ({} lines)', 'Legenda carregada ({} falas)', 'Untertitel geladen ({} Zeilen)', 'Sous-titres chargés ({} répliques)', 'Ondertiteling geladen ({} regels)', 'Subtitle dimuat ({} baris)'],
        ['Altyazı kaldırıldı', 'Subtitles removed', 'Legenda removida', 'Untertitel entfernt', 'Sous-titres retirés', 'Ondertiteling verwijderd', 'Subtitle dihapus'],
        ['Önce bir altyazı seçin', 'Choose subtitles first', 'Escolha uma legenda primeiro', 'Wähle zuerst Untertitel', 'Choisissez d’abord des sous-titres', 'Kies eerst ondertiteling', 'Pilih subtitle dulu'],
        ['Önce altyazı yükle', 'Load subtitles first', 'Carregue uma legenda primeiro', 'Lade zuerst Untertitel', 'Chargez d’abord des sous-titres', 'Laad eerst ondertiteling', 'Muat subtitle dulu'],
        ['(canlı)', '(converted)', '(convertido)', '(umgewandelt)', '(converti)', '(omgezet)', '(dikonversi)'],
        ['Ses', 'Audio', 'Áudio', 'Audio', 'Audio', 'Audio', 'Audio'],
        ['Diğer ses', 'the other audio track', 'a outra faixa de áudio', 'der anderen Tonspur', 'l’autre piste audio', 'het andere audiospoor', 'trek audio lain'],
        ['Ses ({})', 'Audio ({})', 'Áudio ({})', 'Audio ({})', 'Audio ({})', 'Audio ({})', 'Audio ({})'],
        ['Altyazı ({})', 'Subtitles ({})', 'Legenda ({})', 'Untertitel ({})', 'Sous-titres ({})', 'Ondertiteling ({})', 'Subtitle ({})'],
        ['Altyazı {#} ({})', 'Subtitle {} ({})', 'Legenda {} ({})', 'Untertitel {} ({})', 'Sous-titres {} ({})', 'Ondertitel {} ({})', 'Subtitle {} ({})'],
        ['{} akışına geçiliyor...', 'Switching to {}…', 'Mudando para {}…', 'Wechsle zu {} …', 'Passage à {}…', 'Overschakelen naar {}…', 'Beralih ke {}…'],
        ['{} Aktif ({#} diyalog)', '{} on ({} lines)', '{} ativa ({} falas)', '{} aktiv ({} Zeilen)', '{} activés ({} répliques)', '{} actief ({} regels)', '{} aktif ({} baris)'],
        ['Sistem meşgul', 'Busy, try again in a moment', 'Ocupado, tente de novo em instantes', 'Gerade beschäftigt, versuch es gleich nochmal', 'Occupé, réessayez dans un instant', 'Bezig, probeer het zo opnieuw', 'Sedang sibuk, coba lagi sebentar'],
        ['İlk diyalog aranıyor...', 'Looking for the first line of dialogue…', 'Procurando a primeira fala…', 'Suche den ersten Dialog …', 'Recherche de la première réplique…', 'Eerste dialoog zoeken…', 'Mencari dialog pertama…'],
        ['Akışın sesi analiz ediliyor (ilk 20 dk)...', 'Analyzing the stream’s audio (first 20 min)…', 'Analisando o áudio da transmissão (primeiros 20 min)…', 'Ton des Streams wird analysiert (erste 20 Min.) …', 'Analyse du son du flux (20 premières minutes)…', 'Audio van de stream analyseren (eerste 20 min)…', 'Menganalisis audio stream (20 menit pertama)…'],
        ['{} parçasıyla deneniyor...', 'Trying {}…', 'Tentando com {}…', 'Versuche es mit {} …', 'Essai avec {}…', 'Proberen met {}…', 'Mencoba dengan {}…'],
        ['Ses analiz edilemedi', 'Couldn’t analyze the audio', 'Não foi possível analisar o áudio', 'Ton konnte nicht analysiert werden', 'Impossible d’analyser le son', 'Audio kon niet worden geanalyseerd', 'Audio tidak bisa dianalisis'],
        ['Altyazı bu sürümle kısım kısım kayıyor, tek kaydırma yetmez. Menüden başka bir altyazı deneyin.', 'These subtitles drift in places against this release, so one shift won’t fix them. Try other subtitles from the menu.', 'A legenda sai de sincronia em trechos desta versão, e um único ajuste não resolve. Tente outra legenda pelo menu.', 'Die Untertitel verschieben sich bei dieser Version abschnittsweise, ein einzelner Versatz reicht nicht. Probier im Menü andere Untertitel.', 'Les sous-titres se décalent par endroits sur cette version, un seul décalage ne suffit pas. Essayez d’autres sous-titres depuis le menu.', 'De ondertiteling verschuift stukje bij beetje bij deze versie; één verschuiving is niet genoeg. Probeer andere ondertiteling via het menu.', 'Subtitle bergeser di beberapa bagian pada rilis ini, satu kali geser tidak cukup. Coba subtitle lain dari menu.'],
        ['Emin değilim, değiştirmedim (G/H ile elle ayarlayın)', 'Not sure, so nothing was changed (adjust by hand with G/H)', 'Sem certeza, então nada foi alterado (ajuste manualmente com G/H)', 'Nicht sicher, daher nichts geändert (mit G/H von Hand anpassen)', 'Pas sûr, rien n’a été modifié (ajustez à la main avec G/H)', 'Niet zeker, dus niets veranderd (pas handmatig aan met G/H)', 'Kurang yakin, jadi tidak diubah (atur manual dengan G/H)'],
        ['FPS farkı düzeltildi (x{}, {}s)', 'Frame rate difference fixed (x{}, {}s)', 'Diferença de FPS corrigida (x{}, {}s)', 'Bildratenunterschied korrigiert (x{}, {} s)', 'Écart de fréquence d’images corrigé (x{}, {} s)', 'Verschil in framerate gecorrigeerd (x{}, {}s)', 'Perbedaan frame rate diperbaiki (x{}, {}s)'],
        ['Sese kilitlendi ({}s)', 'Locked to the audio ({}s)', 'Sincronizada com o áudio ({}s)', 'An den Ton angepasst ({} s)', 'Calé sur le son ({} s)', 'Vastgezet op de audio ({}s)', 'Diselaraskan dengan audio ({}s)'],
        ['Zaten sese uygun', 'Already in sync', 'Já está sincronizada', 'Bereits synchron', 'Déjà synchronisés', 'Al synchroon', 'Sudah sinkron'],
        ['Diyalog bulunamadı', 'No dialogue found', 'Nenhuma fala encontrada', 'Kein Dialog gefunden', 'Aucune réplique trouvée', 'Geen dialoog gevonden', 'Dialog tidak ditemukan'],
        ['Konuşmasız yerler atlanıyor', 'Skipping parts without dialogue', 'Pulando trechos sem diálogo', 'Stellen ohne Dialog werden übersprungen', 'Les passages sans dialogue sont passés', 'Stukken zonder dialoog worden overgeslagen', 'Melewati bagian tanpa dialog'],
        ['Konuşmasız yerleri atlama kapalı', 'No longer skipping parts without dialogue', 'Não vai mais pular trechos sem diálogo', 'Stellen ohne Dialog werden nicht mehr übersprungen', 'Les passages sans dialogue ne sont plus passés', 'Stukken zonder dialoog worden niet meer overgeslagen', 'Bagian tanpa dialog tidak lagi dilewati'],
        ['Konuşma bulundu ({}s)', 'Dialogue found ({}s)', 'Fala encontrada ({}s)', 'Dialog gefunden ({} s)', 'Réplique trouvée ({} s)', 'Dialoog gevonden ({}s)', 'Dialog ditemukan ({}s)'],
        ['Konuşma yok ({}s geçildi)', 'No dialogue (skipped {}s)', 'Sem fala (pulou {}s)', 'Kein Dialog ({} s übersprungen)', 'Pas de dialogue ({} s passées)', 'Geen dialoog ({}s overgeslagen)', 'Tidak ada dialog ({}s dilewati)'],
        ['Son diyalog', 'Last line of dialogue', 'Última fala', 'Letzter Dialog', 'Dernière réplique', 'Laatste dialoog', 'Dialog terakhir'],
        ['Başa dönüldü', 'Back to the start', 'De volta ao início', 'Zurück zum Anfang', 'Retour au début', 'Terug naar het begin', 'Kembali ke awal'],

        // Playback and files
        ['Video oynatılamadı. Dosyayı yeniden açmayı dene.', 'Couldn’t play the video. Try opening the file again.', 'Não foi possível reproduzir o vídeo. Tente abrir o arquivo de novo.', 'Das Video konnte nicht abgespielt werden. Öffne die Datei noch einmal.', 'Impossible de lire la vidéo. Essayez de rouvrir le fichier.', 'De video kon niet worden afgespeeld. Open het bestand opnieuw.', 'Video tidak bisa diputar. Coba buka file-nya lagi.'],
        ['Dosyaya erişilemedi: dosya erişimine izin ver', 'Can’t access the file: allow file access', 'Sem acesso ao arquivo: permita o acesso aos arquivos', 'Kein Zugriff auf die Datei: Erlaube den Dateizugriff', 'Fichier inaccessible : autorisez l’accès aux fichiers', 'Geen toegang tot het bestand: geef bestandstoegang', 'File tidak bisa diakses: izinkan akses file'],
        ['Video formatı/codec desteklenmiyor', 'This video format or codec isn’t supported', 'Formato ou codec de vídeo não suportado', 'Videoformat oder Codec wird nicht unterstützt', 'Format ou codec vidéo non pris en charge', 'Videoformaat of codec wordt niet ondersteund', 'Format atau codec video tidak didukung'],
        ['Görüntü akışı çözülemedi (desteklenmeyen codec)', 'Couldn’t decode the picture (unsupported codec)', 'Não foi possível decodificar a imagem (codec não suportado)', 'Bild konnte nicht dekodiert werden (Codec nicht unterstützt)', 'Impossible de décoder l’image (codec non pris en charge)', 'Beeld kon niet worden gedecodeerd (codec niet ondersteund)', 'Gambar tidak bisa didekode (codec tidak didukung)'],
        ['Yerel dosyalarda sonraki bölüm desteklenmiyor', 'Next episode isn’t supported for local files', 'Próximo episódio não é suportado em arquivos locais', 'Nächste Folge wird bei lokalen Dateien nicht unterstützt', 'Épisode suivant non pris en charge pour les fichiers locaux', 'Volgende aflevering wordt niet ondersteund bij lokale bestanden', 'Episode berikutnya tidak didukung untuk file lokal'],
        ['Sonraki bölüm...', 'Next episode…', 'Próximo episódio…', 'Nächste Folge …', 'Épisode suivant…', 'Volgende aflevering…', 'Episode berikutnya…'],
        ['Sonraki bölüm bulunamadı', 'No next episode found', 'Próximo episódio não encontrado', 'Keine nächste Folge gefunden', 'Épisode suivant introuvable', 'Geen volgende aflevering gevonden', 'Episode berikutnya tidak ditemukan'],
        ['Bu tarayıcı resim içinde resmi desteklemiyor', 'This browser doesn’t support picture-in-picture', 'Este navegador não suporta picture-in-picture', 'Dieser Browser unterstützt kein Bild-im-Bild', 'Ce navigateur ne prend pas en charge l’incrustation vidéo', 'Deze browser ondersteunt geen beeld-in-beeld', 'Browser ini tidak mendukung picture-in-picture'],
        ['İndirme başladı', 'Download started', 'Download iniciado', 'Download gestartet', 'Téléchargement lancé', 'Download gestart', 'Unduhan dimulai'],
        ['Bu videoda %100 üstü kullanılamıyor', 'Volume above 100% isn’t available for this video', 'Volume acima de 100% não está disponível neste vídeo', 'Lautstärke über 100 % ist für dieses Video nicht verfügbar', 'Le volume au-delà de 100 % n’est pas disponible pour cette vidéo', 'Volume boven 100% is niet beschikbaar voor deze video', 'Volume di atas 100% tidak tersedia untuk video ini'],
        ['%{#}', '{}%', '{}%', '{} %', '{} %', '{}%', '{}%'],
        ['Telefonda bu dosya için yeterli boş yer yok', 'Not enough free space on the phone for this file', 'Não há espaço livre suficiente no celular para este arquivo', 'Nicht genug freier Speicher auf dem Handy für diese Datei', 'Pas assez d’espace libre sur le téléphone pour ce fichier', 'Niet genoeg vrije ruimte op de telefoon voor dit bestand', 'Ruang kosong di ponsel tidak cukup untuk file ini'],
        ['Dosya indiriliyor…', 'Getting the file…', 'Obtendo o arquivo…', 'Datei wird geholt …', 'Récupération du fichier…', 'Bestand ophalen…', 'Mengambil file…'],
        ['{} açılamıyor. Video, klasör ya da altyazı bırak', 'Can’t open {}. Drop a video, folder or subtitle file', 'Não é possível abrir {}. Solte um vídeo, uma pasta ou uma legenda', '{} kann nicht geöffnet werden. Zieh ein Video, einen Ordner oder Untertitel hierher', 'Impossible d’ouvrir {}. Déposez une vidéo, un dossier ou des sous-titres', '{} kan niet worden geopend. Sleep een video, map of ondertitel hierheen', '{} tidak bisa dibuka. Tarik video, folder, atau subtitle ke sini'],
        ['Bu dosyanın sesi tarayıcıda çalınamıyor', 'This file’s audio can’t play in the browser', 'O áudio deste arquivo não pode ser reproduzido no navegador', 'Der Ton dieser Datei lässt sich im Browser nicht abspielen', 'Le son de ce fichier ne peut pas être lu dans le navigateur', 'De audio van dit bestand kan niet in de browser worden afgespeeld', 'Audio file ini tidak bisa diputar di browser'],
        ['(AC3/DTS ses: masaüstü uygulamasında açın)', '(AC3/DTS audio: open it in the desktop app)', '(Áudio AC3/DTS: abra no aplicativo para computador)', '(AC3/DTS-Ton: in der Desktop-App öffnen)', '(Son AC3/DTS : ouvrez-le dans l’application de bureau)', '(AC3/DTS-audio: open het in de desktop-app)', '(Audio AC3/DTS: buka di aplikasi desktop)'],
        ['Yüklendi: {}', 'Loaded: {}', 'Carregado: {}', 'Geladen: {}', 'Chargé : {}', 'Geladen: {}', 'Dimuat: {}'],
        ['Tarayıcıdan açıldı: {}', 'Opened from the browser: {}', 'Aberto pelo navegador: {}', 'Aus dem Browser geöffnet: {}', 'Ouvert depuis le navigateur : {}', 'Geopend vanuit de browser: {}', 'Dibuka dari browser: {}'],
        ['Bu videonun görüntüsü bu cihazda çözülemiyor', 'This device can’t decode this video’s picture', 'Este aparelho não consegue decodificar a imagem deste vídeo', 'Dieses Gerät kann das Bild dieses Videos nicht dekodieren', 'Cet appareil ne peut pas décoder l’image de cette vidéo', 'Dit apparaat kan het beeld van deze video niet decoderen', 'Perangkat ini tidak bisa mendekode gambar video ini'],
        ['Canlı çözümleme durdu', 'On-the-fly decoding stopped', 'A decodificação em tempo real parou', 'Live-Dekodierung angehalten', 'Le décodage à la volée s’est arrêté', 'Live decoderen gestopt', 'Dekode langsung berhenti'],
        ['Video canlı dönüştürülüyor...', 'Converting the video on the fly…', 'Convertendo o vídeo em tempo real…', 'Video wird live umgewandelt …', 'Conversion de la vidéo à la volée…', 'Video wordt live omgezet…', 'Mengonversi video secara langsung…'],
        ['Video canlı çözümleniyor...', 'Decoding the video on the fly…', 'Decodificando o vídeo em tempo real…', 'Video wird live dekodiert …', 'Décodage de la vidéo à la volée…', 'Video wordt live gedecodeerd…', 'Mendekode video secara langsung…'],
        ['M3U8 ağ hatası (Erişim reddedildi)', 'M3U8 network error (access denied)', 'Erro de rede M3U8 (acesso negado)', 'M3U8-Netzwerkfehler (Zugriff verweigert)', 'Erreur réseau M3U8 (accès refusé)', 'M3U8-netwerkfout (toegang geweigerd)', 'Galat jaringan M3U8 (akses ditolak)'],
        ['HLS Hatası', 'HLS error', 'Erro de HLS', 'HLS-Fehler', 'Erreur HLS', 'HLS-fout', 'Galat HLS'],

        // Desktop updates (main.js)
        ['Güncelleme var', 'Update available', 'Atualização disponível', 'Update verfügbar', 'Mise à jour disponible', 'Update beschikbaar', 'Pembaruan tersedia'],
        ['EchoPlay {} yayınlandı. Şimdi indirilsin mi?', 'EchoPlay {} is out. Download it now?', 'O EchoPlay {} foi lançado. Baixar agora?', 'EchoPlay {} ist erschienen. Jetzt herunterladen?', 'EchoPlay {} est disponible. Le télécharger maintenant ?', 'EchoPlay {} is uit. Nu downloaden?', 'EchoPlay {} sudah rilis. Unduh sekarang?'],
        ['Kurulu sürüm: {}', 'Installed version: {}', 'Versão instalada: {}', 'Installierte Version: {}', 'Version installée : {}', 'Geïnstalleerde versie: {}', 'Versi terpasang: {}'],
        ['İndir', 'Download', 'Baixar', 'Herunterladen', 'Télécharger', 'Downloaden', 'Unduh'],
        ['Sonra', 'Later', 'Depois', 'Später', 'Plus tard', 'Later', 'Nanti'],
        ['Güncelleme indirilemedi', 'Couldn’t download the update', 'Não foi possível baixar a atualização', 'Update konnte nicht geladen werden', 'Impossible de télécharger la mise à jour', 'Update downloaden mislukt', 'Gagal mengunduh pembaruan'],
        ['Güncelleme indirilemedi.', 'Couldn’t download the update.', 'Não foi possível baixar a atualização.', 'Das Update konnte nicht geladen werden.', 'Impossible de télécharger la mise à jour.', 'Update downloaden mislukt.', 'Gagal mengunduh pembaruan.'],
        ['Güncelleme hazır', 'Update ready', 'Atualização pronta', 'Update bereit', 'Mise à jour prête', 'Update klaar', 'Pembaruan siap'],
        ['EchoPlay {} indirildi. Şimdi yeniden başlatılıp kurulsun mu?', 'EchoPlay {} has been downloaded. Restart and install it now?', 'O EchoPlay {} foi baixado. Reiniciar e instalar agora?', 'EchoPlay {} wurde heruntergeladen. Jetzt neu starten und installieren?', 'EchoPlay {} a été téléchargé. Redémarrer et l’installer maintenant ?', 'EchoPlay {} is gedownload. Nu herstarten en installeren?', 'EchoPlay {} sudah diunduh. Mulai ulang dan pasang sekarang?'],
        ['Sonra derseniz uygulamayı kapattığınızda kurulur.', 'If you choose Later, it installs when you close the app.', 'Se escolher Depois, ela será instalada quando você fechar o app.', 'Wenn du „Später“ wählst, wird es beim Schließen der App installiert.', 'Si vous choisissez Plus tard, elle s’installera à la fermeture de l’application.', 'Kies je Later, dan wordt hij geïnstalleerd zodra je de app sluit.', 'Jika memilih Nanti, pembaruan dipasang saat aplikasi ditutup.'],
        ['Yeniden başlat', 'Restart', 'Reiniciar', 'Neu starten', 'Redémarrer', 'Herstarten', 'Mulai ulang'],

        // Language names (subtitle search languages)
        ['Türkçe', 'Turkish', 'Turco', 'Türkisch', 'Turc', 'Turks', 'Turki'],
        ['İngilizce', 'English', 'Inglês', 'Englisch', 'Anglais', 'Engels', 'Inggris'],
        ['Almanca', 'German', 'Alemão', 'Deutsch', 'Allemand', 'Duits', 'Jerman'],
        ['Fransızca', 'French', 'Francês', 'Französisch', 'Français', 'Frans', 'Prancis'],
        ['İspanyolca', 'Spanish', 'Espanhol', 'Spanisch', 'Espagnol', 'Spaans', 'Spanyol'],
        ['İtalyanca', 'Italian', 'Italiano', 'Italienisch', 'Italien', 'Italiaans', 'Italia'],
        ['Portekizce', 'Portuguese', 'Português (Portugal)', 'Portugiesisch', 'Portugais', 'Portugees', 'Portugis'],
        ['Portekizce (Brezilya)', 'Portuguese (Brazil)', 'Português (Brasil)', 'Portugiesisch (Brasilien)', 'Portugais (Brésil)', 'Portugees (Brazilië)', 'Portugis (Brasil)'],
        ['Rusça', 'Russian', 'Russo', 'Russisch', 'Russe', 'Russisch', 'Rusia'],
        ['Arapça', 'Arabic', 'Árabe', 'Arabisch', 'Arabe', 'Arabisch', 'Arab'],
        ['Felemenkçe', 'Dutch', 'Holandês', 'Niederländisch', 'Néerlandais', 'Nederlands', 'Belanda'],
        ['Lehçe', 'Polish', 'Polonês', 'Polnisch', 'Polonais', 'Pools', 'Polandia'],
        ['Yunanca', 'Greek', 'Grego', 'Griechisch', 'Grec', 'Grieks', 'Yunani'],
        ['İsveççe', 'Swedish', 'Sueco', 'Schwedisch', 'Suédois', 'Zweeds', 'Swedia'],
        ['Japonca', 'Japanese', 'Japonês', 'Japanisch', 'Japonais', 'Japans', 'Jepang'],
        ['Korece', 'Korean', 'Coreano', 'Koreanisch', 'Coréen', 'Koreaans', 'Korea'],
        ['Çince', 'Chinese', 'Chinês', 'Chinesisch', 'Chinois', 'Chinees', 'Mandarin'],
        ['Endonezce', 'Indonesian', 'Indonésio', 'Indonesisch', 'Indonésien', 'Indonesisch', 'Indonesia'],
        ['Hintçe', 'Hindi', 'Hindi', 'Hindi', 'Hindi', 'Hindi', 'Hindi'],
        ['Urduca', 'Urdu', 'Urdu', 'Urdu', 'Ourdou', 'Urdu', 'Urdu'],
        ['Bengalce', 'Bengali', 'Bengali', 'Bengalisch', 'Bengali', 'Bengaals', 'Bengali'],

        // Fragments inside longer messages (search results list, result toasts)
        ['~({#} diyalog)', '({} lines)', '({} falas)', '({} Zeilen)', '({} répliques)', '({} regels)', '({} baris)'],
        ['~(ASS, {#} Diyalog)', '(ASS, {} lines)', '(ASS, {} falas)', '(ASS, {} Zeilen)', '(ASS, {} répliques)', '(ASS, {} regels)', '(ASS, {} baris)'],
        ['~· Sese uyum %{#}', '· audio match {}%', '· combina {}% com o áudio', '· {} % Tonübereinstimmung', '· correspondance audio {} %', '· {}% audiomatch', '· cocok audio {}%'],
        ['~· {#}s senkronlandı', '· shifted {}s', '· ajustada {}s', '· um {} s verschoben', '· décalés de {} s', '· {}s verschoven', '· digeser {}s'],
        ['~· sese göre senkronlanıyor…', '· syncing to the audio…', '· sincronizando com o áudio…', '· wird an den Ton angepasst …', '· synchronisation avec l’audio…', '· wordt op het geluid afgestemd…', '· menyelaraskan dengan audio…'],
        ['~· önbellek', '· cached', '· do cache', '· aus dem Cache', '· en cache', '· uit cache', '· dari cache'],
        ['~: bu bölümün sesine uymuyor', ': doesn’t match this episode’s audio', ': não combina com o áudio deste episódio', ': passt nicht zum Ton dieser Folge', ' : ne correspond pas au son de cet épisode', ': past niet bij de audio van deze aflevering', ': tidak cocok dengan audio episode ini'],
        ['~: sese uyuyor', ': matches the audio', ': combina com o áudio', ': passt zum Ton', ' : correspond au son', ': past bij de audio', ': cocok dengan audio'],
        ['~✓dosya', '✓file', '✓arquivo', '✓Datei', '✓fichier', '✓bestand', '✓file'],
        ['~✓ses', '✓audio', '✓áudio', '✓Ton', '✓son', '✓audio', '✓audio'],
        ['~✗ses', '✗audio', '✗áudio', '✗Ton', '✗son', '✗audio', '✗audio']
    ];

    const CODES = LANGS.map(l => l[0]);
    const exact = new Map(), patterns = [], fragments = [];
    // {} -> any text, {#} -> a number (with sign, decimals or a clock time)
    const TOKEN = /(\{[#*]?\})/;
    const compile = (s, anchored) => new RegExp((anchored ? '^' : '') + s.split(TOKEN).map(p =>
        p === '{}' || p === '{*}' ? '(.+?)' : p === '{#}' ? '([+\\-−]?[\\d.,:]+)' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + (anchored ? '$' : ''), anchored ? '' : 'g');
    // Which captures are phrases to translate ({*}), in order
    const kinds = (s) => s.split(TOKEN).filter(p => TOKEN.test(p)).map(p => p === '{*}');
    for (const row of ROWS) {
        const key = row[0][0] === '~' ? row[0].slice(1) : row[0];
        if (key !== row[0]) fragments.push({ re: compile(key, false), row, kinds: kinds(key) });
        else if (TOKEN.test(key)) patterns.push({ re: compile(key, true), row, kinds: kinds(key) });
        else exact.set(key, row);
    }

    function fill(tpl, caps, kind, lang) {
        let i = 0;
        return tpl.replace(/\{l?\}/g, (tok) => {
            const c = caps[i] || '', r = kind[i++] && exact.get(c), t = r ? r[CODES.indexOf(lang)] : null;
            return tok === '{l}' && t !== null ? t.toLowerCase() : (t === null ? c : t);
        });
    }
    // Turkish text -> the language's text, or null when it has no translation
    function translate(s, lang) {
        if (lang === 'tr' || !s) return null;
        const col = CODES.indexOf(lang);
        if (col < 1) return null;
        const row = exact.get(s);
        if (row) return row[col];
        for (const p of patterns) { const m = s.match(p.re); if (m) return fill(p.row[col], m.slice(1), p.kinds, lang); }
        // A keyboard hint after the label: "Ekran görüntüsü (S)"
        const h = s.match(/^(.*\S) \(([^()]{1,12})\)$/);
        if (h) { const b = translate(h[1], lang); if (b !== null) return `${b} (${translate(h[2], lang) || h[2]})`; }
        let out = s, hit = false;
        for (const f of fragments) out = out.replace(f.re, (...a) => { hit = true; return fill(f.row[col], a.slice(1, -2), f.kinds, lang); });
        return hit ? out : null;
    }

    if (typeof document === 'undefined') {   // main process: update dialogs
        module.exports = { LANGS, ROWS, translate, t: (s, lang) => translate(s, lang) ?? s };
        return;
    }

    function detect() {
        const n = (navigator.language || '').toLowerCase();
        if (n.startsWith('pt')) return 'pb';
        if (n.startsWith('ms')) return 'id';
        return CODES.includes(n.slice(0, 2)) ? n.slice(0, 2) : 'en';
    }
    let lang;
    try {
        const raw = localStorage.getItem('echoplay:settings'), saved = raw ? JSON.parse(raw) : null;
        // Someone who used the app before languages existed keeps Turkish; a new install follows the system
        lang = saved && CODES.includes(saved.uiLang) ? saved.uiLang : saved ? 'tr' : detect();
    } catch (e) { lang = detect(); }

    const LETTER = /[A-Za-zÀ-ɏ]/;
    // Text that is a name, not interface: file and episode titles (the top bar's title is translated: it shows
    // "Video yükleniyor..." before a file is open)
    const SKIP = 'script, style, textarea, .history-item .name, .resume-info h2, #playlistItems .name, [data-no-i18n]';
    const ATTRS = ['title', 'aria-label', 'placeholder'];
    const texts = new WeakMap(), attrs = new WeakMap();   // node -> { orig: Turkish, shown: what the page has }

    function swap(text) {
        const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
        const t = LETTER.test(m[2]) ? translate(m[2], lang) : null;
        return t === null ? text : m[1] + t + m[3];
    }
    function doText(node) {
        const p = node.parentElement;
        if (!p || p.closest(SKIP)) return;
        const v = node.nodeValue;
        let s = texts.get(node);
        if (!s || s.shown !== v) texts.set(node, s = { orig: v, shown: v });   // the code wrote new Turkish text
        const t = swap(s.orig);
        s.shown = t;
        if (t !== v) node.nodeValue = t;
    }
    function doAttr(el, name) {
        const v = el.getAttribute(name);
        if (v === null || el.closest(SKIP)) return;
        let m = attrs.get(el);
        if (!m) attrs.set(el, m = {});
        let s = m[name];
        if (!s || s.shown !== v) m[name] = s = { orig: v, shown: v };
        const t = swap(s.orig);
        s.shown = t;
        if (t !== v) el.setAttribute(name, t);
    }
    function walk(rootNode) {
        if (rootNode.nodeType === 3) { doText(rootNode); return; }
        if (rootNode.nodeType !== 1 && rootNode.nodeType !== 9) return;
        const w = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) doText(n);
        if (rootNode.nodeType === 1) for (const a of ATTRS) if (rootNode.hasAttribute(a)) doAttr(rootNode, a);
        for (const el of rootNode.querySelectorAll('[title], [aria-label], [placeholder]')) for (const a of ATTRS) if (el.hasAttribute(a)) doAttr(el, a);
    }
    new MutationObserver((muts) => {
        for (const m of muts) {
            if (m.type === 'characterData') doText(m.target);
            else if (m.type === 'attributes') doAttr(m.target, m.attributeName);
            else for (const n of m.addedNodes) walk(n);
        }
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

    function setLang(code) {
        if (!CODES.includes(code)) return;
        lang = code;
        document.documentElement.lang = code === 'pb' ? 'pt-BR' : code;
        walk(document.documentElement);
        window.dispatchEvent(new CustomEvent('echoplay:lang', { detail: code }));
    }
    document.documentElement.lang = lang === 'pb' ? 'pt-BR' : lang;
    root.I18n = { LANGS, get lang() { return lang; }, setLang, t: (s) => translate(s, lang) ?? s };
})(typeof window !== 'undefined' ? window : globalThis);
