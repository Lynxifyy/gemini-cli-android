<p align="center">
  <img src="docs/assets/gemini-cli-android-icon.svg" width="96" height="96" alt="Gemini CLI Android app icon" />
</p>

<h1 align="center">Gemini CLI Android</h1>

<p align="center">
  <strong>The real Gemini CLI, running entirely on your phone.</strong><br/>
  Native Jetpack Compose UI · Node.js 18 on-device · Local-first Rustbucket agent
</p>

<p align="center">
  <img src="docs/assets/gemini-cli-android-banner.svg" alt="Gemini CLI Android banner" />
</p>

<p align="center">
  <a href="https://github.com/Lynxifyy/gemini-cli-android/releases/latest"><img src="https://img.shields.io/github/v/release/Lynxifyy/gemini-cli-android?style=flat-square&label=release" alt="Latest release" /></a>
  <a href="https://github.com/Lynxifyy/gemini-cli-android/actions/workflows/android.yml"><img src="https://img.shields.io/github/actions/workflow/status/Lynxifyy/gemini-cli-android/android.yml?style=flat-square&label=Android%20APK" alt="Android APK workflow" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Lynxifyy/gemini-cli-android?style=flat-square" alt="License" /></a>
  <img src="https://img.shields.io/badge/Android-7.0%2B-3ddc84?style=flat-square&logo=android&logoColor=white" alt="Android 7.0+" />
  <img src="https://img.shields.io/badge/ABIs-arm64--v8a%20%7C%20armeabi--v7a%20%7C%20x86__64-8ab4f8?style=flat-square" alt="Supported ABIs" />
</p>

<p align="center">
  <a href="https://github.com/Lynxifyy/gemini-cli-android/releases/latest"><strong>Download the APK</strong></a>
  ·
  <a href="https://lynxifyy.github.io/gemini-cli-android/">Website</a>
  ·
  <a href="android/README.md">Build guide</a>
  ·
  <a href="android/CHANGELOG.md">Changelog</a>
</p>

---

## What is this?

Gemini CLI Android packages the Gemini CLI agent into a self-contained Android
app. The CLI runs on-device through
[nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile) (Node.js
18.20.4), and the interface is a native Jetpack Compose Material 3 app. No
Termux, laptop, server, or ADB session is required after installation.

The app is built for people who want a real terminal agent in their pocket:
inspect a repository, edit files, run tools, connect GitHub, generate media, and
keep working offline with Rustbucket's local Rust + C++ brain.

> **Fork notice:** this is the Android app fork maintained by
> [Lynxifyy](https://github.com/Lynxifyy). It is not an official Google release.
> The upstream CLI lives at
> [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli).

## Highlights

- **Real agent, not a wrapper.** Chat and Task modes run the actual Gemini CLI
  with tool use, streaming output, saved conversations, and file editing.
- **Rustbucket is a hybrid coding agent.** With **Gemini chat** enabled and an
  API key it uses the Gemini CLI runtime for real conversation, planning, and
  tool use, then verifies edits with local tools. With no key, with the toggle
  off, or with a local model endpoint set, it falls back to two on-device
  brains: a reasoning core and a native Rust/C++ analyzer, with **260 tools**
  (188 local `rb_*` tools).
- **Optional local neural brain.** Point Rustbucket at an OpenAI-compatible
  server on `127.0.0.1` (llama.cpp, Ollama, or similar) to use a fully local
  model instead of Gemini. Without an endpoint and without a key, the
  deterministic reasoning core answers alone.
- **Native Material 3 UI.** Chat, task sidebar, live tool cards, question cards,
  artifact previews, saved chats, search, and a first-run setup wizard.
- **Three modes.**
  - **Chat** — ask, plan, and explain.
  - **Task** — edit files and run tools with a completion-focused prompt.
  - **Rustbucket** — coding agent with its own warm black-orange theme. Uses
    Gemini chat when enabled and a key is present; otherwise uses the local
    reasoning core and native Rust/C++ brain.
- **GitHub workspace.** Connect with GitHub App authorization or a personal
  access token, pick a repository, download a ZIP into an isolated workspace,
  edit, and push back.
- **Media generation.** Create images, charts, GIF/AVI/MP4 video previews, and
  preview artifacts inside the app.
- **On-device terminal.** A token-gated shell and web terminal with its own
  popup menu.
- **No telemetry from this fork.** Conversations and workspace files stay on the
  device except for the model and GitHub requests you explicitly make.

## Install

1. Open the
   [latest release](https://github.com/Lynxifyy/gemini-cli-android/releases/latest).
2. Download `GeminiCLI-<version>.apk` and its `.sha256` file.
3. Verify the checksum:

   ```bash
   sha256sum -c GeminiCLI-1.12.1.apk.sha256
   ```

4. Install the APK. Android 7.0 (API 24) or newer is required.
5. Open the app, finish the setup wizard, and add a Gemini API key.

The release APK is signed with the project's long-lived release key. Do not
install builds from other sources over it; Android will reject the update or
require uninstalling, which deletes local chats and workspaces.

### First run

- **API key** — create one in
  [Google AI Studio](https://aistudio.google.com/apikey) and paste it into
  Settings. Chat, Task, and Rustbucket with Gemini chat enabled use it.
- **Google sign-in** — optional, used for Google Drive app-data backup. If
  Google shows "access blocked", add the signing-in account as a test user in
  the OAuth consent screen, or use the API key flow.
- **GitHub** — optional. Use a personal access token, or a build configured with
  GitHub App credentials.

## Rustbucket

Rustbucket is the app's coding agent. With Gemini chat enabled and an API key it
uses the Gemini CLI runtime for conversation and tool use. Without a key, with
the toggle off, or with a local endpoint set, it uses the on-device reasoning
core and the native Rust/C++ brain.

```
User prompt
  ├─ Gemini chat (enabled + API key, no local endpoint)
  │    └─ Gemini CLI runtime: conversation, planning, tools, file edits
  ├─ Reasoning Core (fallback)
  │    ├─ intent classification and conversation memory
  │    ├─ workspace index + Tree-sitter AST retrieval
  │    ├─ plan, complete code synthesis, and exact call-site checks
  │    └─ verify_patch build/test gate
  ├─ native Rust/C++ brain
  │    ├─ scan, review, symbols, deep static analysis
  │    └─ safe fixes and C++ index hot path
  ├─ media intent (image / chart / video)
  │    └─ local PNG, GIF, AVI, or MP4 writer → artifact card
  └─ optional local neural model
       └─ OpenAI-compatible endpoint on 127.0.0.1; replaces Gemini
```

- **Reasoning Core:** `rustbucket-reasoner.js` classifies intent, retrieves real
  files and symbols, plans edits, synthesizes complete code, keeps conversation
  history, and enforces the verification gate. It runs entirely on device.
- **Conversation layer:** `rustbucket-conversation.js` tracks the last request,
  file, build, and remembered preferences. Greetings, thanks, opinions,
  corrections, summaries, and follow-ups answer from the thread. Follow-ups such
  as “make it blue” edit the last file instead of creating a new one.
- **Local brain:** `rust/rustbucket` scans the workspace, ranks files, finds
  symbols, builds a plan, and produces review findings.
- **C++ helper:** `rust/rustbucket-cpp` provides a fast index and search hot
  path.
- **Toolkit:** 260 tools across files, text, git, tests, web research, archives,
  C#/Unity/Godot/MonoGame, shaders, media, GitHub, and Android project
  inspection.
- **Ground-truth checks:** `verify_symbols` confirms packages, classes, and
  methods before they are used; `file_context` shows exact call sites and
  integration points; `project_profile` maps Compose, XML, ImGui, JNI, and
  reflection; `verify_patch` rejects placeholders and runs the build or tests
  before delivery.
- **Workspace brief:** the reasoning core retrieves the repository README,
  manifests, source files, symbols, and AST outlines, so answers and plans are
  grounded in the actual project.

Rustbucket uses Gemini chat only when you enable it and provide an API key.
Otherwise the deterministic reasoning core covers open-ended prompts,
architecture questions, plans, code generation, and conversation from the
workspace itself. It asks one focused question when the target is missing
instead of dumping the workspace. If you want a fully local neural model, set a
local endpoint in Settings → Rustbucket; the recent conversation turns are
included, and it stays on the device or on your own network.

## How it works

```
MainActivity (Java)
  └─ NodeRunner starts libgemini_node.so (nodejs-mobile)
       └─ android/app/src/main/assets/nodejs-project/main.js
            ├─ token-gated HTTP + SSE server on 127.0.0.1
            ├─ chat-worker.js             Chat / Task / Rustbucket with Gemini
            └─ rustbucket-chat-worker.js  Rustbucket local fallback
                 ├─ rustbucket-tools.js   260 tools
                 ├─ rustbucket-media.js   PNG / GIF / AVI / MP4
                 └─ native rustbucket + rustbucket-cpp
  └─ ChatClient (Kotlin) streams events into Compose UI
```

The HTTP server binds to loopback only. `/chat` and `/tool/*` require a random
per-launch token. The terminal uses the token-gated `/tool/shell` endpoint.

## Build from source

### Requirements

- JDK 21
- Android SDK platform 35 and build-tools 35.0.0
- Android NDK 27.0.12077973
- CMake 3.22.1
- Node.js 22+ and npm on the build machine

### Debug build

```bash
npm ci
bash android/scripts/prepare.sh
cd android
./gradlew :app:assembleDebug
```

The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.

### Release build

Create `android/keystore.properties` (gitignored):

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

You can also set `GEMINI_ANDROID_KEYSTORE`, `GEMINI_ANDROID_STORE_PASSWORD`,
`GEMINI_ANDROID_KEY_ALIAS`, and `GEMINI_ANDROID_KEY_PASSWORD`. Without a
keystore the release build is unsigned.

### Optional OAuth configuration

```bash
export GEMINI_GOOGLE_CLIENT_ID='...apps.googleusercontent.com'
export GEMINI_GOOGLE_REDIRECT_URI='dev.geminicli.android:/oauth2redirect'
export GEMINI_GITHUB_APP_CLIENT_ID='...'
export GEMINI_GITHUB_APP_CLIENT_SECRET='...'
export GEMINI_GITHUB_APP_SLUG='your-app-slug'
export GEMINI_GITHUB_APP_REDIRECT_URI='https://lynxifyy.github.io/gemini-cli-android/github-callback'
```

The app also includes a built-in Google OAuth client for Drive backup and a
GitHub personal-access-token fallback, so a build works without these values.

### Tests

```bash
cd android
./gradlew :app:testDebugUnitTest
```

## Project layout

| Path                                               | Purpose                             |
| -------------------------------------------------- | ----------------------------------- |
| `android/app/src/main/java/com/gemini/ui/`         | Compose screens and theme           |
| `android/app/src/main/java/dev/geminicli/android/` | Runtime, stores, chat client, OAuth |
| `android/app/src/main/assets/nodejs-project/`      | Node runtime, workers, toolkits     |
| `android/app/src/main/cpp/`                        | JNI bridge and native node runner   |
| `rust/rustbucket/`                                 | Local Rust brain                    |
| `rust/rustbucket-cpp/`                             | C++ index/search helper             |
| `docs/`                                            | GitHub Pages site and brand assets  |

## Privacy

- Chats, settings, imported files, and workspaces are stored on the device.
- Model requests go to the Gemini API endpoint you configure.
- GitHub requests go only to GitHub when you connect or push.
- Google Drive backup is opt-in and uses the `drive.appdata` scope.
- This fork does not add analytics or telemetry.

## Contributing

Issues and pull requests are welcome at
[Lynxifyy/gemini-cli-android](https://github.com/Lynxifyy/gemini-cli-android).
Please include the app version, Android version, device ABI, and a logcat
excerpt for runtime bugs.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Gemini CLI Android is a fork of
[google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli),
Copyright Google LLC, licensed under the Apache License 2.0. Fork modifications
and the Android app are Copyright 2025-2026 Lynxifyy.

## Acknowledgements

- [Gemini CLI](https://github.com/google-gemini/gemini-cli)
- [nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile)
- [Jetpack Compose](https://developer.android.com/jetpack/compose)
- [Rust](https://www.rust-lang.org/) and the Rustbucket contributors
