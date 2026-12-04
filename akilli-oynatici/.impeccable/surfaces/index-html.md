---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["js/features.js","js/player-main.js"]
---

# Surface: EchoPlay player (index.html)

Mode: Operate. Scope: start screen (continue card, folder cards), next-episode card, resume slide, mini player, season-complete card. The video itself is never decorated.

## Direction contract

THESIS: The app is the auditorium, not a media library. Before the film the house lights are up (warm, lit start screen with one continue card); when playback starts the lights go down to black. Refuses the category default of poster grids and rows of thumbnails.

OWN-WORLD: Warm near-black ground (#0e0b0a) with a soft amber ceiling glow; velvet seat red (#5c1d22, #7a2a30 on cards) for watched episodes, the season-complete badge and the continue card's code panel; crimson (#c8434c) only for the seek bar and selection; bulb amber (#f2b544) reserved only for the path forward (Devam et, next episode, skip); screen white (#f4efe6) text. Bahnschrift (Windows system font, offline) condensed for episode codes and counters; Segoe UI Variable for body. Thirteen-tick episode strip on folder cards.

STORY: The viewer sees where they left off, how far the season is, and continues with one click; watching feels like the lights dimming in a cinema.

FIRST VIEWPORT: Row of nine small lamps under the title bar; centered 1040px column; one large continue card: a 260px velvet code panel on the left (B07 at 84px display, "1. sezon" under it; adapted from the sketch's 420px thumbnail band because the app has no frame thumbnails on the start screen), right side the series title, time left, amber Devam et + ghost Baştan başlat, amber progress along the card's bottom edge. Below, "Klasörler" with 3-column folder cards (one tick per episode, velvet for watched, amber for the next; "6/13 izlendi", or a velvet "Sezon tamamlandı" badge), then "Son videolar"; quiet file/folder buttons and the drop hint at the bottom. No eyebrow label above the card (craft-floor ban).

FORM: Salon Işıkları, position 3 on the ordered list; seed:40adf3c1d6f07ce1. Raises: amber only for the forward path; only the changed digit of X/13 moves; history clear isolated by space.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
