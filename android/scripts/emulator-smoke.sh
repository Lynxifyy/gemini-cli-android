#!/usr/bin/env bash
set -euo pipefail

APK=android/app/build/outputs/apk/debug/app-debug.apk
COMPONENT=dev.geminicli.android.debug/dev.geminicli.android.MainActivity

adb wait-for-device
for _ in $(seq 1 30); do
  if adb shell pm list packages >/dev/null 2>&1; then
    break
  fi
  sleep 5
done

installed=0
for _ in $(seq 1 5); do
  if adb install --no-streaming -r "$APK"; then
    installed=1
    break
  fi
  sleep 15
  adb wait-for-device || true
done
if [ "$installed" != "1" ]; then
  echo "Could not install the debug APK" >&2
  exit 1
fi

# The first-run wizard is covered by JVM UI tests; mark setup complete so this
# smoke test exercises the chat home and runtime directly.
adb shell run-as dev.geminicli.android.debug mkdir -p shared_prefs || true
printf '%s' '<?xml version="1.0" encoding="utf-8" standalone="yes" ?><map><boolean name="setupComplete" value="true" /></map>' | adb shell run-as dev.geminicli.android.debug tee shared_prefs/gemini_settings.xml >/dev/null || true

adb shell settings put global hide_error_dialogs 1 || true
adb shell settings put global window_animation_scale 0 || true
adb shell settings put global transition_animation_scale 0 || true
adb shell settings put global animator_duration_scale 0 || true
adb shell wm dismiss-keyguard || true
for _ in $(seq 1 5); do
  if adb shell am start -W -n "$COMPONENT"; then
    break
  fi
  sleep 10
done

rm -f ui.xml
for _ in $(seq 1 24); do
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/ui.xml ui.xml >/dev/null 2>&1 || true
  if grep -q 'text="Chat"' ui.xml 2>/dev/null && grep -q 'text="Gemini"' ui.xml 2>/dev/null; then
    break
  fi
  if grep -q "isn't responding" ui.xml 2>/dev/null; then
    adb shell input tap 540 1059 || true
  fi
  sleep 5
done

adb exec-out screencap -p > screenshot.png || true
adb logcat -d > logcat.txt || true

if ! grep -q 'text="Chat"' ui.xml 2>/dev/null || ! grep -q 'text="Gemini"' ui.xml 2>/dev/null; then
  echo "The Compose chat home did not render" >&2
  cat ui.xml || true
  exit 1
fi
if grep -q "FATAL EXCEPTION" logcat.txt; then
  echo "FATAL EXCEPTION in logcat" >&2
  grep -A20 "FATAL EXCEPTION" logcat.txt || true
  exit 1
fi
# The app installs BusyBox and GNU make into its private files directory.
# Run them through run-as to verify the native binaries and their libraries.
cat > tool-smoke.sh <<'TOOL_EOF'
cd /data/user/0/dev.geminicli.android.debug/files/tools/bin || exit 1
export LD_LIBRARY_PATH=../lib
export PATH="$PWD:/system/bin:/system/xbin"
export GEMINI_TOOLS_BIN="$PWD"
export GEMINI_JSZIP="$PWD/jszip.min.js"
export TMPDIR=/data/user/0/dev.geminicli.android.debug/files/gemini/.gemini/tmp/workspace
./busybox --list >/dev/null || exit 1
test "$(./busybox awk "BEGIN{print 6*7}")" = "42" || exit 1
./make --version | head -1 || exit 1
test -x ./rustterm || exit 1
./rustterm --command 'echo rustterm-ok' --cwd "$PWD" --timeout 10 | grep -q 'rustterm-ok' || exit 1
CONFIG=/data/user/0/dev.geminicli.android.debug/files/nodejs-project/config.json
export GEMINI_NODE_PORT="$(sed -n 's/.*"port":\([0-9][0-9]*\).*/\1/p' "$CONFIG" | head -1)"
export GEMINI_NODE_TOKEN="$(sed -n 's/.*"token":"\([^"]*\)".*/\1/p' "$CONFIG" | head -1)"
test -n "$GEMINI_NODE_PORT" || exit 1
test -n "$GEMINI_NODE_TOKEN" || exit 1
for _ in $(seq 1 40); do
  if [ "$(./node -e 'console.log(42)' 2>/dev/null)" = "42" ]; then
    break
  fi
  sleep 3
done
test "$(./node -e 'console.log(6*7)')" = "42" || exit 1
echo zip-smoke > zip-input.txt
./zip -r zip-out.zip zip-input.txt || exit 1
./unzip -l zip-out.zip | grep -q zip-input.txt || exit 1
rm -f zip-input.txt zip-out.zip
export GEMINI_CODEINTEL_ROOT="$PWD/../codeintel"
printf 'local x = 1\nfuncton foo(a)\n  if a = 1 then\n    retrun a\n  end\n' > bad.luau
./diagnose_code --json bad.luau > bad.json || true
grep -q 'luau-typo' bad.json || exit 1
grep -q 'luau-assignment-in-condition' bad.json || exit 1
printf 'local function foo(a: number): number\n  return a + 1\nend\n' > good.luau
./diagnose_code good.luau || exit 1
./ast_query --mode definitions good.luau | grep -q foo || exit 1
./gen_asset_pipeline --name smoke_icon --kind circle --out . || exit 1
test -s smoke_icon.svg || exit 1
test -s smoke_icon.xml || exit 1
rm -f bad.luau good.luau bad.json smoke_icon.svg smoke_icon.xml
./geminix doctor
TOOL_EOF
adb shell run-as dev.geminicli.android.debug /system/bin/sh -s < tool-smoke.sh > tool-smoke.txt 2>&1 || {
  echo "Bundled shell tools failed" >&2
  cat tool-smoke.txt >&2
  exit 1
}
echo "Emulator smoke passed"
