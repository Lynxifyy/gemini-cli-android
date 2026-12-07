# Gemini coding toolbelt

This workspace runs inside Gemini CLI for Android. These commands are on `PATH` and are built for the phone runtime. Prefer them over ad-hoc text grepping.

## Before you finish a code change

```sh
diagnose_code path/to/file-or-directory
```

`diagnose_code` parses Luau, TypeScript/JavaScript/TSX, Python and C/C++ with Tree-sitter, reports syntax errors with line and column, and adds Luau/Kotlin typo and structure checks. Add `--deep` to also use any installed compiler (`python3`, `node --check`, `clang++`, `kotlinc`). Add `--json` for machine-readable output. Use `--stdin --language luau` for a snippet.

## Understand a codebase without reading every file

```sh
ast_query --mode definitions src/
ast_query --mode symbol --query PlayerController src/
ast_query --mode calls src/
ast_query --mode node --query function_declaration src/
ast_query --mode query --query '(function_declaration name: (identifier) @name)' src/
```

`ast_query` uses Tree-sitter for Luau, TypeScript/TSX, Python and C/C++, with a lexical fallback for Kotlin. It returns file, line, column, kind, name and the matching source snippet.

## Verify, debug and fuzz

```sh
incremental_verify -- npm test
incremental_verify --timeout 300000 -- ./gradlew test
auto_bisect --good <good-rev> --bad <bad-rev> -- npm test
fuzz_harness --iterations 50 --command 'node test.js "$FUZZ_INPUT"'
```

`incremental_verify` runs one command in the workspace and returns stdout, stderr, exit status and duration. `auto_bisect` uses `git bisect run` when git is available. `fuzz_harness` runs the command repeatedly with deterministic `FUZZ_INPUT` and `FUZZ_SEED` values and reports the first failing cases.

## Long-running processes

```sh
term_mux start --name emulator --command 'adb logcat'
term_mux list
term_mux read --name emulator --lines 200
term_mux kill --name emulator
```

Sessions write to a log file under `$GEMINI_HOME/.geminix`, so they do not block the agent loop.

## See and inspect the Android UI

```sh
render_ui_snapshot --file /data/data/<pkg>/files/snapshot.png
inspect_layout_hierarchy --json
```

`render_ui_snapshot` uses `adb exec-out screencap` when adb is available and `screencap` on the device. `inspect_layout_hierarchy` parses `uiautomator dump` into text, resource id, class, bounds, clickable state and content description. If the app sandbox cannot access those system services, report the exact permission error instead of inventing a hierarchy.

## Generate production-ready vector assets

```sh
gen_asset_pipeline --name app_icon --kind star --primary '#4285F4' --out app/src/main/res/drawable
```

This writes both an SVG and an Android `<vector>` drawable. Kinds: `circle`, `rounded`, `star`, `bolt`, `wave`, `grid`.

## Rules

- Run `diagnose_code` on every file you create or edit before saying it is done.
- Use `ast_query` to confirm symbols and call sites instead of guessing.
- Treat non-zero exits and `error`/`warning` lines as real findings; fix them or explain why they are false positives.
- `python3`, `git`, `cmake`, `ninja` and `clang` are only available if `geminix doctor` says so. Do not pretend they ran.

## Create and package files

```sh
create_file path/to/file.txt --content 'hello'
printf '%s' "$CONTENT" | create_file path/to/file.txt
mkzip -r resource-pack.zip pack.mcmeta assets data
```

`create_file` creates parent folders and refuses paths outside the workspace. It also emits a
`show_file` card automatically. `mkzip` is the same recursive ZIP writer as `zip`; it preserves
the folder layout the game expects.

Show an existing file or image at the end of the response:

```sh
show_file path/to/report.pdf
show_image path/to/preview.png
```

`show_file` renders a rounded file card with the name, size and download button. `show_image`
renders the image with a download button in its top-right corner. Both commands only accept
files inside the current workspace.

## Track long tasks

```sh
tasklist set --name "Build resource pack" --description "Create textures and metadata" --progress 15
tasklist set --name "Build resource pack" --progress 60
tasklist set --name "Build resource pack" --progress 100 --status done
tasklist clear
```

The app shows this list in a slide-out task sidebar with a live progress bar. Completed tasks disappear automatically. Update it as work advances.

## Ask the user a question

```sh
ask_question --question "Which Minecraft edition?" --answers "Java|Bedrock"
```

This blocks until the user taps an answer in the app, then prints it. Use it only when a choice
changes the result and you cannot infer the answer from the workspace.

## Rustbucket

Rustbucket is an autonomous coding agent. `rustbucket assist --task "..."` runs Rustbucket's native
workspace audit: it scans, reviews, optionally runs checks, and writes a report. The app's
Rustbucket mode runs Rustbucket's own direct model agent and does not start the Gemini CLI.

```sh
rustbucket scan
rustbucket review
rustbucket assist --task "audit the workspace" --run-checks
rustbucket assist --task "audit and fix whitespace" --fix
rustbucket task --name "Rustbucket audit" --progress 100 --status done
```

Rustbucket runs with its own agent guard, so it cannot call itself recursively. It has a local
Rust brain and a native C++ search helper. These commands work without an API key:

```sh
rustbucket brain --task "review the workspace for bugs"
rustbucket search --query "rate limit"
rustbucket symbols --query ChatController
rustbucket outline --path app/src/main/java/Example.kt
rustbucket plan --task "fix the failing tests"
rustbucket generate --template rust-cli --path generated/demo --name Demo
```

In the app it has 260 tools, no step cap (a 45-minute wall-clock deadline applies), complete-file
writes with `append_file` chunking, and media tools: `create_image`, `create_chart`, and
`create_video`. `create_video` uses ffmpeg for MP4/WebM when available and writes an uncompressed
AVI plus animated GIF preview otherwise. When the hosted model is missing or rate-limited,
Rustbucket answers with the local brain instead of stopping on a quota error. When Rustbucket
contributes, credit it by name in the final response.

## GitHub repository work

```sh
github status
github repos
github tree OWNER/REPO
github branches OWNER/REPO
github issues OWNER/REPO [open|closed]
github prs OWNER/REPO [open|closed]
github read OWNER/REPO path/to/file
printf '%s' "$CONTENT" | github write OWNER/REPO path/to/file "Update file"
printf '%s' "$BODY" | github create-pr OWNER/REPO HEAD BASE "Title"
github push OWNER/REPO "Describe the change"
```

`github push` uploads the current workspace tree to the repository's default branch. Never push
without checking `github tree` and reviewing the files first.

## Game research

```sh
game minecraft
```

This prints the Minecraft deep-research protocol. Use `web_search` and `web_fetch` for current
version-specific facts, inspect local files, and verify generated JSON and ZIP layouts.
