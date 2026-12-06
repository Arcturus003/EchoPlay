---
name: EchoPlay
description: A personal video player that behaves like a cinema auditorium; house lights up before the film, down to black when it plays.
colors:
  house-black: "#0e0b0a"
  seat-shadow: "#1d1715"
  seat-shadow-raised: "#2a211e"
  velvet: "#5c1d22"
  velvet-lifted: "#b23a3f"
  bulb-amber: "#f2b544"
  bulb-amber-hover: "#f7c565"
  bulb-ink: "#1a1008"
  usher-crimson: "#e05252"
  usher-crimson-hover: "#e86a6a"
  usher-crimson-fill: "#a1242a"
  usher-crimson-fill-hover: "#b82d33"
  usher-crimson-text: "#f4efe6"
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
    fontFamily: "Bodoni Moda, Georgia, serif"
    fontSize: "32px"
    fontWeight: 500
    lineHeight: 1.15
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
    backgroundColor: "rgba(161, 36, 42, 0.85)"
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

EchoPlay is the auditorium, not a media library. Before the film the house lights are up: the start screen is a stage under a velvet valance, two film-set lights hung in its top corners aimed at the stage floor, and one large card that says where you left off. When playback starts the lights go down: the set lights go out one after the other and the room fades to black. During playback the interface is a thin, auto-hiding layer on pure black; the video is never decorated.

The world is built from three cinema materials. Warm near-black (house-black) is the room. Velvet seat red marks what has been watched and what is finished. Bulb amber is the light that shows the way forward, and it appears only on that path. Text is screen white on warm grounds, never a cool gray. Density is low on the start screen (one centered 1040px column) and minimal during playback.

Personality lives in the moments around playback: the start screen, the next-episode card, the season-complete card, the resume slide of the seek bar. It never sits on top of the picture.

**Key Characteristics:**
- The start screen is the auditorium: velvet curtain folds at both edges under a scalloped valance, two set lights behind it crossing their beams on the stage floor, velvet seats glowing up from below. Pure black behind video.
- Bulb amber reserved for the forward path (Devam et, Sıradakini oynat, Şimdi oynat, skip ring, next-episode tick, resume and auto-next fill bars).
- Velvet red for watched episodes, the season-complete badge and card, and the continue card's episode-code panel.
- Condensed display face (Big Shoulders Display) for episode codes, counters and section labels; Segoe UI Variable for everything else.
- An episode strip of ticks, one per episode, on folder cards and the end card.
- Motion that shows where something went: set lights out in sequence, the seek bar sliding to the resume point, the changed digit of the counter rolling up.

## Colors

A warm, low-key cinema palette: velvet and amber lit against warm black, with crimson kept for player controls and selection.

### Primary
- **Bulb Amber** (bulb-amber): the forward path and nothing else. Fills the go button, the resume progress along the continue card's bottom edge, the next episode's tick, the auto-next fill bar, and the skip-segment ring. Text on it is Bulb Ink (bulb-ink), never white. Hover lightens to bulb-amber-hover.

### Secondary
- **Velvet** (velvet): the seat red. Ground of the season-complete badge, the flat ground of the continue card's code panel (`#4a1b1f`, one solid colour, no fade), the season-complete end card's flat ground (`rgba(74,27,31,0.97)`), the curtain folds at the start screen's edges and the floor glow below them.
- **Velvet Lifted** (velvet-lifted): watched ticks on card grounds, where plain velvet would sink into seat-shadow.

### Tertiary
- **Usher Crimson** (usher-crimson): selection and configuration, a clear red with no blue in it (the owner asked for it livelier than velvet, and never pink). Selected menu rows use a crimson wash (usher-crimson-soft, rgba(161,36,42,0.85)) with warm-white bold text; filled selections (segmented control, primary buttons, the search button, text selection) use usher-crimson-fill #a1242a behind white text (7.6:1), lifting to #b82d33. Borders, tab underlines, slider tracks, the caret and selected tiles use usher-crimson #e05252 (4.6:1 on seat-shadow). Velvet stays for the curtains, watched ticks and the continue card code panel. usher-crimson-text is warm white and is also the focus ring. The seek and volume bars are amber (--bar), as the way forward.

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
**Name Font:** Bodoni Moda, variable 400 to 900, used at 500 (self-hosted woff2 in `vendor/fonts`, latin and latin-ext; chosen over the condensed Instrument Serif, which read as squeezed), falling back to Georgia. The printed programme: names of series, folders and films on the start screen.
**Body Font:** Segoe UI Variable Text (with Segoe UI, system-ui).

**Character:** A tall, condensed marquee face for numbers and short labels, like the letters on a cinema board, against a quiet Windows UI sans that carries the reading.

### Hierarchy
- **Display** (800, 84px, line-height 0.85, tabular): the episode code on the continue card ("B07"). Drops to 56px under 860px wide.
- **Headline** (700, 26px, line-height 1): end card headings ("Sıradaki bölüm · B08", "Sezon tamamlandı"); 18px in the mini player.
- **Title** (Bodoni Moda 500, 32px/1.15): the series name on the continue card; folder and video names on cards at 19px/1.25. The empty start screen's invitation uses the same face at 40px/1.1 (28px on short windows).
- **Body** (Segoe 400, --fs-md 14px): time left, end card subtitles, hints. Meta lines on cards at --fs-sm 13px in aisle-taupe, tabular figures. Start-screen buttons at --fs-lg 16px, small buttons at --fs-sm.
- **Label** (700, 17px to 18px, letter-spacing 0.14em, uppercase): section headings ("Klasörler"), the season line under the episode code, the season-complete badge (0.1em).
- **Counter** (700, 18px, 0.04em, tabular): "6/13 izlendi"; the watched number is 800 in screen white.
- **Type scale** (Segoe): --fs-2xs 11px, --fs-xs 12px, --fs-sm 13px, --fs-md 14px, --fs-lg 16px. Start-screen text and buttons take these; no in-between sizes.

### Named Rules
**The Marquee Rule.** Big Shoulders Display carries only codes, counts, section headings and end-card headings. Names on the start screen (series, folders, films) and its invitation are set in Bodoni Moda 500, never in bold or caps. Sentences and controls stay in Segoe UI Variable.

**The Tabular Rule.** Every time, count and episode code uses tabular figures, so digits never shift when they change.

## Layout

The start screen is one centered column (`width: min(1040px, 100%)`), top-aligned when there is history, with 34px between blocks: the continue card, the "Klasörler" shelf, then the quiet file and folder buttons and the drop hint. Its top padding (max(132px, 16vh)) clears the valance and the set lights and its bottom padding is 40px; the player bars are hidden while it shows. The empty first-run state is centered: the serif invitation, the drop hint and two secondary buttons, with no icon (the stage is the one ornament).

Shelves are a 3-column grid with 14px gaps; 2 columns under 860px, 1 column under 520px. The continue card is a two-column grid (260px code panel, flexible info); under 860px it stacks, and the code becomes a 56px inline line on the card ground.

During playback the controls are a bottom gradient bar (padding 44px 22px 16px) and a top bar, both auto-hiding. Under 600px the seek bar takes its own row and menus become a bottom sheet. Floating cards (end card, skip button) sit bottom-right, about 100px above the bottom edge.

The mini player is the window itself: only play, seek, volume and back; when idle, only a 2px progress line remains on the bottom edge.

## Elevation & Depth

Depth comes from light, not stacking. The start screen is lit as a stage: two set-light beams reaching toward the stage floor, a velvet floor glow from below (`rgba(92,29,34,0.42)` fading out by 55%), and curtain folds (`--pleats`, a 30px repeating velvet gradient) min(150px, 12vw) wide at both edges, fading into house-black. The washes sit above the curtains so the room light falls on them too. The only radial glows are the set lights' own (curtain spill, lens flare), each tied to a fixture. No floating pools or halos. Surfaces are flat at rest and separated by warm hairlines; shadows are soft, dark and ambient, used only on the one hero card and on overlays that float over video.

### Shadow Vocabulary
- **Overlay** (`box-shadow: 0 14px 36px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.4)`): menus, volume popup, end card, skip button.
- **Hero card** (`box-shadow: 0 18px 40px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.35)`): the continue card only.
- **Set lights** (`.stage`): the start screen's only decor, drawn behind the content (`z-index: -1`) as set dressing, never as a feature.
  - A velvet valance (46px, the curtain's pleats, 120px scallops, gold fringe rim at 55%) runs across the top; the battens hang behind it.
  - In each top corner a side-view Fresnel (SVG symbol `#fx-fresnel`: vented housing, handle, bezel, open barn doors, warm amber lens) hangs from a pipe batten by a clamp and yoke. The rig is drawn at full size and scaled to 70%; the head turns to the target (50% across, 60% down the stage) with `atan2()` in container units, so the aim holds at any window size.
  - The fixtures are knocked back (`brightness(.62) saturate(.6) blur(.35px)`, no drop shadow) so they read as part of the room behind the curtain, not as objects in front of it.
  - Each beam is a conic cone born behind the lens (so it leaves at lens width), faded by a radial mask and held at 60% opacity; a few haze motes drift in it over 14s (still under reduced motion). Each fixture spills warm light onto the pleats beside it.
  - Lights down: beam, flare and spill fade (left fixture first, the right 140ms later) and the lens goes dark before the room fades.

### Named Rules
**The House Lights Rule.** The start screen is lit; playback is dark. Glows belong to the start screen and its set lights. Nothing glows over the video.

## Shapes

Soft rectangles throughout. Radius grows with the size and importance of the surface: 2px ticks, 5px badge, 7px inputs and menu items, 10px buttons, 12px folder cards, 14px end card, 16px continue card. Round shapes are reserved for the big play button, icon control buttons and the seek thumb. Progress lines are thin (4px, 2px when idle in the mini player) and run full-bleed along a card's bottom edge.

## Components

### Buttons
- **Shape:** gently rounded (10px; 8px for the small size), 44px tall with 22px side padding; small size 36px with 16px; mini player 32px.
- **Go:** bulb amber with bulb ink text, filled Phosphor play icon. Only for continue or play next.
- **Secondary:** seat-shadow ground, screen white text, line-strong border. Restart, cancel, close, file and folder pickers.
- **Hover / Active:** ground steps one shade (amber lightens, seat-shadow to raised); press scales to 0.97 over 150ms.
- **Focus:** 2px usher-crimson-text outline, 2px offset.

### Continue Card (signature)
The one card that says where you left off. Velvet code panel (episode code in Display, season in Label) on the left; series name, "watched · minutes left", a go button and a secondary restart button on the right; amber progress along the bottom edge. After the folder's last episode the card says "Sezon tamamlandı, hepsini izledin" with only a secondary "Son bölümü yeniden izle" button: no amber, since there is no way forward. With no episode number the panel shows a film-slate icon. The five most recently played videos (not one per show) sit behind dots under the card, the current dot a 20px amber pill, each dot labelled "B11 · show name" for screen readers; the arrows, dots and Left/Right step through them and the card slot is announced politely. Space or Enter on the start screen presses the card's main button.

### Folder Card with Episode Strip (signature)
Seat-shadow card (12px, 16px 18px padding, hairline border). Name, a taupe meta line, then a strip of ticks (6px tall, 3px gaps): velvet-lifted #b23a3f for watched (3:1 on the card), amber for the next episode, warm white at 16% for the rest. Over 60 episodes the strip becomes a single velvet bar. Under it either the counter ("6/13 izlendi", only the changed digit rolls up over 500ms) or the velvet "Sezon tamamlandı" badge.

### End Card
Bottom-right overlay (max 380px, 14px radius, surface-overlay, overlay shadow), entering with a 14px rise over 450ms. Next episode: headline with the code, title, an amber fill bar that runs for 5s before auto-play, then "Şimdi oynat" (go, small) and "İptal" (secondary, small). Season complete: flat velvet ground, all ticks shown in warm white at 55%, and only "Kapat".

### Menus and Inputs
Overlay surface, 12px radius, 8px body padding. Items are 7px-rounded rows in program-beige, raising to seat-shadow-raised on hover; the active item takes the velvet wash with warm-white bold text. Tabs underline in lifted velvet. Text inputs are seat-shadow with a line-strong border that turns lifted velvet on focus.

### Lights Down (motion)
Opening a video dims the start screen: the left set light goes out, then the right one 140ms later, then the screen fades out over 450ms after a 300ms delay and is removed at 760ms. Resuming slides the seek bar from 0 to the saved position over 800ms. All of it is skipped under reduced motion.

## Do's and Don'ts

### Do:
- **Do** keep amber for the forward path only (go button, resume and auto-next bars, next-episode tick, skip ring).
- **Do** use velvet for watched and finished states, lifted to #b23a3f on card grounds.
- **Do** show a dragged file over the start screen with the drop strip alone (dashed, house white); the crimson full-window overlay is for the player.
- **Do** set codes and counts in Big Shoulders Display with tabular figures; set names and sentences in Segoe UI Variable.
- **Do** keep the start screen to one continue card plus quiet shelves in a centered 1040px column.
- **Do** keep every neutral warm: house-black family grounds and screen white at low alpha for lines and empty tracks.
- **Do** make motion explain a change (set lights out before playback, bar slides to the resume point, one digit rolls), and drop it under reduced motion.

### Don't:
- **Don't** put amber on back, cancel, close, settings or decorative elements.
- **Don't** build poster grids or rows of thumbnails; the start screen is a room, not a library.
- **Don't** decorate the video or glow anything over it; playback chrome auto-hides.
- **Don't** add a label or eyebrow above the continue card or above headings.
- **Don't** fetch fonts or assets at runtime; fonts are self-hosted in `vendor/fonts`.

## AI-Made Tells to Avoid

Defaults nobody chose read as machine-made. Every surface here avoids them:

- **Colour:** one flat colour per surface. No tonal fades inside a panel, no purple or blue gradients, no gradient text, no coloured glows that stand for nothing.
- **Effects:** no frosted glass, and no floating radial hazes. A glow only where a drawn light source casts it.
- **Icons:** each icon names the action, such as a magnifying glass for search or a waveform for sync. No sparkles or magic wands on automatic features, and no emoji, in the UI or in code comments.
- **Copy:** sentence case in Turkish ("Altyazı gizlendi", not "Altyazı Gizlendi"). No exclamation marks in status messages, and no em dashes.
- **Samples:** the subtitle sample sits on the film's current frame (flat #4f4a45 without one), never on a stand-in scenic gradient.

