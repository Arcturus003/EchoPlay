---
name: EchoPlay
description: A personal video player that behaves like a cinema auditorium; house lights up before the film, down to black when it plays.
colors:
  house-black: "#0e0b0a"
  seat-shadow: "#1d1715"
  seat-shadow-raised: "#2a211e"
  velvet: "#5c1d22"
  velvet-lifted: "#7a2a30"
  bulb-amber: "#f2b544"
  bulb-amber-hover: "#f7c565"
  bulb-ink: "#1a1008"
  usher-crimson: "#c8434c"
  usher-crimson-hover: "#d6575f"
  usher-crimson-fill: "#a8323b"
  usher-crimson-fill-hover: "#922a32"
  usher-crimson-text: "#ff8a8f"
  screen-white: "#f4efe6"
  program-beige: "#c9bcab"
  aisle-taupe: "#a08f7d"
  line: "rgba(244, 239, 230, 0.09)"
  line-strong: "rgba(244, 239, 230, 0.18)"
  surface-overlay: "rgba(24, 19, 17, 0.97)"
typography:
  display:
    fontFamily: "Big Shoulders Display, Bahnschrift, sans-serif"
    fontSize: "84px"
    fontWeight: 800
    lineHeight: 0.85
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Big Shoulders Display, Bahnschrift, sans-serif"
    fontSize: "26px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.02em"
  title:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 600
  body:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
  label:
    fontFamily: "Big Shoulders Display, Bahnschrift, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    letterSpacing: "0.14em"
  counter:
    fontFamily: "Big Shoulders Display, Bahnschrift, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    letterSpacing: "0.04em"
    fontFeature: "tnum"
rounded:
  tick: "2px"
  badge: "5px"
  sm: "7px"
  button: "10px"
  md: "12px"
  panel: "14px"
  card: "16px"
spacing:
  tick-gap: "3px"
  row-gap: "8px"
  shelf-gap: "14px"
  section-gap: "34px"
  item-padding: "16px 18px"
  card-padding: "26px 30px"
components:
  button-go:
    backgroundColor: "{colors.bulb-amber}"
    textColor: "{colors.bulb-ink}"
    rounded: "{rounded.button}"
    height: "44px"
    padding: "0 22px"
  button-go-hover:
    backgroundColor: "{colors.bulb-amber-hover}"
  button-secondary:
    backgroundColor: "{colors.seat-shadow}"
    textColor: "{colors.screen-white}"
    rounded: "{rounded.button}"
    height: "44px"
    padding: "0 22px"
  button-secondary-hover:
    backgroundColor: "{colors.seat-shadow-raised}"
  button-sm:
    rounded: "8px"
    height: "36px"
    padding: "0 16px"
  resume-card:
    backgroundColor: "{colors.seat-shadow}"
    rounded: "{rounded.card}"
  resume-code:
    backgroundColor: "{colors.velvet}"
    textColor: "{colors.screen-white}"
    typography: "{typography.display}"
    width: "260px"
    padding: "{spacing.card-padding}"
  folder-card:
    backgroundColor: "{colors.seat-shadow}"
    textColor: "{colors.screen-white}"
    rounded: "{rounded.md}"
    padding: "{spacing.item-padding}"
  folder-card-hover:
    backgroundColor: "{colors.seat-shadow-raised}"
  season-badge:
    backgroundColor: "{colors.velvet}"
    textColor: "{colors.screen-white}"
    typography: "{typography.label}"
    rounded: "{rounded.badge}"
    padding: "4px 9px"
  end-card:
    backgroundColor: "{colors.surface-overlay}"
    textColor: "{colors.screen-white}"
    rounded: "{rounded.panel}"
    padding: "20px 22px"
    width: "380px"
  menu-item-active:
    backgroundColor: "rgba(200, 67, 76, 0.18)"
    textColor: "{colors.usher-crimson-text}"
    rounded: "{rounded.sm}"
  text-input:
    backgroundColor: "{colors.seat-shadow}"
    textColor: "{colors.screen-white}"
    rounded: "{rounded.sm}"
    padding: "7px 10px"
---

# Design System: EchoPlay

## Overview

**Creative North Star: "Salon Işıkları" (the house lights)**

EchoPlay is the auditorium, not a media library. Before the film the house lights are up: the start screen is a warm, lit room with a soft amber ceiling glow, a row of nine small lamps, and one large card that says where you left off. When playback starts the lights go down: the lamps go out one by one and the room fades to black. During playback the interface is a thin, auto-hiding layer on pure black; the video is never decorated.

The world is built from three cinema materials. Warm near-black (house-black) is the room. Velvet seat red marks what has been watched and what is finished. Bulb amber is the light that shows the way forward, and it appears only on that path. Text is screen white on warm grounds, never a cool gray. Density is low on the start screen (one centered 1040px column) and minimal during playback.

Personality lives in the moments around playback: the start screen, the next-episode card, the season-complete card, the resume slide of the seek bar. It never sits on top of the picture.

**Key Characteristics:**
- Warm near-black grounds with amber and velvet radial glows on the start screen; pure black behind video.
- Bulb amber reserved for the forward path (Devam et, Sıradakini oynat, Şimdi oynat, skip ring, next-episode tick, resume and auto-next fill bars).
- Velvet red for watched episodes, the season-complete badge and card, and the continue card's episode-code panel.
- Condensed display face (Big Shoulders Display) for episode codes, counters and section labels; Segoe UI Variable for everything else.
- An episode strip of ticks, one per episode, on folder cards and the end card.
- Motion that shows where something went: lamps out in sequence, the seek bar sliding to the resume point, the changed digit of the counter rolling up.

## Colors

A warm, low-key cinema palette: velvet and amber lit against warm black, with crimson kept for player controls and selection.

### Primary
- **Bulb Amber** (bulb-amber): the forward path and nothing else. Fills the go button, the resume progress along the continue card's bottom edge, the next episode's tick, the auto-next fill bar, the skip-segment ring, and the nine lamps. Text on it is Bulb Ink (bulb-ink), never white. Hover lightens to bulb-amber-hover.

### Secondary
- **Velvet** (velvet): the seat red. Ground of the season-complete badge, the gradient of the continue card's code panel (`linear-gradient(160deg, rgba(92,29,34,0.85), rgba(42,18,20,0.9))`), the season-complete end card's gradient, and the bottom radial glow of the start screen.
- **Velvet Lifted** (velvet-lifted): watched ticks on card grounds, where plain velvet would sink into seat-shadow.

### Tertiary
- **Usher Crimson** (usher-crimson): player chrome accent. The seek bar fill, the big play button, top-bar button hover, the drag-over outline, the input caret and focus border. Filled crimson behind white text uses usher-crimson-fill (6.4:1); crimson as text on dark uses usher-crimson-text, which is also the focus ring. Selected menu items use a 18% crimson wash.

### Neutral
- **House Black** (house-black): the start screen ground under its glows, and the framed title bar. Behind the video the ground is pure `#000`.
- **Seat Shadow** (seat-shadow): card and secondary-button ground, input fill, segmented control track.
- **Seat Shadow Raised** (seat-shadow-raised): hover ground for cards, menu items, secondary buttons; scrollbar thumb.
- **Surface Overlay** (surface-overlay): menus, the volume popup, the end card, the skip button.
- **Screen White** (screen-white): primary text. **Program Beige** (program-beige): secondary text, counters, section labels. **Aisle Taupe** (aisle-taupe): tertiary text, hints, placeholders.
- **Line / Line Strong**: warm-white hairlines at 9% and 18% for card borders, dividers and secondary-button borders. Empty ticks and empty tracks use the same warm white at 8 to 12%.

### Named Rules
**The Bulb Rule.** Amber marks only the way forward: continue, play next, skip, and progress toward the next thing. A control that goes back, cancels, configures or decorates is never amber.

**The Velvet Rule.** Velvet means watched or finished. It never marks an action.

**The Warm Neutral Rule.** Every neutral is warm (hue of the house-black family or screen white at low alpha). Cool grays and blue-black overlays are off-world.

## Typography

**Display Font:** Big Shoulders Display (self-hosted variable woff2 in `vendor/fonts`, latin and latin-ext subsets, weights 100 to 900), falling back to Bahnschrift.
**Body Font:** Segoe UI Variable Text (with Segoe UI, system-ui).

**Character:** A tall, condensed marquee face for numbers and short labels, like the letters on a cinema board, against a quiet Windows UI sans that carries the reading.

### Hierarchy
- **Display** (800, 84px, line-height 0.85, tabular): the episode code on the continue card ("B07"). Drops to 56px under 860px wide.
- **Headline** (700, 26px, line-height 1): end card headings ("Sıradaki bölüm · B08", "Sezon tamamlandı"); 18px in the mini player. The empty start screen's invitation uses the same face at 34px/1.05.
- **Title** (Segoe 600, 24px): the series name on the continue card; folder and video names on cards at 15px/600.
- **Body** (Segoe 400, 14px to 14.5px): time left, end card subtitles, hints. Meta lines on cards at 12.5px in aisle-taupe, tabular figures.
- **Label** (700, 17px to 18px, letter-spacing 0.14em, uppercase): section headings ("Klasörler", "Son videolar"), the season line under the episode code, the season-complete badge (0.1em).
- **Counter** (700, 18px, 0.04em, tabular): "6/13 izlendi"; the watched number is 800 in screen white.

### Named Rules
**The Marquee Rule.** Big Shoulders Display carries only codes, counts, section headings and end-card headings. Names, sentences and controls stay in Segoe UI Variable.

**The Tabular Rule.** Every time, count and episode code uses tabular figures, so digits never shift when they change.

## Layout

The start screen is one centered column (`width: min(1040px, 100%)`), top-aligned when there is history, with 34px between blocks: the lamps row, the continue card, the "Klasörler" shelf, the "Son videolar" shelf, then the quiet file and folder buttons and the drop hint. Its bottom padding (110px) keeps everything clear of the controls bar.

Shelves are a 3-column grid with 14px gaps; 2 columns under 860px, 1 column under 520px. The continue card is a two-column grid (260px code panel, flexible info); under 860px it stacks, and the code becomes a 56px inline line on the card ground.

During playback the controls are a bottom gradient bar (padding 44px 22px 16px) and a top bar, both auto-hiding. Under 600px the seek bar takes its own row and menus become a bottom sheet. Floating cards (end card, skip button) sit bottom-right, about 100px above the bottom edge.

The mini player is the window itself: only play, seek, volume and back; when idle, only a 2px progress line remains on the bottom edge.

## Elevation & Depth

Depth comes from light, not stacking. The start screen is lit by two radial glows on house-black (amber `rgba(242,181,68,0.17)` from above, velvet `rgba(92,29,34,0.55)` from below). Surfaces are flat at rest and separated by warm hairlines; shadows are soft, dark and ambient, used only on the one hero card and on overlays that float over video.

### Shadow Vocabulary
- **Overlay** (`box-shadow: 0 14px 36px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.4)`): menus, volume popup, end card, skip button.
- **Hero card** (`box-shadow: 0 18px 40px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.35)`): the continue card only.
- **Lamp glow** (`box-shadow: 0 0 12px 3px rgba(242,181,68,0.45)`): the nine lamps; removed when the lights go down.

### Named Rules
**The House Lights Rule.** The start screen is lit; playback is dark. Glows belong to the start screen and the lamps. Nothing glows over the video.

## Shapes

Soft rectangles throughout. Radius grows with the size and importance of the surface: 2px ticks, 5px badge, 7px inputs and menu items, 10px buttons, 12px folder cards, 14px end card, 16px continue card. Round shapes are reserved for the big play button, icon control buttons, lamps and the seek thumb. Progress lines are thin (4px, 2px when idle in the mini player) and run full-bleed along a card's bottom edge.

## Components

### Buttons
- **Shape:** gently rounded (10px; 8px for the small size), 44px tall with 22px side padding; small size 36px with 16px; mini player 32px.
- **Go:** bulb amber with bulb ink text, filled Phosphor play icon. Only for continue or play next.
- **Secondary:** seat-shadow ground, screen white text, line-strong border. Restart, cancel, close, file and folder pickers.
- **Hover / Active:** ground steps one shade (amber lightens, seat-shadow to raised); press scales to 0.97 over 150ms.
- **Focus:** 2px usher-crimson-text outline, 2px offset.

### Continue Card (signature)
The one card that says where you left off. Velvet code panel (episode code in Display, season in Label) on the left; series name, "watched · minutes left", a go button and a secondary restart button on the right; amber progress along the bottom edge. With no episode number the panel shows a film-slate icon.

### Folder Card with Episode Strip (signature)
Seat-shadow card (12px, 16px 18px padding, hairline border). Name, a taupe meta line, then a strip of ticks (6px tall, 3px gaps): velvet-lifted for watched, amber for the next episode, empty warm white for the rest. Over 60 episodes the strip becomes a single velvet bar. Under it either the counter ("6/13 izlendi", only the changed digit rolls up over 500ms) or the velvet "Sezon tamamlandı" badge.

### End Card
Bottom-right overlay (max 380px, 14px radius, surface-overlay, overlay shadow), entering with a 14px rise over 450ms. Next episode: headline with the code, title, an amber fill bar that runs for 5s before auto-play, then "Şimdi oynat" (go, small) and "İptal" (secondary, small). Season complete: velvet gradient ground, all ticks shown in warm white at 55%, and only "Kapat".

### Menus and Inputs
Overlay surface, 12px radius, 8px body padding. Items are 7px-rounded rows in program-beige, raising to seat-shadow-raised on hover; the active item takes the crimson wash with crimson text. Tabs underline in crimson. Text inputs are seat-shadow with a line-strong border that turns crimson on focus.

### Lights Down (motion)
Opening a video dims the start screen: each lamp fades to 8% with a 35ms stagger, then the screen fades out over 450ms after a 300ms delay and is removed at 760ms. Resuming slides the seek bar from 0 to the saved position over 800ms. All of it is skipped under reduced motion.

## Do's and Don'ts

### Do:
- **Do** keep amber for the forward path only (go button, resume and auto-next bars, next-episode tick, skip ring, lamps).
- **Do** use velvet for watched and finished states, lifted to #7a2a30 on card grounds.
- **Do** set codes and counts in Big Shoulders Display with tabular figures; set names and sentences in Segoe UI Variable.
- **Do** keep the start screen to one continue card plus quiet shelves in a centered 1040px column.
- **Do** keep every neutral warm: house-black family grounds and screen white at low alpha for lines and empty tracks.
- **Do** make motion explain a change (lamps out before playback, bar slides to the resume point, one digit rolls), and drop it under reduced motion.

### Don't:
- **Don't** put amber on back, cancel, close, settings or decorative elements.
- **Don't** build poster grids or rows of thumbnails; the start screen is a room, not a library.
- **Don't** decorate the video or glow anything over it; playback chrome auto-hides.
- **Don't** add a label or eyebrow above the continue card or above headings.
- **Don't** fetch fonts or assets at runtime; fonts are self-hosted in `vendor/fonts`.
