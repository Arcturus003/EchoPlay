#!/bin/sh
# Task 0.2 step 3 + Task 0.3 step 5 in one run, with the phone on USB (Git Bash on Windows).
# Usage: sh android-build/measure.sh "<path to LoM S01E01 .mkv>"
# Writes android-build/test-media/results.txt (git-ignored, like the copied test media).
set -eu
export MSYS_NO_PATHCONV=1   # Git Bash would turn /sdcard/... and /data/... into Windows paths
cd "$(dirname "$0")/.."
SRC=$1
ADB="$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe"
FFMPEG=bin/ffmpeg.exe; FFPROBE=bin/ffprobe.exe
APK=android/app/build/outputs/apk/debug/app-debug.apk
PKG=com.vega.echoplay
DEV_DIR=/sdcard/Movies/EchoTest
DEV_FILE=$DEV_DIR/Lord.of.Mysteries.S01E01.mkv
WORK=android-build/test-media
OUT=$WORK/results.txt
mkdir -p "$WORK/subs"
: > "$OUT"
log() { echo "$*" | tee -a "$OUT"; }
cdp() { CDP_PORT=9334 node scripts/android-cdp.mjs "$@"; }

"$ADB" get-state >/dev/null || { echo "Phone not connected"; exit 1; }

log "== Task 0.2 step 3: decoders on the phone"
"$ADB" push android/app/src/main/jniLibs/arm64-v8a/libffmpeg.so /data/local/tmp/ffmpeg >/dev/null
"$ADB" shell chmod 755 /data/local/tmp/ffmpeg
log "$("$ADB" shell /data/local/tmp/ffmpeg -hide_banner -decoders | grep -E ' (eac3|ac3|dca) ')"

log "== Test media"
# ASS track 0 and the fonts, extracted on the desktop
[ -s "$WORK/subs/track0.ass" ] || "$FFMPEG" -v error -y -i "$SRC" -map 0:s:0 -c:s copy "$WORK/subs/track0.ass"
(cd "$WORK/subs" && "../../../$FFMPEG" -v error -y -dump_attachment:t "" -i "$SRC" 2>/dev/null || true)
log "fonts: $(ls "$WORK/subs" | grep -ciE '\.(ttf|otf|ttc)$')"
"$ADB" shell mkdir -p "$DEV_DIR/subs"
LOCAL_SIZE=$(stat -c %s "$SRC")
DEV_SIZE=$("$ADB" shell stat -c %s "$DEV_FILE" 2>/dev/null | tr -d '\r' || echo 0)
[ "$LOCAL_SIZE" = "$DEV_SIZE" ] || "$ADB" push "$SRC" "$DEV_FILE"
"$ADB" push "$WORK/subs/." "$DEV_DIR/subs/" >/dev/null

log "== Install and start"
"$ADB" install -r "$APK" >/dev/null
"$ADB" shell appops set $PKG MANAGE_EXTERNAL_STORAGE allow
"$ADB" shell svc power stayon usb
"$ADB" logcat -c
"$ADB" shell am force-stop $PKG
"$ADB" shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
PID=
for i in $(seq 1 30); do PID=$("$ADB" shell pidof $PKG | tr -d '\r'); [ -n "$PID" ] && break; sleep 1; done
"$ADB" forward tcp:9334 localabstract:webview_devtools_remote_"$PID" >/dev/null
sleep 3
# The app's own bridge: waits for Node's 'ready', then asks it for the stream (a:1 = English)
URL=$(cdp eval "(async () => { for (let i = 0; i < 60 && !window.electronAPI; i++) await new Promise(r => setTimeout(r, 500)); return window.electronAPI.getTransmuxStreamUrl('$DEV_FILE', 1, 0, false, 0); })()" | tr -d '"\r')
log "stream: $(echo "$URL" | cut -c1-60)..."
"$ADB" logcat -d | grep "Node ready" | tail -1 | sed 's/.*\[EchoPlay\]/[EchoPlay]/' | tee -a "$OUT"
case "$URL" in http*) ;; *) log "No stream URL from Node: $URL"; exit 1;; esac
PORT=$(echo "$URL" | sed 's#http://127.0.0.1:\([0-9]*\)/.*#\1#')
"$ADB" forward tcp:"$PORT" tcp:"$PORT" >/dev/null

# Desktop reference for this file (2026-12-09): -0.08 s at all three starts (H.264 B-frame delay).
REF=-0.08
log "== A/V start offset of the phone's stream (min audio pts - min video pts; target |offset - ($REF)| < 0.1 s)"
for START in 0 600 1300; do
    U=$(echo "$URL" | sed "s/start=0/start=$START/")
    # the stream has no end and no length: keep its first 30 MB
    curl -s --max-time 60 "$U" | head -c 30000000 > "$WORK/s$START.mp4" || true
    VP=$("$FFPROBE" -v error -select_streams v:0 -show_entries packet=pts_time -read_intervals %+#30 -of csv=p=0 "$WORK/s$START.mp4" | sort -g | head -1)
    AP=$("$FFPROBE" -v error -select_streams a:0 -show_entries packet=pts_time -read_intervals %+#30 -of csv=p=0 "$WORK/s$START.mp4" | sort -g | head -1)
    log "start=$START video=$VP audio=$AP offset=$(awk "BEGIN{print $AP-$VP}") vs_desktop=$(awk "BEGIN{print $AP-$VP-($REF)}")"
done

battery() { "$ADB" shell dumpsys battery | grep -E ' (level|temperature):' | tr -d '\r' | tr -s ' \n' ' '; }
log "== 10 min playback (audio a:1, no subtitles)"
log "before: $(battery)"
FONTS=$(ls "$WORK/subs" | grep -iE '\.(ttf|otf|ttc)$' | node -e "console.log(JSON.stringify(require('fs').readFileSync(0,'utf8').split('\n').filter(Boolean)))")
J=$(printf '{"url":"%s","subsDir":"%s","fonts":%s,"seconds":600,"ass":false}' "$URL" "$DEV_DIR/subs" "$FONTS")
cdp file android-build/measure-page.js "$J" > "$WORK/play.json" &
CDP_PID=$!
for m in 2 5 8; do
    if [ $m = 2 ]; then sleep 120; else sleep 180; fi
    log "minute $m cpu: $("$ADB" shell top -b -n 1 | grep -E "$PKG|libffmpeg" | awk '{print $NF" "$9"%"}' | tr '\n' ' ')"
done
wait $CDP_PID
log "after: $(battery)"
log "page: $(tr -d '\n ' < "$WORK/play.json")"

log "== JASSUB, ASS track 0 + fonts, 60 s"
J=$(printf '{"url":"%s","subsDir":"%s","fonts":%s,"seconds":60,"ass":true}' "$URL" "$DEV_DIR/subs" "$FONTS")
log "page: $(cdp file android-build/measure-page.js "$J" | tr -d '\n ')"

"$ADB" shell svc power stayon false
log "== done"
