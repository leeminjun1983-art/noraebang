#!/usr/bin/env bash
# Run by .github/workflows/android.yml once the emulator is up.
set -u
gradle --no-daemon assembleDebug assembleDebugAndroidTest || exit 1
adb install -r -g app/build/outputs/apk/debug/app-x86_64-debug.apk || exit 1
adb install -r -g "$(ls app/build/outputs/apk/androidTest/debug/*.apk | head -1)" || exit 1
adb logcat -c
adb shell am instrument -w app.noraebang.trial.test/androidx.test.runner.AndroidJUnitRunner | tee instrument.txt
adb logcat -d > logcat.txt
mkdir -p pictures
adb pull /sdcard/Android/data/app.noraebang.trial/files/. pictures/ || true
grep -q '^OK (' instrument.txt
