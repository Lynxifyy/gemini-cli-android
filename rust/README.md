# Rustbucket local tools

Rustbucket runs on three local layers:

- `rustbucket/` — the Rust CLI and native brain. It scans the workspace, finds
  symbols, plans changes, reviews risks, generates templates, and reads imported
  Agent Skills. It has no network code.
- `rustbucket-cpp/` — the C++ brain used for fast search, diffs, and Android
  native checks.
- `rustbucket-py/` — a small companion CLI for HTTPS skill imports and a
  fallback search when the Rust binary is not installed.

The Android app ships the Rust and C++ binaries under
`android/app/src/main/assets/tools/<abi>/`.

## Build

```sh
# Host CLI
cargo build --manifest-path rust/rustbucket/Cargo.toml --release

# Android binaries (requires the NDK)
NDK=$ANDROID_HOME/ndk/27.2.12479018/toolchains/llvm/prebuilt/linux-x86_64/bin \
  sh rust/build-android.sh
```

## Use

```sh
rustbucket brain --task "review this workspace" --workspace .
rustbucket skills --workspace .
rustbucket skill --name code-review --workspace .
rustbucket brain --task "review this change" --workspace . --json
```

The Python companion handles skill downloads:

```sh
python3 rust/rustbucket-py/rustbucket.py skill-import \
  --url https://raw.githubusercontent.com/OpenHands/extensions/main/skills/code-review/SKILL.md \
  --workspace .
python3 rust/rustbucket-py/rustbucket.py skills --workspace .
python3 rust/rustbucket-py/rustbucket.py ask --task "explain this workspace" --workspace .
```

Skill imports accept only HTTPS URLs on `raw.githubusercontent.com` or
`gist.githubusercontent.com`. Redirects are checked against the same allowlist.

## Conversation tests

The Android conversation layer has host-side regression tests:

```sh
node --test rust/rustbucket-js/conversation.test.cjs
```
