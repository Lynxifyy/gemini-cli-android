'use strict';

// Runs one headless Gemini CLI turn and streams its JSONL events to the app.
const { parentPort, workerData } = require('node:worker_threads');
const os = require('node:os');
const { pathToFileURL } = require('node:url');

const data = workerData || {};
if (data.tmp) {
  os.tmpdir = () => data.tmp;
  process.env.TMPDIR = data.tmp;
  process.env.TMP = data.tmp;
  process.env.TEMP = data.tmp;
}
if (data.path) process.env.PATH = data.path;
if (data.tools) process.env.GEMINI_TOOLS_BIN = data.tools;
if (data.workspace) process.env.GEMINI_WORKSPACE = data.workspace;
if (data.githubToken) process.env.GITHUB_TOKEN = data.githubToken;
if (data.rustbucket) process.env.RUSTBUCKET_ACTIVE = '1';
if (data.model && data.model !== 'auto') process.env.GEMINI_MODEL = data.model;
const post = (stream, chunk) => {
  try {
    parentPort.postMessage({ stream, data: String(chunk) });
  } catch {
    /* parent gone */
  }
};

// Workers get a fresh isolate, so the main thread's polyfills and Intl shim
// are not inherited. Install them before the CLI bundle is imported.
require('./intl-shim.js');
const { File } = require('node:buffer');
if (typeof globalThis.File === 'undefined') globalThis.File = File;
if (!Array.prototype.toSorted) {
  Object.defineProperty(Array.prototype, 'toSorted', {
    value: function toSorted(compareFn) {
      return [...this].sort(compareFn);
    },
    configurable: true,
    writable: true,
  });
}
if (!Array.prototype.toReversed) {
  Object.defineProperty(Array.prototype, 'toReversed', {
    value: function toReversed() {
      return [...this].reverse();
    },
    configurable: true,
    writable: true,
  });
}
if (!Array.prototype.toSpliced) {
  Object.defineProperty(Array.prototype, 'toSpliced', {
    value: function toSpliced(...args) {
      const copy = [...this];
      copy.splice(...args);
      return copy;
    },
    configurable: true,
    writable: true,
  });
}
if (!Array.prototype.with) {
  Object.defineProperty(Array.prototype, 'with', {
    value: function with_(index, value) {
      const copy = [...this];
      copy[index] = value;
      return copy;
    },
    configurable: true,
    writable: true,
  });
}
if (!Object.groupBy) {
  Object.groupBy = function groupBy(items, callback) {
    const out = Object.create(null);
    let i = 0;
    for (const item of items) {
      const key = callback(item, i++);
      (out[key] ??= []).push(item);
    }
    return out;
  };
}
if (!Promise.withResolvers) {
  Promise.withResolvers = function withResolvers() {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

// Patch write() instead of replacing the streams: Node's internals expect the
// real process.stdout/stderr objects (kStdioWantsMoreDataCallback, etc.).
process.stdout.write = (chunk, encoding, callback) => {
  post('stdout', chunk);
  if (typeof encoding === 'function') encoding();
  else if (typeof callback === 'function') callback();
  return true;
};
process.stderr.write = (chunk, encoding, callback) => {
  post('stderr', chunk);
  if (typeof encoding === 'function') encoding();
  else if (typeof callback === 'function') callback();
  return true;
};

// The CLI reads stdin only when it is not a TTY; -p must not wait on a pipe.
if (process.stdin) {
  try {
    process.stdin.isTTY = true;
  } catch {
    /* ignore */
  }
  if (typeof process.stdin.setRawMode !== 'function') {
    process.stdin.setRawMode = () => {};
  }
  process.stdin.on('error', () => {});
}

process.env.GEMINI_CLI_NO_RELAUNCH = '1';
process.env.GEMINI_CLI_TRUST_WORKSPACE = 'true';
process.env.GEMINI_CLI_HOME = data.geminiHome;
process.env.HOME = data.home;
process.env.TMPDIR = data.tmp;
process.env.TMP = data.tmp;
process.env.TEMP = data.tmp;
process.env.TERM = 'xterm-256color';
delete process.env.FORCE_COLOR;
process.env.NO_COLOR = '1';
if (!process.env.TERMUX_VERSION) process.env.TERMUX_VERSION = '0';
if (data.apiKey) {
  process.env.GEMINI_API_KEY = data.apiKey;
  process.env.GEMINI_CLI_AUTH_OVERRIDE = 'gemini-api-key';
}

if (data.workspace) {
  // Worker threads cannot chdir, and the CLI resolves tools against cwd.
  // Pin cwd to the selected workspace so writes never land in the app dir.
  const workspace = data.workspace;
  try {
    process.chdir(workspace);
  } catch {
    /* worker threads reject chdir; the override below handles it */
  }
  process.env.PWD = workspace;
  process.env.GEMINI_WORKSPACE = workspace;
  if (process.cwd() !== workspace) process.cwd = () => workspace;
}

const taskMode = data.mode === 'task';
const rustbucketMode = data.mode === 'rustbucket';
const androidTools = [
  'Android toolbelt: use tasklist for multi-step work (the app shows live progress).',
  'Use ask_question only when a choice changes the result; it blocks until the user answers.',
  'Use create_file and mkzip for generated files, and preview HTML/XML in the app.',
  'After creating any file or image, call show_file PATH or show_image PATH so the app renders a download card at the end of the reply.',
  'Use game minecraft for Minecraft work and research current version facts with web_search/web_fetch.',
  'GitHub is connected when GITHUB_TOKEN is set. Use github status, repos, tree, branches, issues, prs, read, write, create-pr and push; never push without reviewing files.',
  'Rustbucket is an autonomous coding agent. Use `rustbucket assist --task "..."` for end-to-end coding work: it runs a Gemini CLI agent that inspects, edits, tests, and verifies the workspace. Use `rustbucket scan` only for a fast static map.',
  'If Rustbucket contributes to the answer, credit it explicitly in the final response (for example: "Rustbucket helped with ..."). Do not call Rustbucket from inside a Rustbucket run.',
]
  .filter(
    (line) =>
      !rustbucketMode ||
      !/rustbucket assist|If Rustbucket contributes/.test(line),
  )
  .join(' ');
const history = Array.isArray(data.history) ? data.history.slice(-8) : [];
const historyText =
  rustbucketMode && !data.sessionId
    ? history
        .map(
          (turn) =>
            `User: ${String(turn.prompt || '').slice(0, 2000)}\nAssistant: ${String(turn.answer || '').slice(0, 4000)}`,
        )
        .join('\n\n')
    : '';
const rustbucketPrompt = [
  'You are Rustbucket, the autonomous coding agent inside Gemini CLI for Android.',
  'You are a real conversational model. Answer greetings, questions, opinions, and follow-ups naturally.',
  'Do not answer a normal chat message with a code search or a workspace profile. Search only when the user asks about code, files, the workspace, builds, tests, or changes.',
  'Inspect before you edit. After editing, verify with the available build or test tools. Never claim a file changed or a test passed unless a tool result proves it.',
  'Keep the thread. Use the conversation history below and do not repeat the same answer.',
  'If a request is ambiguous, ask one focused question. If it is clear, act.',
  'You are already Rustbucket. Never run the rustbucket CLI or delegate to another Rustbucket run.',
].join(' ');
const prompt = taskMode
  ? `You are in Task mode. Complete the request end-to-end using tools and file edits as needed. Verify the result, then summarize what you changed. Do not ask follow-up questions unless you are blocked. ${androidTools}\n\nTask:\n${data.prompt}`
  : rustbucketMode
    ? `${rustbucketPrompt} ${androidTools}${historyText ? `\n\nConversation so far:\n${historyText}` : ''}\n\nUser:\n${data.prompt}`
    : `${androidTools}\n\n${data.prompt}`;
const approvalMode = taskMode || rustbucketMode ? 'yolo' : data.approvalMode;
const args = ['--prompt', prompt, '--output-format', 'stream-json'];
if (data.model && data.model !== 'auto') args.push('--model', data.model);
if (approvalMode && approvalMode !== 'default') {
  args.push(`--approval-mode=${approvalMode}`);
}
if (data.sessionId) args.push('--resume', data.sessionId);
process.argv = [process.execPath || 'node', data.bundlePath, ...args];

import(pathToFileURL(data.bundlePath).href).catch((error) => {
  post('stderr', `[worker] ${error && error.stack ? error.stack : error}\n`);
  process.exitCode = 1;
});
