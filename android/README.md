# Gemini CLI for Android

A native Android app that runs the real Gemini CLI on the device. The CLI runs
on [nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile) (Node.js 18),
and the UI is an [xterm.js](https://xtermjs.org/) terminal inside a WebView. No
desktop, server, or ADB session is needed after installation.

## Features

- Full Gemini CLI terminal with colours, cursor control, scrolling, and
  interactive prompts.
- On-device Node.js 18 runtime (`libnode.so`) for `arm64-v8a`, `armeabi-v7a`,
  and `x86_64`.
- Android-native pop-up menu: New chat, Commands, Import file, Copy screen,
  Paste, Clear screen, text size, Settings, Restart app, and Exit.
- Extra key bar for Esc, Tab, Shift+Tab, Ctrl+C, arrows, Enter, and `/`.
- Settings screen for the API key, model, approval mode, and terminal font size.
  Settings are saved in `SharedPreferences` and applied on restart.
- System back button closes the menu or settings sheet first, then sends the app
  to the background.
- File import through the Android document picker copies a file into the app
  workspace so the CLI can read it with `@filename`.
- Clipboard integration for copying terminal output and pasting text.
- Dark, edge-to-edge UI with safe-area padding and resize-aware terminal sizing.

## How it works

```
MainActivity (Java)
  -> starts NodeRunner on a background thread
  -> node::Start() in libgemini_node.so (JNI)
  -> nodejs-project/main.js
       - installs Node 18 compatibility shims
       - creates a pseudo-TTY and runs bundle/gemini.js
       - serves the terminal over 127.0.0.1 with HTTP + SSE
  -> WebView loads http://127.0.0.1:<port>/?token=<random>
       - xterm.js renders output
       - keystrokes are POSTed to /input
```

The HTTP server binds to loopback only. Terminal data and control endpoints
require a random token that is generated per launch. Static UI files are public
on loopback so the WebView can load them.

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

1. Open the app.
2. Tap the menu, choose **Settings**, and paste a Gemini API key from
   [Google AI Studio](https://aistudio.google.com/apikey).
3. Pick a model. The default is `gemini-3.5-flash-lite`. If your key uses
   another model, enter it.
4. Save. The app restarts and the CLI starts in the workspace directory.

The key is stored only on the device in the app's private `SharedPreferences`.
It is excluded from Android backup and device transfer. The terminal server is
bound to `127.0.0.1` and protected by a per-launch token.

## Workspace

The CLI starts in the app's private `files/workspace` directory. Use **Import
file** in the menu to copy a document or source file there. The CLI can create
and edit files in that directory. Android scoped storage prevents the app from
reading arbitrary folders without a user grant.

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

- **"Session ended" immediately**: open the menu, choose **Settings**, confirm
  the API key and model, then save. The terminal shows the CLI error above the
  prompt.
- **Model not found**: the Gemini API deprecates models over time. Pick a
  current model in Settings.
- **No keyboard**: tap the terminal or the keyboard button in the top bar.
- **Build cannot find libnode**: run `bash android/scripts/prepare.sh` before
  Gradle, and make sure `android/app/libnode/bin/<abi>/libnode.so` exists.
- **Gradle cannot find the SDK**: create `android/local.properties` with
  `sdk.dir=/path/to/Android/Sdk`.
