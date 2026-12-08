# Changelog

## 1.15.0 (2026-12-03)

### Added

- Rustbucket can now use Gemini chat with your API key for real conversation,
  planning, and tool use, then verify edits with local tools. A new "Gemini
  chat" toggle controls it. Without a key, with the toggle off, or with a local
  model endpoint set, Rustbucket falls back to the on-device reasoning core.
- New `rustbucket-engine` routing layer with tests for worker selection and
  model mapping.

### Fixed

- **File edits now land in the selected workspace.** Worker threads cannot
  change the process working directory, so the CLI was resolving tools against
  the app directory. The worker now pins `process.cwd()` to the workspace, which
  fixes file creation, edits, builds, and tests.
- **Rustbucket no longer answers chat with `GEMINI.md:1` or an empty search
  block.** Blank search hits are filtered, and general questions are answered
  directly before any workspace search.
- Workspace detection is narrower, so opinions, greetings, definitions, and
  general knowledge questions stay conversational.
- Rustbucket retries transient rate limits like normal chat.
- Rustbucket's default Gemini model is `gemini-3.5-flash-lite`, which is
  available and responsive for new API keys.
- Rustbucket no longer tells the model to invoke the Rustbucket CLI from inside
  a Rustbucket run.

## 1.14.0 (2026-12-03)

### Added

- Rustbucket now has a real multi-turn conversation layer. It tracks the last
  request, the last file, the last build, and remembered preferences for the
  current chat.
- New conversational intents: opinion, clarification, correction, confirmation,
  cancellation, follow-up, summary, repeat, continue, and "what did I ask".
- "What do you think?", "why?", "what about the button?", and "what did I ask
  you?" answer from the thread instead of returning a workspace profile.
- "Remember that ..." stores a preference for the chat, and "what do you
  remember?" reads it back. "My name is ..." / "call me ..." is used in later
  greetings.
- Follow-up changes such as "make it blue", "change the title to Welcome", and
  "make the button blue" edit the last file directly. They no longer generate a
  new `Feature.kt`.
- Corrections such as "no I meant the button" name the file and ask which part
  to change instead of dumping unrelated context.

### Changed

- Generic questions no longer dump file counts, language lists, and symbols.
  Rustbucket answers the question or asks one focused follow-up.
- Workspace details are shown only for workspace questions such as "what is this
  project?" or "explain MainActivity.kt".
- The reasoning core resolves pronouns and short follow-ups against the previous
  prompt, but unrelated prompts keep their own context.
- The worker no longer prefixes every answer with "Rustbucket Reasoning Core
  (two local brains)".
- Optional local model requests now include the recent conversation turns.

### Fixed

- Greetings, thanks, capability questions, and small talk no longer mention the
  previous task or the workspace.
- "What can you do?" is classified as a capability answer, not a generic
  request.
- "Why?" and "what did I ask?" are classified as conversation metadata.
- A blind "make it blue" with no prior file asks for the target instead of
  creating a new file.

### Tests

- Added 15 Node conversation regression tests covering greetings, opinions, meta
  questions, follow-up edits, corrections, memory, and unknown prompts.

## 1.13.0 (2026-12-03)

### Added

- Rustbucket now classifies greetings, thanks, capability questions, and small
  talk locally, so "hello" and "hi there" get a real answer instead of a
  workspace dump.
- Agent Skills can be imported from a raw GitHub `SKILL.md` in Settings →
  Rustbucket. The backend stores them in `.agents/skills`, the reasoning core
  matches them to the task, and the native brain includes them in review and
  plan answers.
- `rustbucket skills` and `rustbucket skill --name NAME` list and print imported
  skills. The new `rust/rustbucket-py` companion CLI adds `skill-import`,
  `skills`, `skill`, and `ask`, with the Rust binary doing the analysis and
  Python handling HTTPS imports.

### Changed

- Rustbucket's identity and capability answers now describe what the local
  reasoning core and native Rust/C++ brain actually do, without the old static
  marketing paragraph.
- Workspace retrieval expands common synonyms (auth, crash, bug, UI, API, DB,
  test, build, perf, security) and reads up to six grounded files.
- The Rust brain appends matching imported skills to review, plan, search, and
  fallback answers.
- The generated Kotlin package falls back to the project package name instead of
  `com.rustbucket.generated`.
- `fix` now always runs the safe native whitespace fix before verification.

### Fixed

- Skill imports reject non-HTTPS URLs, local hosts, non-GitHub hosts, and
  redirects to unapproved hosts.
- The Android skill-import client reports HTTP errors and always disconnects.
- The stale Rustbucket worker comment that claimed it called a hosted model API
  is gone; the worker is local-first.

## 1.12.1 (2026-12-03)

### Fixed

- The window light-navigation-bar attribute now lives in `values-v27`, so
  Android 7.0–8.0 devices no longer receive an unsupported theme attribute.
- Compose lint no longer reports false `produceState` assignment errors in the
  profile, attachment, generated-file, and file-preview images.
- Login, logout, and send icons use the AutoMirrored Material variants.

## 1.11.0 (2026-12-03)

### Added

- `verify_symbols` checks package names, classes, methods, and identifiers
  against the live workspace index before they are used. It returns exact
  declarations and references, and `ok=false` for invented names.
- `file_context` returns numbered lines around a symbol, the file outline, and
  every call site, so patches connect to real integration points.
- `project_profile` maps manifests, languages, Compose/XML/ImGui UI stacks, and
  JNI or reflection bridges.
- `verify_patch` scans changed files for placeholders, runs `git diff --check`,
  and compiles or tests the project.
- Automatic verification gate: after file edits, Rustbucket runs `verify_patch`
  itself. Failed checks are fed back to the model, and delivery is marked
  unverified if the build still fails.
- `read_file` now supports line offsets and limits with numbered output.

### Changed

- Rustbucket follows a ground-truth protocol: verify symbols, inspect the file
  context, patch the real call site, then build or test.
- Anti-placeholder policy rejects TODO/FIXME comments, "insert logic here",
  omitted-code ellipses, `unimplemented!()`, `todo!()`, and stub returns.
- Platform safety guidance now blocks privileged Android assumptions such as
  writing `oom_score_adj` from an unprivileged app sandbox.

## 1.10.1 (2026-12-03)

### Fixed

- Rustbucket now answers open-ended questions with a hosted model instead of
  dumping local workspace context. Scans, reviews, searches, outlines, plans,
  test runs, and builds still run locally.
- Follow-up questions keep the previous turn in context, so "ok so what is it"
  and "can you even respond" get a real answer.
- Rustbucket sends a compact repository brief (README, manifests, top-level
  layout) with hosted requests, so the first answer is grounded in the project.
- If the model is unavailable or no API key is set, Rustbucket explains the
  limitation and offers the local actions it can still run.
- Rustbucket tool count in the Android README is now 260, not 88.
- Root README is now app-specific and includes the app icon and custom banner.
- LICENSE and NOTICE now record the fork copyright and upstream attribution.

## 1.10.0 (2026-12-03)

### Added

- Rustbucket now ships 260 tools, including 188 local `rb_*` tools for text,
  files, images, chat, GitHub, and static analysis. All of them run on-device.
- A local-first answer path: questions, reviews, audits, and bug hunts are
  answered by the Rust/C++ brain before any hosted model call. The setting can
  be turned off in Settings → Rustbucket.
- Rustbucket overview dialog in the top bar: workspace root, git branch, file
  count, size, languages, and recently changed files.
- Settings → Rustbucket with local-first and sub-agent controls.
- Settings → Language and a language step in the first-run wizard.
- Bottom navigation on phones and an "Open terminal" item in the app menu.
- "Help improve Gemini" toggle in Settings.

### Fixed

- Rustbucket no longer answers a Discord or general question with a workspace
  summary; known knowledge questions are answered directly and locally.
- Google sign-in errors now explain blocked access, test users, client ID, and
  redirect URI problems instead of showing a raw OAuth code.
- Terminal command history now starts at the newest command.
- Rustbucket mode shows its own animated gear and status instead of Gemini
  branding.
- The terminal web UI menu now covers navigation, copy/paste, text size, and
  settings.
- The website is cleaner: simpler navigation, calmer surfaces, readable
  typography, and a responsive layout.

## 1.9.0 (2026-12-07)

### Added

- Rustbucket has a local Rust brain: `rustbucket brain`, `search`, `symbols`,
  `outline`, `todos`, `metrics`, `plan`, `generate`, and `fix` work without a
  hosted model. Local intents are answered before any API call.
- Rustbucket has a native C++ helper: `rustbucket-cpp` provides fast indexing,
  token search, symbol extraction, and line diffs. It ships for arm64-v8a,
  armeabi-v7a, and x86_64 and adds four tools, bringing Rustbucket to 88 tools.
- If the API key is missing, all models are rate-limited, or the network fails,
  Rustbucket answers with the local brain instead of stopping with a quota
  error.
- Local code examples and project generation for Rust, C++, Kotlin, Python,
  HTML, and README templates.

### Fixed

- Rustbucket no longer waits through a 30-second rate-limit retry in the app;
  local fallback handles quota errors immediately.
- Removed a duplicate `let ext` in the native Rust review path.
- Removed misleading "ask Gemini" credit text from the native report.
- Secret findings no longer report CI template placeholders or every mention of
  `password`/`api_key` without an assignment.
- Native scans skip generated, bundle, cache, and memory directories.

## 1.8.0 (2026-12-07)

### Added

- Rustbucket media tools: `create_image` writes real PNG or SVG images,
  `create_chart` renders data as a PNG bar chart, and `create_video` writes
  MP4/WebM through ffmpeg or an uncompressed AVI plus animated GIF fallback.
  Rustbucket now has 84 tools.
- Rustbucket chat is more capable: intermediate and final text stream into the
  chat, text attachments are inlined for the model, history keeps 24 turns,
  output limit is 32k tokens, and the composer has a Stop button.
- Video artifacts get an in-app video preview; GIFs animate in the preview.

### Fixed

- Removed Rustbucket's 10-step tool-call cap. It now keeps working through as
  many tool calls as the task needs, with a 45-minute wall-clock safety deadline
  instead of a step limit.
- Rustbucket now writes complete files and can append additional complete chunks
  with `append_file`; the prompt explicitly forbids placeholders and truncated
  code.
- Rustbucket backend errors now say "Rustbucket backend" instead of "CLI
  backend".

## 1.7.0 (2026-12-07)

### Added

- Rustbucket Search: an in-process ranked code index with token postings, phrase
  boosting, symbol lookup, outlines, metrics, TODO scanning, and workspace-wide
  replace. It avoids walking the tree on every query.
- 72 new Rustbucket tools (81 total), covering file and multi-file edits, line
  edits, formatting/linting, tests/builds, git, Rustbucket Search, web research,
  HTTP/downloads, JSON/CSV, ZIP/tar, hashing/diffs/base64, runtime diagnostics,
  ports/DNS, C# project generation, Unity/Godot/MonoGame scripts, shaders, glTF,
  benchmarking, APK/manifest inspection, and Gradle/npm/cargo/python/make tasks.
- Automatic model fallback for Rustbucket: if the selected model is busy, out of
  quota, unavailable, or returns a retryable 5xx, Rustbucket switches to the
  next model (Flash, Flash Lite, Pro) instead of failing the turn.
- C# is now the automatic target for 2D/3D requests, with project and script
  generators for Unity, Godot, MonoGame, HLSL/GLSL/ShaderLab, and glTF scenes.

### Fixed

- `show_file` artifacts are now attached directly to the `tool_result` event and
  parsed by the UI, in addition to the workspace artifact log. This fixes
  generated files/images that did not appear when the log was missing, stale, or
  written by a different tool path.
- Rustbucket no longer routes `rustbucket assist` through Gemini CLI. The
  command now runs the native Rust audit, and Rustbucket mode sets its agent
  guard so nested CLI delegation is impossible.
- Model quota/demand errors now produce an actionable message listing the models
  Rustbucket tried instead of a raw upstream error.

## 1.6.3 (2026-12-07)

### Added

- Rustbucket mode alongside Chat and Task. It runs Rustbucket's own agent loop
  directly against the model API and never starts the Gemini CLI.
- Rustbucket model choices: Rustbucket Flash, Rustbucket Pro, and Rustbucket
  Lite. The Rustbucket mode uses a warm black-orange palette instead of the
  blue-black Gemini palette.
- Rustbucket can inspect and edit workspace files, run shell commands and
  project checks, call the native Rustbucket scanner/reviewer/fixer, update the
  live task card, and show generated files/images in chat.
- Attached images are sent to Rustbucket as inline image data, and attachment
  cards open the in-app image/file viewer.
- Rustbucket keeps recent chat turns as context, so follow-up questions work.

### Fixed

- Rustbucket tool paths and artifacts stay inside the active workspace.
- Rustbucket mode reports missing API keys, model errors, and timeouts as chat
  errors instead of failing silently.

## 1.6.2 (2026-12-06)

### Fixed

- `show_file` and `show_image` now record artifacts in the chat workspace as
  well as printing markers, so generated files still appear when shell output is
  truncated or rewritten by the CLI. Artifact state is cleared per turn.
- The Settings Workspace tab now has a chat dropdown that lists every saved chat
  and its workspace, and lets you preview or delete files in that chat's
  workspace without switching chats.
- Tool wrappers resolve the real shell working directory, so `@file` paths and
  generated files land in the workspace even after a `cd`.

### Changed

- Rustbucket is now an autonomous coding agent: `rustbucket assist --task "..."`
  runs a separate Gemini CLI task that inspects, edits, tests, and verifies the
  workspace. `rustbucket scan` and `rustbucket review` remain available as fast
  native helpers. Nested Rustbucket runs are blocked.

## 1.5.2 (2026-12-06)

### Fixed

- GitHub's combined install-and-authorize redirect can omit `state` while
  including `installation_id` and `setup_action=install`. The WebView now
  accepts that callback, validates `state` when present, and exchanges the code.
- Added a dedicated GitHub Pages site for the app at
  `https://lynxifyy.github.io/gemini-cli-android/` with an OAuth callback page.

## 1.5.1 (2026-12-06)

### Fixed

- GitHub App builds now use a valid HTTPS user-authorization callback
  (`https://chimeraant-dev.github.io/github-callback`). The WebView captures the
  authorization code before the page loads, so the callback does not need to
  host application code.
- The callback matcher accepts the registered callback plus any redirect
  carrying a GitHub `code` and matching OAuth `state`.

## 1.5.0 (2026-12-06)

### Added

- Rustbucket: a native Rust autonomous coding agent with workspace scan, review,
  safe whitespace fixes, project checks, task updates, and credit reporting.
  Gemini is instructed to credit Rustbucket when it contributes.
- Deep appearance customization: six accent colors, true black, compact /
  comfortable / spacious density, three bubble shapes, and four text sizes.
- Slide-out task sidebar with live progress. Completed tasks disappear
  automatically.
- Repository picker with search, private-repo badges, progress, and safe
  isolated ZIP extraction.
- GitHub App user authorization flow with automatic install prompt and a
  personal access token fallback.
- Generated-file cards in chat with image previews and download buttons.

### Fixed

- Repository ZIP extraction no longer reports unsafe paths for normal GitHub
  archives and rejects traversal entries explicitly.
- Task list no longer remains above the composer or after all tasks complete.
- Generated files and images are now discoverable and downloadable from chat.
- Removed duplicate import-file entries from the overflow menu and Settings.
- Connect GitHub and connect repository use polished Compose screens instead of
  bare dialogs.

## 1.4.0 (2026-12-05)

### Added

- First-run setup wizard for Google/GitHub sign-in, default model, and tool
  approval.
- Google sign-in with optional Google Drive app-data chat backup and restore.
- GitHub sign-in, repository workspaces, and `github tree/read/write/push`
  tools.
- Live task and question cards for agent tools, with a reset when starting a new
  chat.
- Image and file attachments in the composer, saved with the conversation.
- In-app preview for text, images, HTML, and XML files.
- Built-in terminal backed by a native `rustterm` helper for `arm64-v8a`,
  `armeabi-v7a`, and `x86_64`.

### Fixed

- Setup wizard content now scrolls, so **Skip for now** and **Continue** remain
  reachable on short screens.
- The composer and saved-message attachment rows scroll horizontally instead of
  overflowing.
- GitHub repository paths are encoded per segment, so nested files read and
  write correctly.
- Active workspace selection now propagates to chat, tasks, files, and the
  terminal.
- New chats clear task and question state, and sending is ignored while a turn
  is already running.
- The shell endpoint returns a single response even when the native helper fails
  to start.

## 1.3.0

- Initial native Compose chat UI with on-device Gemini CLI runtime.

## 1.12.0 (2026-12-03)

### Added

- Rustbucket Reasoning Core: a local second brain for intent classification,
  workspace retrieval, planning, complete code synthesis, conversation memory,
  and self-verification. It runs without Gemini or an API key.
- `ast_query` and `ast_diagnose` tools expose the real Tree-sitter syntax tree
  for structural inspection and syntax checks.
- Optional local neural brain: Settings → Rustbucket accepts an
  OpenAI-compatible endpoint such as llama.cpp or Ollama on `127.0.0.1`.

### Changed

- Rustbucket mode no longer calls any hosted Gemini model. The hosted request
  loop, model fallback chain, API-key gate, and Gemini model picker are removed
  from this mode.
- Rustbucket can explain, plan, generate complete code, and hold a conversation
  from the local index, AST, and native Rust/C++ brain.
- `rustbucket_deps` now includes the UI and native-bridge graph.

### Fixed

- Generated Compose screens use the project's real package name.
- Existing files are appended to instead of being overwritten unless the user
  explicitly asks for a rewrite.
- AST symbol lookup now reads the code intelligence `results` field correctly.
