#!/usr/bin/env bash
# Run by .github/workflows/android.yml once the emulator is up.
set -u
gradle --no-daemon assembleDebug assembleDebugAndroidTest || exit 1
adb install -r -g app/build/outputs/apk/debug/app-x86_64-debug.apk || exit 1
adb install -r -g "$(ls app/build/outputs/apk/androidTest/debug/*.apk | head -1)" || exit 1
adb logcat -c
# One by one and with a limit: a test that hangs is named, and its log is kept.
failed=0
for name in theFastMicrophoneOpensAndListens theMicrophoneReachesTheTvWithoutTheBrowser theKaraokeSiteOpensInTheApp; do
  timeout 150 adb shell am instrument -w -e class app.noraebang.trial.TrialTest#$name app.noraebang.trial.test/androidx.test.runner.AndroidJUnitRunner | tee instrument.txt
  if grep -q '^OK (' instrument.txt; then echo "passed: $name"; continue; fi
  echo "FAILED: $name"
  failed=1
  adb shell 'kill -3 $(pidof app.noraebang.trial)' || true
  sleep 2
  adb logcat -d | grep -vE ' (chatty|gralloc|EGL)' | grep -E 'noraebang|TestRunner|AndroidRuntime|Oboe|oboe|AAudio|webrtc|chromium|DEBUG' | tail -150
  adb shell am force-stop app.noraebang.trial
done
adb logcat -d > logcat.txt
mkdir -p pictures
adb pull /sdcard/Android/data/app.noraebang.trial/files/. pictures/ || true
exit $failed
