# EchoPlay Android - phone checklist (Task 3.1)

Device: Redmi Note 11 Pro (2201116TG), Android, arm64. Test files only in `/sdcard/Movies/EchoTest`.
Date: 2026-12-09. Result: pass / FIXED (failed, fixed and re-checked) / not tested.

| Step | Expected | Result |
|---|---|---|
| AC3 5.1 + 3 embedded SRT | plays, English sub active, 0 dropped | pass |
| HEVC 10-bit + EAC3 | plays, 0 dropped | pass |
| AV1 + Opus | plays, 0 dropped | pass |
| VP9 + AC3 (video copied since 2026-12-28) | retest | was: plays, transcoded with the `h264_metadata` bsf |
| DTS + AAC, switch to 2nd audio track | switch works | pass (codec badge keeps showing the 1st track, also on desktop) |
| Turkish folder name, spaces, `[...]` file name | opens | pass |
| Embedded ASS with font (JASSUB) | renders, 0 dropped | FIXED: `/tmp` missing, assetUrl CORS, relative wasm URL |
| Opening skip (audio fingerprint) | OP found, button skips | FIXED: chromaprint added to the Android ffmpeg; E01-E03 found in ~4 s |
| Folder remove cross | visible on touch, asks first | FIXED: always visible, app-styled confirm, back closes it |
| Start screen scroll | stage stays put | FIXED: `.stage` fixed |
| Screenshot | PNG in `Pictures/EchoPlay` | FIXED: was saved to `Pictures/EchoPlay/EchoPlay` |
| Seek thumbnails | generated | pass (3.8 s for a 2 min episode) |
| Auto subtitle search + audio sync | Turkish sub found and synced | pass (Wyzie TR, 94% match, -6.2 s) |
| Night mode | toggles, toast | pass |
| Picture enhancement, zoom | canvas on, object-fit changes | pass (0/120 dropped with "Güçlü") |
| Equalizer | applies without warning | pass |
| Audio delay +0.1 / 0 | toast, keeps playing | pass |
| RF1: all-files access denied | access button shown; opening a saved episode fails cleanly | FIXED: Node crashed (unhandled EACCES on the file stream); message said "codec" |
| RF4: SD card / raw paths | opens | not tested (no SD card in the test phone) |
| RF5: long episode A/V | offset stays put | pass (gate run: -0.08 s at 0/600/1300 s) |
