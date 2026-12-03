#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ANDROID_DIR="$ROOT/android"
ASSETS="$ANDROID_DIR/app/src/main/assets/nodejs-project"
ABIS="${ANDROID_ABI_LIST:-arm64-v8a armeabi-v7a x86_64}"
NODE_VERSION="v18.20.4"
ZIP="$ANDROID_DIR/.cache/nodejs-mobile-$NODE_VERSION-android.zip"
URL="https://github.com/nodejs-mobile/nodejs-mobile/releases/download/$NODE_VERSION/nodejs-mobile-$NODE_VERSION-android.zip"

if [ ! -x "$ROOT/node_modules/.bin/esbuild" ]; then
  echo "error: run 'npm ci' at the repository root before building the Android app" >&2
  exit 1
fi

echo "[prepare] bundling Gemini CLI for nodejs-mobile (Node 18)"
(
  cd "$ROOT"
  GEMINI_ANDROID_COMPAT=true node esbuild.config.js
  node scripts/copy_bundle_assets.js
)

echo "[prepare] copying bundle into Android assets"
rm -rf "$ASSETS/bundle"
mkdir -p "$ASSETS/bundle"
cp -R "$ROOT/bundle/." "$ASSETS/bundle/"
printf '{"type":"module"}\n' > "$ASSETS/bundle/package.json"

# nodejs-mobile's V8 build predates the Unicode "ASCII" property and the ES2024
# `v` regex flag. The bundled Chrome DevTools MCP and string-width copies use both,
# so normalize them to Node 18-compatible equivalents before packaging.
echo "[prepare] normalizing regexes for nodejs-mobile"
python3 - "$ASSETS/bundle" <<'PY'
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
replacements = {
    r"\P{ASCII}": r"\u{80}-\u{10FFFF}",
    r"/^(?:\p{Default_Ignorable_Code_Point}|\p{Control}|\p{Mark}|\p{Surrogate})+$/v":
        r"/^(?:\p{Default_Ignorable_Code_Point}|\p{Control}|\p{Mark}|\p{Surrogate})+$/u",
    r"/^[\p{Default_Ignorable_Code_Point}\p{Control}\p{Format}\p{Mark}\p{Surrogate}]+/v":
        r"/^[\p{Default_Ignorable_Code_Point}\p{Control}\p{Format}\p{Mark}\p{Surrogate}]+/u",
    r"/^\p{RGI_Emoji}$/v":
        r"/^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\p{Emoji_Modifier}|\uFE0F|\u200D(?:\p{Extended_Pictographic}|\p{Regional_Indicator})|\p{Regional_Indicator}|[\u{E0020}-\u{E007F}]|\u20E3)*|[\d#*]\uFE0F?\u20E3)$/u",
}
for path in root.rglob("*"):
    if path.suffix not in {".js", ".mjs"}:
        continue
    text = path.read_text(encoding="utf-8", errors="surrogateescape")
    changed = 0
    for old, new in replacements.items():
        count = text.count(old)
        if count:
            text = text.replace(old, new)
            changed += count
    if changed:
        path.write_text(text, encoding="utf-8", errors="surrogateescape")
        print(f"[prepare] normalized {changed} pattern(s) in {path.relative_to(root)}")
PY

if [ ! -f "$ZIP" ]; then
  echo "[prepare] downloading nodejs-mobile $NODE_VERSION"
  mkdir -p "$ANDROID_DIR/.cache"
  curl -fL --retry 3 -o "$ZIP.tmp" "$URL"
  mv "$ZIP.tmp" "$ZIP"
fi

echo "[prepare] extracting libnode for: $ABIS"
rm -rf "$ANDROID_DIR/app/libnode"
mkdir -p "$ANDROID_DIR/app/libnode"
python3 - "$ZIP" "$ANDROID_DIR/app/libnode" $ABIS <<'PY'
import os
import sys
import zipfile

zip_path, out, *abis = sys.argv[1:]
with zipfile.ZipFile(zip_path) as archive:
    for name in archive.namelist():
        if name.startswith('include/node/'):
            archive.extract(name, out)
        for abi in abis:
            if name == f'bin/{abi}/libnode.so':
                target = os.path.join(out, 'bin', abi, 'libnode.so')
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with archive.open(name) as source, open(target, 'wb') as dest:
                    dest.write(source.read())
                print(f'[prepare] libnode {abi}: {os.path.getsize(target) // (1024 * 1024)} MiB')
PY

echo "[prepare] done"
