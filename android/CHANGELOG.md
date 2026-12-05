# Changelog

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
