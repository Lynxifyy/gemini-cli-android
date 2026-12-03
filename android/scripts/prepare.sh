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

# nodejs-mobile's V8 lacks Unicode property escapes and the ES2024 `v` flag.
# Rewrite them in the generated bundle before packaging.
echo "[prepare] normalizing regexes for nodejs-mobile"
node "$ROOT/scripts/normalize_bundle_regex.mjs" "$ASSETS/bundle"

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
