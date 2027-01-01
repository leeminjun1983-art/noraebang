#!/usr/bin/env bash
# Run by .github/workflows/android.yml once the emulator is up.
set -u
gradle --no-daemon assembleDebug assembleDebugAndroidTest || exit 1
adb install -r -g app/build/outputs/apk/debug/app-x86_64-debug.apk || exit 1
adb install -r -g "$(ls app/build/outputs/apk/androidTest/debug/*.apk | head -1)" || exit 1
phone() { timeout 20 adb "$@"; }
phone logcat -c
# One by one and with a limit: a test that hangs is named, and its log is kept.
failed=0
# The site last: its drawing is the heaviest for the emulator.
for name in theFastMicrophoneOpensAndListens theMicrophoneReachesTheTvWithoutTheBrowser theKaraokeSiteOpensInTheApp; do
  timeout 120 adb shell am instrument -w -e class app.noraebang.trial.TrialTest#$name app.noraebang.trial.test/androidx.test.runner.AndroidJUnitRunner | tee instrument.txt
  if grep -q '^OK (' instrument.txt; then echo "passed: $name"; continue; fi
  echo "FAILED: $name"
  failed=1
  phone logcat -d | grep -E 'noraebang|TestRunner|AndroidRuntime|boe|AAudio|webrtc|chromium|DEBUG' | tail -120
  phone shell am force-stop app.noraebang.trial
done
phone logcat -d > logcat.txt
grep 'TRIAL ' logcat.txt
mkdir -p pictures
phone pull /sdcard/Android/data/app.noraebang.trial/files/. pictures/
exit $failed
