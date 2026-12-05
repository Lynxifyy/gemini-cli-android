# Gemini CLI for Android

A native Android app that runs the real Gemini CLI on the device. The CLI runs
on [nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile) (Node.js 18),
and the UI is a native Jetpack Compose Material 3 app. No desktop, server, or
ADB session is needed after installation.

## Features

- Native Jetpack Compose Material 3 chat UI with streaming responses and a
  first-run setup wizard for model and tool approval.
- Chat and Task modes: Task mode runs the CLI with tools enabled and a
  task-completion prompt.
- Model picker with the real Gemini CLI models (`auto`, Gemini 3.5 Flash, Gemini
  3.1 Pro, Gemini 3.5 Flash Lite, Gemma 4) and a custom model ID field.
- Local saved chats with search, resume, delete, export, and a save-history
  toggle.
- File import through the Android document picker; imported files are placed in
  the CLI workspace and referenced with `@filename` in the composer.
- Google sign-in with optional Google Drive app-data chat backup, and GitHub
  sign-in with repository workspace download/push tools.
- Live task and question cards for agent tools, plus in-app file previews and a
  built-in terminal backed by a native `rustterm` helper.
- Repository workspace support with `github tree/read/write/push` commands.
- Copy, share, and regenerate actions on responses.
- Settings for the API key, model, tool approval, theme, and motion. Settings
  are saved in `SharedPreferences`.
- On-device Node.js 18 runtime (`libnode.so`) for `arm64-v8a`, `armeabi-v7a`,
  and `x86_64`.
- Dark, edge-to-edge UI with safe-area padding.

## How it works

```
MainActivity (Java)
  -> starts NodeRunner on a background thread
  -> node::Start() in libgemini_node.so (JNI)
  -> nodejs-project/main.js
       - installs Node 18 compatibility shims
       - serves a token-gated /chat SSE endpoint on 127.0.0.1
  -> chat-worker.js
       - runs one headless Gemini CLI turn with stream-json output
  -> ChatClient (Kotlin)
       - streams events into the Compose UI
```

The HTTP server binds to loopback only. `/chat` and `/tool/*` require a random
token that is generated per launch. The native terminal uses the token-gated
`/tool/shell` endpoint.

## Build

Requirements:

- JDK 21
- Android SDK platform 35 and build-tools 35.0.0
- Android NDK 27.0.12077973
- CMake 3.22.1
- Node.js 22+ and npm on the build machine

From the repository root:

```bash
npm ci
bash android/scripts/prepare.sh
cd android
./gradlew :app:assembleDebug
```

The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`. The debug
build uses the application id `dev.geminicli.android.debug` and can be installed
next to a release build.

The prepare script bundles the CLI, copies it into the app assets, and downloads
the official nodejs-mobile v18.20.4 archive. The archive is cached in
`android/.cache/`.

## Release build

Create `android/keystore.properties` (ignored by git):

```properties
storeFile=/absolute/path/to/release.jks
storePassword=...
keyAlias=...
keyPassword=...
```

Then run:

```bash
cd android
./gradlew :app:assembleRelease
```

Alternatively, set `GEMINI_ANDROID_KEYSTORE`, `GEMINI_ANDROID_STORE_PASSWORD`,
`GEMINI_ANDROID_KEY_ALIAS`, and `GEMINI_ANDROID_KEY_PASSWORD` in the
environment. Without a keystore the release build is unsigned.

## First run

1. Open the app. The setup wizard asks you to sign in (optional), choose a
   default model, and choose a tool approval mode.
2. Tap **Settings > API key** and paste a Gemini API key from
   [Google AI Studio](https://aistudio.google.com/apikey).
3. Pick a model. The default is `auto`, which lets the CLI choose. You can also
   enter a custom model ID.
4. Save. The new key and model are used for the next turn.

The key is stored only on the device in the app's private `SharedPreferences`.
It is excluded from Android backup and device transfer. The backend server is
bound to `127.0.0.1` and protected by a per-launch token.

## Workspace

The CLI starts in the app's private `files/workspace` directory. Use the **+**
button in the composer, **Import file** in the menu, or **Workspace files** in
Settings to copy a document or source file there. The imported name is added to
the prompt as `@filename`, so the CLI reads it. Android scoped storage prevents
the app from reading arbitrary folders without a user grant.

## Limitations

- The app bundles Node.js 18 because that is the current nodejs-mobile release.
  Some npm packages that require Node 20+ will not run inside the CLI's shell
  tool.
- `git`, `ripgrep`, and common Unix utilities are not part of Android. The CLI
  falls back to its built-in grep tool when `rg` is missing. Git commands
  require a separate Git binary.
- The release APK includes `arm64-v8a`, `armeabi-v7a`, and `x86_64`. Devices
  with 16 KB page sizes need a libnode build with 16 KB alignment.
- Running the CLI itself does not need root. The app cannot modify system files.

## Troubleshooting

- **"Could not reach the CLI backend"**: open **Settings** and confirm the API
  key and model, then retry. The error text in the response includes the CLI
  message.
- **Model not found**: the Gemini API deprecates models over time. Pick a
  current model in Settings.
- **Build cannot find libnode**: run `bash android/scripts/prepare.sh` before
  Gradle, and make sure `android/app/libnode/bin/<abi>/libnode.so` exists.
- **Gradle cannot find the SDK**: create `android/local.properties` with
  `sdk.dir=/path/to/Android/Sdk`.
