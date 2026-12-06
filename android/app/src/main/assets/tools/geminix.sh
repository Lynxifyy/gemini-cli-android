#!/system/bin/sh
# Gemini CLI Android diagnostic shell.
# Runs with the app's PATH, TMPDIR and bundled BusyBox already installed.

BIN="${GEMINI_TOOLS_BIN:-/data/data/dev.geminicli.android/files/tools/bin}"
TMP="${GEMINI_TMPDIR:-${TMPDIR:-/data/data/dev.geminicli.android/files/gemini/.gemini/tmp/workspace}}"
PATH="$BIN:/system/bin:/system/xbin:/vendor/bin:/product/bin"
export PATH TMPDIR TMP TEMP

usage() {
  cat <<'EOF'
geminix - Android/Gemini diagnostics

  geminix doctor            Check TMPDIR, PATH and tool availability
  geminix env               Print shell environment
  geminix logs [lines]      Dump recent logcat (default 300 lines)
  geminix crash             Dump the crash log buffer
  geminix anr               Show recent ANR events
  geminix mem [PKG]         Show memory info (default this app)
  geminix battery           Show battery and power diagnostics
  geminix activity          Show activity/task state
  geminix gfx [PKG]         Show frame timing statistics
  geminix apk FILE          List APK entries and manifest strings
  geminix unzip FILE [DIR]  Extract a zip archive
  geminix tar FILE [DIR]    Extract a tar archive
  geminix net               Show interfaces, routes and a connectivity probe
  geminix ps                Show running processes
  geminix props             Show Android system properties
  geminix disk              Show filesystem usage
  geminix node [args]       Run JavaScript with the embedded Node runtime
  geminix json [FILE]       Pretty-print JSON from FILE or stdin
  geminix sha FILE          Print SHA-256 and file size
  geminix shell             Start an interactive /system/bin/sh
EOF
}

doctor() {
  echo "geminix doctor"
  echo "TMPDIR=$TMPDIR"
  if [ -d "$TMPDIR" ] && [ -w "$TMPDIR" ]; then
    echo "tmp: ok ($TMPDIR)"
  else
    echo "tmp: NOT WRITABLE ($TMPDIR)"
  fi
  echo "PATH=$PATH"
  for cmd in sh busybox unzip zip mkzip tar gzip grep sed awk find make node rustterm rustbucket python3 git cmake ninja clang logcat dumpsys pm am getprop diagnose_code ast_query incremental_verify auto_bisect fuzz_harness term_mux render_ui_snapshot inspect_layout_hierarchy gen_asset_pipeline tasklist ask_question game create_file github; do
    found="$(command -v "$cmd" 2>/dev/null || true)"
    if [ -n "$found" ]; then
      echo "ok      $cmd -> $found"
    else
      echo "missing $cmd"
    fi
  done
}

case "$1" in
  doctor) doctor ;;
  env) env | sort ;;
  logs) shift; exec logcat -d -t "${1:-300}" -v threadtime ;;
  crash) exec logcat -d -b crash -v threadtime ;;
  anr)
    logcat -d -b events -v threadtime | grep -E 'am_anr|am_crash|am_proc_died' | tail -80
    ;;
  mem)
    shift
    pkg="${1:-${GEMINI_PACKAGE:-dev.geminicli.android}}"
    dumpsys meminfo "$pkg" 2>&1 | head -120
    ;;
  battery) dumpsys battery 2>&1 | head -80 ;;
  activity) dumpsys activity activities 2>&1 | head -160 ;;
  gfx)
    shift
    pkg="${1:-${GEMINI_PACKAGE:-dev.geminicli.android}}"
    dumpsys gfxinfo "$pkg" 2>&1 | head -120
    ;;
  apk)
    shift
    [ -n "$1" ] || { echo "usage: geminix apk FILE" >&2; exit 2; }
    echo "== entries =="
    unzip -l "$1" | head -120
    echo "== AndroidManifest strings =="
    unzip -p "$1" AndroidManifest.xml 2>/dev/null | strings | head -120
    echo "== dex strings =="
    for dex in classes.dex classes2.dex classes3.dex; do
      if unzip -l "$1" 2>/dev/null | grep -q " $dex$"; then
        echo "-- $dex"
        unzip -p "$1" "$dex" | strings | grep -E 'dev\.geminicli|android\.|Exception|Error' | head -40
      fi
    done
    ;;
  unzip)
    shift
    [ -n "$1" ] || { echo "usage: geminix unzip FILE [DIR]" >&2; exit 2; }
    file="$1"; shift
    if [ -n "$1" ]; then
      unzip -o "$file" -d "$1"
    else
      unzip -o "$file"
    fi
    ;;
  tar)
    shift
    [ -n "$1" ] || { echo "usage: geminix tar FILE [DIR]" >&2; exit 2; }
    file="$1"; shift
    if [ -n "$1" ]; then
      tar -xf "$file" -C "$1"
    else
      tar -xf "$file"
    fi
    ;;
  net)
    echo "== interfaces =="
    ip addr 2>/dev/null || ifconfig 2>/dev/null
    echo "== routes =="
    ip route 2>/dev/null || route -n 2>/dev/null
    echo "== sockets =="
    netstat -tun 2>/dev/null | head -80
    echo "== probe =="
    ping -c 1 -W 3 8.8.8.8 2>&1 | head -10
    ;;
  ps) ps -A 2>/dev/null || ps -ef 2>/dev/null || ps ;;
  props) getprop | sort ;;
  disk) df -h 2>/dev/null || df ;;
  node) shift; exec "$BIN/node" "$@" ;;
  json)
    shift
    if [ -n "$1" ]; then
      exec "$BIN/node" -e "const fs=require('node:fs');console.log(JSON.stringify(JSON.parse(fs.readFileSync('$(pwd)/$1','utf8')),null,2))"
    else
      exec "$BIN/node" -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify(JSON.parse(s),null,2)))"
    fi
    ;;
  sha)
    shift
    [ -n "$1" ] || { echo "usage: geminix sha FILE" >&2; exit 2; }
    sha256sum "$1"
    wc -c "$1"
    ;;
  shell) exec /system/bin/sh -i ;;
  ""|-h|--help|help) usage ;;
  *) echo "geminix: unknown command '$1'" >&2; usage; exit 2 ;;
esac
