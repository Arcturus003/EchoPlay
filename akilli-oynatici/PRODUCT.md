# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(Electron desktop app on Windows; the same renderer also ships as a web build on Netlify and as the player page of a Chrome extension.)

## Users

The developer and the people around them. They watch anime and series, mostly Turkish-subtitled, from local folders of episodes (Downloads), and sometimes streams opened through the Chrome extension.

## Product Purpose

A personal video player that removes the chores around watching: it picks the file's own subtitles and syncs them to the audio, remembers where each episode and each folder was left, skips openings and endings, and plays files Chromium can't (MKV with AC3/DTS, HEVC, AV1) through ffmpeg. Success: open a folder, keep watching, never fiddle.

## Positioning

Built around how one person actually watches series: folder-as-season resume that ignores episodes opened by mistake, embedded-subtitle pick plus audio-based sync, OP/ED skip from chapters, AniSkip or audio fingerprints, and a mini player that keeps subtitles.

## Operating Context

- Main scene: full-screen, cinema-style watching; attention is on the video.
- Sessions start from the start screen (recent folders and videos) or by double-clicking a file.
- Media keys and headphones control playback (Windows media overlay).
- Interface language is Turkish.

## Capabilities and Constraints

- Plain HTML/CSS/JS renderer (`index.html`, `js/*.js`), no framework or bundler; the same files are copied to `web-build/` and the extension by `scripts/vendor.js`.
- Icons: Phosphor (vendored). Works offline; no remote fonts or assets at runtime.
- While a video plays, the interface must stay out of the way (controls auto-hide).
- Electron 44, Windows title bar overlay; mini player is the window itself, always on top.

## Brand Commitments

- Name: EchoPlay. Icon: `icon.png` (existing).
- Voice: warm, plain Turkish; short; no jokes, no emoji.

## Evidence on Hand

No testimonials, user counts or press. Do not invent any.

## Product Principles

1. The video comes first: personality lives in the moments around playback, never on top of it.
2. Remember for the user: resume, subtitles, language, skips should just happen.
3. Speak like a friend sitting next to you: short, warm, Turkish.
4. Every motion has a job: it shows where something went or what happens next.
