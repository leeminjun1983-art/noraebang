#!/usr/bin/env bash
# Run by .github/workflows/android.yml once the emulator is up.
set -u
gradle --no-daemon assembleDebug assembleDebugAndroidTest || exit 1
adb install -r -g app/build/outputs/apk/debug/app-x86_64-debug.apk || exit 1
adb install -r -g "$(ls app/build/outputs/apk/androidTest/debug/*.apk | head -1)" || exit 1
phone() { timeout 20 adb "$@"; }
phone logcat -c
phone shell cmd media_session volume --stream 3 --set 15
if [ "$TESTS" = room ]; then
  (cd ../.. && timeout 280 pnpm exec playwright test -c playwright.android.config.ts)
  failed=$?
  phone logcat -d > logcat.txt
  grep 'TRIAL ' logcat.txt
  [ $failed = 0 ] || grep -E 'TestRunner|AndroidRuntime|webrtc|CONSOLE|DEBUG' logcat.txt | tail -80
  mkdir -p pictures
  phone pull /sdcard/Android/data/app.noraebang.trial/files/. pictures/
  exit $failed
fi
timeout 60 parecord -d room.monitor --rate=48000 --channels=1 --format=s16le --raw /tmp/room.raw &
(sleep 9; pactl list short sink-inputs; pactl list short source-outputs; pactl list sink-inputs | grep -E 'Volume|Mute|Corked') &
# One by one and with a limit: a test that hangs is named, and its log is kept.
failed=0
# The site last: its drawing is the heaviest for the emulator.
for name in $TESTS; do
  timeout 120 adb shell am instrument -w -e class app.noraebang.trial.TrialTest#$name app.noraebang.trial.test/androidx.test.runner.AndroidJUnitRunner | tee instrument.txt
  if grep -q '^OK (' instrument.txt; then echo "passed: $name"; continue; fi
  echo "FAILED: $name"
  failed=1
  phone logcat -d | grep -E 'noraebang|TestRunner|AndroidRuntime|boe|AAudio|webrtc|chromium|DEBUG' | tail -60
  phone logcat -d | grep -E ' F |lowmemory|lmkd|signal [0-9]|has died|ANR' | tail -60
  phone shell am force-stop app.noraebang.trial
done
python3 -c "
import array
room = array.array('h', open('/tmp/room.raw', 'rb').read())
print('host heard per second:', [max(map(abs, room[i:i + 48000])) for i in range(0, len(room), 48000)])"
phone logcat -d > logcat.txt
grep 'TRIAL ' logcat.txt
mkdir -p pictures
phone pull /sdcard/Android/data/app.noraebang.trial/files/. pictures/
exit $failed
