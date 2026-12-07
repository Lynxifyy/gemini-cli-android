'use strict';

/*
 * Rustbucket chat mode. This worker talks to the model API directly and runs
 * Rustbucket's own tool loop; it never imports or starts the Gemini CLI.
 */

const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createToolkit } = require('./rustbucket-tools.js');
const { createToolkit: createMediaToolkit } = require('./rustbucket-media.js');

const data = workerData || {};
const WORKSPACE = path.resolve(data.workspace || process.cwd());
const API_KEY = String(data.apiKey || process.env.GEMINI_API_KEY || '');
const MODEL = normalizeModel(data.model);
const MAX_RUNTIME_MS = 45 * 60 * 1000;
const MAX_TOOL_CHARS = 60_000;
const FALLBACK_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-pro-preview',
];
const MODEL_CHAIN = [
  ...new Set(
    [
      MODEL,
      ...(Array.isArray(data.fallbackModels)
        ? data.fallbackModels
        : FALLBACK_MODELS),
    ]
      .map((item) => String(item || '').trim())
      .filter(Boolean),
  ),
];
const pendingArtifacts = [];
const mutatedFiles = new Set();
let changedThisTurn = false;
let verifiedThisTurn = false;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|mkv|avi|m4v)$/i;
const SKIP = new Set([
  '.git',
  '.gemini',
  'node_modules',
  'target',
  'build',
  '.gradle',
  '.idea',
  'dist',
  'out',
]);

function normalizeModel(value) {
  const id = String(value || '').trim();
  return !id || id === 'auto' ? 'gemini-3.5-flash' : id;
}

function post(event) {
  try {
    parentPort.postMessage({
      stream: 'stdout',
      data: `${JSON.stringify(event)}\n`,
    });
  } catch {
    /* parent gone */
  }
}

function note(text) {
  try {
    parentPort.postMessage({ stream: 'stderr', data: `${text}\n` });
  } catch {
    /* parent gone */
  }
}

function fail(message) {
  const text = String(message || 'Rustbucket failed.');
  post({ type: 'error', message: text });
  post({ type: 'result', status: 'error', error: { message: text } });
}

function pathArg(input, fallback = '.') {
  return input.path || input.file_path || input.file || fallback;
}

function inside(value) {
  const absolute = path.resolve(WORKSPACE, String(value || '.'));
  const relative = path.relative(WORKSPACE, absolute);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('path is outside the workspace');
  }
  return absolute;
}

function relative(absolute) {
  return path.relative(WORKSPACE, absolute).split(path.sep).join('/');
}

function truncate(value, limit = MAX_TOOL_CHARS) {
  const text = String(value == null ? '' : value);
  return text.length > limit
    ? `${text.slice(0, limit)}\n… output truncated (${text.length} chars)`
    : text;
}

function recordArtifact(absolute) {
  const stat = fs.statSync(absolute);
  if (!stat.isFile()) return null;
  const name = relative(absolute);
  const record = {
    kind: IMAGE_EXT.test(absolute)
      ? 'image'
      : VIDEO_EXT.test(absolute)
        ? 'video'
        : 'file',
    path: name,
    name,
    size: stat.size,
  };
  const meta = path.join(WORKSPACE, '.gemini');
  fs.mkdirSync(meta, { recursive: true });
  fs.appendFileSync(
    path.join(meta, 'artifacts.jsonl'),
    `${JSON.stringify(record)}\n`,
  );
  pendingArtifacts.push(record);
  return record;
}

function listFiles(target, out, depth) {
  if (out.length >= 300 || depth > 6) return;
  const absolute = inside(target);
  const entries = fs.readdirSync(absolute, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= 300) return;
    if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
    if (entry.isDirectory() && SKIP.has(entry.name)) continue;
    const child = path.join(absolute, entry.name);
    if (entry.isDirectory()) {
      out.push(`${relative(child)}/`);
      listFiles(child, out, depth + 1);
    } else if (entry.isFile()) {
      const size = fs.statSync(child).size;
      out.push(`${relative(child)} (${size} bytes)`);
    }
  }
}

function readTextFile(value) {
  const absolute = inside(value);
  const stat = fs.statSync(absolute);
  if (!stat.isFile()) throw new Error('not a file');
  if (stat.size > 1024 * 1024) throw new Error('file is larger than 1 MB');
  const bytes = fs.readFileSync(absolute);
  if (bytes.includes(0))
    throw new Error('binary file; use run_shell with file or xxd');
  return bytes.toString('utf8');
}

function runShell(command, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const shell = fs.existsSync('/system/bin/sh') ? '/system/bin/sh' : 'sh';
    const child = spawn(shell, ['-c', String(command)], {
      cwd: WORKSPACE,
      env: Object.assign({}, process.env, {
        AGENT_CWD: WORKSPACE,
        GEMINI_WORKSPACE: WORKSPACE,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const append = (current, chunk) =>
      (current + String(chunk)).slice(0, 1024 * 1024);
    child.stdout.on('data', (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = append(stderr, chunk);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({
        code: 127,
        stdout,
        stderr: `${stderr}${error.message || error}`,
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code == null ? -1 : code, stdout, stderr });
    });
  });
}

function runRustbucket(action, extra = []) {
  const bin = path.join(
    String(data.tools || process.env.GEMINI_TOOLS_BIN || ''),
    'rustbucket-native',
  );
  if (!fs.existsSync(bin)) {
    return Promise.resolve(
      `Rustbucket native tool is not installed at ${bin}. Use the file and shell tools instead.`,
    );
  }
  const args = [action, '--workspace', WORKSPACE, ...extra];
  if (action === 'scan' && !args.includes('--json')) args.push('--json');
  const result = spawn(bin, args, {
    cwd: WORKSPACE,
    env: Object.assign({}, process.env, { GEMINI_WORKSPACE: WORKSPACE }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let error = '';
  result.stdout.on('data', (chunk) => {
    output = (output + String(chunk)).slice(0, 1024 * 1024);
  });
  result.stderr.on('data', (chunk) => {
    error = (error + String(chunk)).slice(0, 64 * 1024);
  });
  return new Promise((resolve) => {
    result.on('error', (err) =>
      resolve(`Rustbucket failed: ${err.message || err}`),
    );
    result.on('close', (code) => {
      const text = `${output}${error}`.trim();
      resolve(
        code === 0
          ? text || `Rustbucket ${action} finished.`
          : `Rustbucket ${action} exited ${code}.\n${text}`,
      );
    });
  });
}

function runCpp(action, extra = []) {
  const bin = path.join(
    String(data.tools || process.env.GEMINI_TOOLS_BIN || ''),
    'rustbucket-cpp',
  );
  if (!fs.existsSync(bin)) {
    return Promise.resolve(`Rustbucket C++ helper is not installed at ${bin}.`);
  }
  const args = [action, '--workspace', WORKSPACE, ...extra];
  const result = spawn(bin, args, {
    cwd: WORKSPACE,
    env: Object.assign({}, process.env, { GEMINI_WORKSPACE: WORKSPACE }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let error = '';
  result.stdout.on('data', (chunk) => {
    output = (output + String(chunk)).slice(0, 1024 * 1024);
  });
  result.stderr.on('data', (chunk) => {
    error = (error + String(chunk)).slice(0, 64 * 1024);
  });
  return new Promise((resolve) => {
    result.on('error', (err) =>
      resolve(`Rustbucket C++ failed: ${err.message || err}`),
    );
    result.on('close', (code) => {
      const text = `${output}${error}`.trim();
      resolve(code === 0 ? text : `Rustbucket C++ exited ${code}.\n${text}`);
    });
  });
}

async function runNativeBrain(task, options = {}) {
  const extra = ['--task', String(task || ''), '--json'];
  if (options.runChecks) extra.push('--run-checks');
  if (options.applyFix) extra.push('--apply');
  const raw = await runRustbucket('brain', extra);
  try {
    const parsed = JSON.parse(String(raw || '').trim());
    if (parsed && typeof parsed.answer === 'string') return parsed;
  } catch {
    /* native output was not JSON; return text below */
  }
  return {
    local: true,
    answer: String(raw || '').trim(),
    plan: [],
    findings: [],
    matches: [],
  };
}

function localIntent(task) {
  const text = String(task || '')
    .trim()
    .toLowerCase();
  if (!text) return false;
  const explicitLocal =
    /\b(local brain|offline|without (?:an? )?(?:api|model)|no api key|local-only|do not use (?:the )?model)\b/.test(
      text,
    );
  if (explicitLocal) return true;
  if (data.localFirst === false) return false;
  if (
    /^(?:please\s+)?(?:run\s+)?(?:a\s+)?(?:quick\s+)?(?:scan|audit|review|status|overview|metrics?|stats|todos?|fixme|outline|symbols?|plan|task list|next steps?|fix whitespace|clean whitespace|search|find|locate|grep)\b/.test(
      text,
    )
  ) {
    return true;
  }
  if (
    /^(?:please\s+)?(?:run|execute)\s+(?:the\s+)?(?:tests?|build|checks?)\b/.test(
      text,
    )
  ) {
    return true;
  }
  return /^(?:please\s+)?(?:create|generate|make|draw)\s+(?:an?\s+)?(?:image|picture|chart|video|animation)\b/.test(
    text,
  );
}

function buildRepoBrief() {
  const parts = [];
  const candidates = [
    'README.md',
    'README',
    'android/README.md',
    'package.json',
    'settings.gradle',
    'settings.gradle.kts',
    'build.gradle',
    'build.gradle.kts',
    'Cargo.toml',
    'pyproject.toml',
  ];
  for (const name of candidates) {
    const file = path.join(WORKSPACE, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    const stat = fs.statSync(file);
    if (stat.size > 256 * 1024) continue;
    const text = fs.readFileSync(file, 'utf8').trim();
    if (!text) continue;
    parts.push(
      `--- ${name} ---\n${text.slice(0, name.startsWith('README') ? 12000 : 4000)}`,
    );
  }
  try {
    const top = fs
      .readdirSync(WORKSPACE, { withFileTypes: true })
      .filter(
        (entry) => !entry.name.startsWith('.') && entry.name !== 'node_modules',
      )
      .slice(0, 40)
      .map((entry) => `${entry.name}${entry.isDirectory() ? '/' : ''}`)
      .join(', ');
    if (top) parts.push(`--- top level ---\n${top}`);
  } catch {
    /* workspace may be empty */
  }
  return parts.join('\n\n').slice(0, 24000);
}

const MUTATING_TOOLS = new Set([
  'write_file',
  'append_file',
  'write_many',
  'search_replace',
  'replace_lines',
  'insert_lines',
  'delete_file',
  'csharp_project',
  'unity_script',
  'godot_project',
  'monogame_project',
  'shader_file',
]);
const VERIFY_TOOLS = new Set([
  'verify_patch',
  'run_tests',
  'run_build',
  'gradle_task',
  'cargo_task',
  'npm_script',
  'make_task',
  'python_task',
]);

function placeholderIssue(value) {
  const source = String(value == null ? '' : value);
  if (!source.trim()) return '';
  const checks = [
    [
      /^\s*(?:\/\/|#|\/\*|\*)\s*(?:TODO|FIXME|HACK|XXX)\b/im,
      'contains a TODO/FIXME/HACK placeholder comment',
    ],
    [
      /\b(?:insert|add|put)\s+(?:the\s+)?(?:logic|code|implementation)\s+here\b/i,
      'contains an "insert logic here" placeholder',
    ],
    [
      /\byour\s+(?:code|implementation)\s+here\b/i,
      'contains a "your code here" placeholder',
    ],
    [
      /\.\.\.\s*(?:rest|remaining|existing)\s+(?:of\s+)?(?:the\s+)?(?:code|file|implementation)\b/i,
      'contains an ellipsis placeholder for omitted code',
    ],
    [
      /^\s*(?:\/\/|#|\*)\s*\.\.\.\s*$/im,
      'contains a bare ellipsis placeholder',
    ],
    [
      /\bthrow\s+new\s+Error\s*\(\s*['"](?:not implemented|todo|placeholder)/i,
      'throws a not-implemented placeholder',
    ],
    [
      /\bunimplemented!\s*\(\s*\)|\btodo!\s*\(\s*\)/,
      'contains a Rust todo/unimplemented stub',
    ],
    [
      /\breturn\s+(?:null|nil|undefined|false)\s*;\s*\/\/\s*(?:stub|placeholder|todo)/i,
      'returns a stub value',
    ],
  ];
  for (const [pattern, message] of checks) {
    if (pattern.test(source)) return message;
  }
  return '';
}

function mutationContent(name, input) {
  if (name === 'write_file' || name === 'append_file')
    return String(input.content != null ? input.content : '');
  if (name === 'write_many')
    return (Array.isArray(input.files) ? input.files : [])
      .map((item) => String((item && item.content) || ''))
      .join('\n');
  if (name === 'search_replace')
    return String(input.replacement != null ? input.replacement : '');
  if (name === 'replace_lines' || name === 'insert_lines')
    return String(input.content != null ? input.content : '');
  return '';
}

function recordMutation(name, input, output) {
  if (!MUTATING_TOOLS.has(name) || /^error:/i.test(String(output))) return;
  changedThisTurn = true;
  const target = pathArg(input, '');
  if (target && target !== '.') mutatedFiles.add(String(target));
  if (name === 'write_many') {
    for (const item of Array.isArray(input.files) ? input.files : []) {
      if (item && item.path) mutatedFiles.add(String(item.path));
    }
  }
  if (name === 'search_replace') {
    try {
      const parsed = JSON.parse(String(output));
      for (const file of Array.isArray(parsed.changed) ? parsed.changed : [])
        mutatedFiles.add(String(file));
    } catch {
      /* search_replace may return non-JSON on older toolkits */
    }
  }
}

function recordVerification(name, input, output) {
  if (name === 'verify_patch') {
    try {
      const parsed = JSON.parse(String(output));
      verifiedThisTurn = parsed.passed !== false;
      return;
    } catch {
      verifiedThisTurn = false;
      return;
    }
  }
  if (VERIFY_TOOLS.has(name)) {
    verifiedThisTurn = true;
    return;
  }
  if (name === 'run_shell') {
    const command = String(input.command || input.cmd || '');
    if (
      /\b(?:build|test|check|lint|gradle|cargo|npm|make|javac|tsc|pytest)\b/i.test(
        command,
      )
    )
      verifiedThisTurn = true;
  }
}

function symbolPattern(symbol) {
  const raw = String(symbol || '').trim();
  if (!raw) return '';
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return /^[A-Za-z_$][\w$]*$/.test(raw) ? `\\b${escaped}\\b` : escaped;
}

async function verifySymbols(input) {
  const values = (
    Array.isArray(input.symbols) ? input.symbols : [input.symbol || input.query]
  )
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 25);
  if (!values.length)
    return JSON.stringify({ ok: false, error: 'symbols is required' });
  const results = [];
  for (const symbol of values) {
    let references = [];
    let declarations = [];
    try {
      references = JSON.parse(
        await toolkit.execute('search_regex', {
          pattern: symbolPattern(symbol),
          flags: '',
          limit: 30,
        }),
      );
    } catch {
      references = [];
    }
    try {
      declarations = JSON.parse(
        await toolkit.execute('search_symbols', { query: symbol, limit: 30 }),
      );
    } catch {
      declarations = [];
    }
    const exactDeclarations = (
      Array.isArray(declarations) ? declarations : []
    ).filter((item) => item && String(item.name || '') === symbol);
    results.push({
      symbol,
      ok: references.length > 0 || exactDeclarations.length > 0,
      declarations: exactDeclarations,
      references: Array.isArray(references) ? references : [],
    });
  }
  return JSON.stringify(
    { ok: results.every((item) => item.ok), results },
    null,
    2,
  );
}

async function fileContext(input) {
  const file = inside(pathArg(input));
  const source = readTextFile(file);
  const lines = source.split('\n');
  const symbol = String(input.symbol || '').trim();
  let line = Number(input.line) || 0;
  if (!line && symbol) {
    const found = lines.findIndex((text) => text.includes(symbol));
    line = found >= 0 ? found + 1 : 1;
  }
  if (!line) line = 1;
  line = Math.max(1, Math.min(lines.length || 1, line));
  const radius = Math.max(5, Math.min(200, Number(input.radius) || 50));
  const start = Math.max(1, line - radius);
  const end = Math.min(lines.length, line + radius);
  let references = [];
  if (symbol) {
    try {
      references = JSON.parse(
        await toolkit.execute('search_regex', {
          pattern: symbolPattern(symbol),
          flags: '',
          limit: 40,
        }),
      );
    } catch {
      references = [];
    }
  }
  let outline = null;
  try {
    outline = JSON.parse(
      await toolkit.execute('rustbucket_outline', { path: relative(file) }),
    );
  } catch {
    outline = null;
  }
  return JSON.stringify(
    {
      path: relative(file),
      line,
      start,
      end,
      totalLines: lines.length,
      symbols: outline && Array.isArray(outline.symbols) ? outline.symbols : [],
      context: lines
        .slice(start - 1, end)
        .map((text, index) => `${start + index}: ${text}`),
      references: Array.isArray(references) ? references : [],
    },
    null,
    2,
  );
}

async function projectProfile() {
  let metrics = {};
  try {
    metrics = JSON.parse(await toolkit.execute('rustbucket_metrics', {}));
  } catch {
    metrics = {};
  }
  const markers = [
    ['compose', 'androidx\\.compose|@Composable'],
    ['xmlViews', 'setContentView|findViewById|R\\.layout\\.'],
    ['imgui', 'ImGui::|imgui\\.h'],
    [
      'jni',
      'JNIEXPORT|System\\.loadLibrary|external fun|native\\s+\\w+\\s*\\(',
    ],
    ['reflection', 'Class\\.forName|getDeclaredMethod|getDeclaredField'],
    ['rust', 'Cargo\\.toml|\\bfn\\s+\\w+\\s*\\('],
    ['gradle', 'com\\.android\\.application|com\\.android\\.library'],
  ];
  const detected = {};
  for (const [name, pattern] of markers) {
    try {
      const hits = JSON.parse(
        await toolkit.execute('search_regex', { pattern, flags: '', limit: 3 }),
      );
      detected[name] = Array.isArray(hits) ? hits.length > 0 : false;
    } catch {
      detected[name] = false;
    }
  }
  const manifests = [
    'settings.gradle',
    'settings.gradle.kts',
    'build.gradle',
    'build.gradle.kts',
    'Cargo.toml',
    'package.json',
    'pyproject.toml',
    'go.mod',
    'pom.xml',
    'AndroidManifest.xml',
    'app/src/main/AndroidManifest.xml',
    'android/app/src/main/AndroidManifest.xml',
  ].filter((name) => fs.existsSync(path.join(WORKSPACE, name)));
  const ui = [];
  if (detected.compose) ui.push('Jetpack Compose');
  if (detected.xmlViews) ui.push('Android XML Views');
  if (detected.imgui) ui.push('Dear ImGui (C++)');
  const bridges = [];
  if (detected.jni) bridges.push('JNI');
  if (detected.reflection) bridges.push('Java reflection');
  return JSON.stringify(
    {
      root: WORKSPACE,
      files: metrics.files || 0,
      lines: metrics.lines || 0,
      languages: metrics.languages || [],
      manifests,
      uiStack: ui.length ? ui : ['unknown'],
      nativeBridges: bridges.length ? bridges : ['none detected'],
      markers: detected,
    },
    null,
    2,
  );
}

async function changedFiles() {
  const files = new Set(mutatedFiles);
  try {
    const result = await runShell(
      'git status --porcelain --untracked-files=all',
    );
    if (result.code === 0) {
      for (const line of result.stdout.split('\n')) {
        if (!line.trim()) continue;
        const value = line.slice(3).split(' -> ').pop().trim();
        if (value) files.add(value.replace(/^"|"$/g, ''));
      }
    }
  } catch {
    /* not a git workspace */
  }
  return [...files];
}

function defaultVerifyCommand() {
  if (fs.existsSync(path.join(WORKSPACE, 'gradlew')))
    return './gradlew assembleDebug --console=plain';
  if (fs.existsSync(path.join(WORKSPACE, 'Cargo.toml')))
    return 'cargo check --quiet';
  if (fs.existsSync(path.join(WORKSPACE, 'package.json')))
    return 'npm test --if-present';
  if (fs.existsSync(path.join(WORKSPACE, 'pyproject.toml')))
    return 'python3 -m compileall -q .';
  if (fs.existsSync(path.join(WORKSPACE, 'go.mod'))) return 'go build ./...';
  if (fs.existsSync(path.join(WORKSPACE, 'Makefile'))) return 'make';
  return '';
}

async function verifyPatch(input = {}) {
  const files = mutatedFiles.size ? [...mutatedFiles] : await changedFiles();
  const issues = [];
  for (const file of files) {
    if (
      !/\.(?:kt|java|js|jsx|ts|tsx|rs|c|cc|cpp|h|hpp|cs|py|go|gradle|kts|xml|json|sh)$/i.test(
        file,
      )
    )
      continue;
    try {
      const issue = placeholderIssue(readTextFile(file));
      if (issue) issues.push({ path: file, issue });
    } catch {
      /* binary or unreadable file */
    }
  }
  const gitRoot = await runShell('git rev-parse --is-inside-work-tree');
  if (gitRoot.code === 0 && gitRoot.stdout.trim() === 'true') {
    const diff = await runShell('git diff --check');
    if (diff.code !== 0 && (diff.stdout || diff.stderr)) {
      issues.push({
        path: 'git diff --check',
        issue: truncate(`${diff.stdout}${diff.stderr}`, 8000),
      });
    }
  }
  let build = {
    command: '',
    ok: null,
    skipped: true,
    output: '',
  };
  if (input.build !== false) {
    const command =
      String(input.command || '').trim() || defaultVerifyCommand();
    if (command) {
      build = { command, ok: null, skipped: false, output: '' };
      const result = await runShell(command, 300000);
      build.ok = result.code === 0;
      build.output = truncate(
        `${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`,
        20000,
      );
      if (
        !build.ok &&
        /(?:command not found|not found|No such file|java: not found|ENOENT)/i.test(
          build.output,
        )
      ) {
        build.skipped = true;
        build.reason = 'toolchain unavailable';
      }
    } else {
      build.reason = 'no build system detected';
    }
  } else {
    build.reason = 'build disabled by request';
  }
  return JSON.stringify(
    {
      passed: issues.length === 0 && build.ok !== false,
      files,
      issues,
      build,
    },
    null,
    2,
  );
}

function conversationalFallback(task, reason) {
  const text = String(task || '').trim();
  const lower = text.toLowerCase();
  const brief = buildRepoBrief();
  const askAboutRepo =
    /\b(repo|repository|project|workspace|codebase|this app|what is it|what does it do)\b/.test(
      lower,
    ) || /\b(tell me|explain|describe|summar)\b/.test(lower);
  let answer = `I could not reach a hosted model (${reason || 'model unavailable'}). I am still running locally, so I can inspect files, search code, scan, review, plan, and run tools without quota.`;
  if (askAboutRepo && brief) {
    answer += `\n\nHere is the local repository brief:\n\n${brief}`;
    answer +=
      '\n\nAsk me to scan, review, search, or outline a file and I can do that entirely on-device.';
  } else {
    answer +=
      '\n\nOpen-ended conversation needs a hosted model. Add a Gemini API key in Settings, or ask for a local scan, review, search, outline, or plan.';
  }
  return answer;
}

function updateTask(args) {
  const name = String(args.name || args.title || 'Rustbucket task').trim();
  const progress = Math.max(0, Math.min(100, Number(args.progress) || 0));
  const status = String(args.status || (progress >= 100 ? 'done' : 'running'));
  const id = String(
    args.id ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      'rustbucket',
  );
  const meta = path.join(WORKSPACE, '.gemini');
  fs.mkdirSync(meta, { recursive: true });
  fs.writeFileSync(
    path.join(meta, 'tasks.json'),
    JSON.stringify({
      tasks: [
        {
          id,
          name,
          description: String(args.description || 'Rustbucket task'),
          progress,
          status,
        },
      ],
    }),
  );
  return `task ${name}: ${progress}% ${status}`;
}

const mediaToolkit = createMediaToolkit({
  workspace: WORKSPACE,
  inside,
  recordArtifact,
  runShell,
});

const toolkit = createToolkit({
  workspace: WORKSPACE,
  inside,
  truncate,
  recordArtifact,
  runShell,
  runRustbucket,
  updateTask,
  data,
});

async function executeTool(name, args) {
  const input = args && typeof args === 'object' ? args : {};
  const issue = placeholderIssue(mutationContent(name, input));
  if (issue) {
    return `error: rejected by the anti-placeholder policy: ${issue}. Write the complete implementation, with no TODO, stub, or omitted code.`;
  }
  const output = await executeToolInner(name, input);
  recordMutation(name, input, output);
  recordVerification(name, input, output);
  return output;
}

async function executeToolInner(name, args) {
  if (toolkit.has(name)) return toolkit.execute(name, args);
  if (mediaToolkit.has(name)) return mediaToolkit.execute(name, args);
  const input = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'list_files': {
      const out = [];
      listFiles(pathArg(input), out, 0);
      return out.join('\n') || '(empty directory)';
    }
    case 'read_file': {
      const source = readTextFile(pathArg(input));
      const lines = source.split('\n');
      const offset = Math.max(1, Number(input.offset) || 1);
      const limit = Math.max(1, Math.min(5000, Number(input.limit) || 2000));
      const end = Math.min(lines.length, offset + limit - 1);
      return truncate(
        lines
          .slice(offset - 1, end)
          .map((text, index) => `${offset + index}: ${text}`)
          .join('\n'),
        200_000,
      );
    }
    case 'write_file': {
      const absolute = inside(pathArg(input));
      const content = String(
        input.content != null
          ? input.content
          : input.contents != null
            ? input.contents
            : '',
      );
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, content);
      recordArtifact(absolute);
      return `wrote ${relative(absolute)} (${Buffer.byteLength(content)} bytes)`;
    }
    case 'show_file': {
      const absolute = inside(pathArg(input));
      const record = recordArtifact(absolute);
      return record
        ? `showing ${record.path} (${record.kind})`
        : `not a file: ${pathArg(input)}`;
    }
    case 'run_shell': {
      const command = String(input.command || input.cmd || '').trim();
      if (!command) throw new Error('command is required');
      const result = await runShell(command);
      return truncate(
        `exit ${result.code}\n${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`,
      );
    }
    case 'rustbucket_scan':
      return truncate(await runRustbucket('scan'));
    case 'rustbucket_review':
      return truncate(await runRustbucket('review'));
    case 'rustbucket_deep': {
      const task = String(input.task || input.prompt || 'deep static review');
      return truncate(await runRustbucket('deep', ['--task', task]));
    }
    case 'rustbucket_subagents': {
      const task = String(
        input.task || input.prompt || 'review this workspace',
      );
      const [rust, cpp] = await Promise.all([
        runRustbucket('subagents', ['--task', task]),
        runCpp('subagents'),
      ]);
      return truncate(`${rust}\n\n${cpp}`);
    }
    case 'rustbucket_fix':
      return truncate(await runRustbucket('fix'));
    case 'rustbucket_cpp_index':
      return truncate(await runCpp('index', ['--json']));
    case 'rustbucket_cpp_search': {
      const query = String(input.query || '').trim();
      if (!query) throw new Error('query is required');
      return truncate(
        await runCpp('search', [
          '--query',
          query,
          '--limit',
          String(Math.max(1, Math.min(200, Number(input.limit) || 30))),
          '--json',
        ]),
      );
    }
    case 'rustbucket_cpp_symbols': {
      const query = String(input.query || '').trim();
      return truncate(
        await runCpp('symbols', [
          '--query',
          query,
          '--limit',
          String(Math.max(1, Math.min(500, Number(input.limit) || 80))),
          '--json',
        ]),
      );
    }
    case 'rustbucket_cpp_diff': {
      const a = String(input.a || input.from || '').trim();
      const b = String(input.b || input.to || '').trim();
      if (!a || !b) throw new Error('a and b are required');
      return truncate(
        await runCpp('diff', ['--a', inside(a), '--b', inside(b)]),
      );
    }
    case 'verify_symbols':
      return verifySymbols(input);
    case 'file_context':
      return fileContext(input);
    case 'project_profile':
      return projectProfile();
    case 'verify_patch':
      return verifyPatch(input);
    case 'update_task':
      return updateTask(input);
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

const BASE_TOOLS = [
  {
    name: 'list_files',
    description:
      'List files in the workspace, recursively. Use this before reading code.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Directory relative to the workspace.',
        },
      },
    },
  },
  {
    name: 'read_file',
    description:
      'Read a UTF-8 text file with 1-based line numbers. Use offset and limit for large files.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'File path relative to the workspace.',
        },
        offset: {
          type: 'NUMBER',
          description: 'First line to return, 1-based.',
        },
        limit: {
          type: 'NUMBER',
          description: 'Maximum lines to return, up to 5000.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'verify_symbols',
    description:
      'Ground-truth check: confirm that package names, classes, methods, or identifiers exist in the workspace before using them. Returns exact declarations and references, or ok=false.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbols: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Names to verify.',
        },
        symbol: {
          type: 'STRING',
          description: 'A single name to verify when symbols is omitted.',
        },
      },
    },
  },
  {
    name: 'file_context',
    description:
      'Show numbered lines around a target line or symbol, plus every call site. Use before patching to find exact injection and integration points.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'File path relative to the workspace.',
        },
        line: {
          type: 'NUMBER',
          description: 'Target line, 1-based.',
        },
        symbol: {
          type: 'STRING',
          description: 'Find the line containing this symbol.',
        },
        radius: {
          type: 'NUMBER',
          description: 'Lines before and after the target, default 50.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'project_profile',
    description:
      'Report the workspace dependency and UI graph: manifests, languages, Compose vs XML vs ImGui, JNI or reflection bridges, and build systems.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'verify_patch',
    description:
      'Mandatory delivery gate after edits: scan changed files for placeholders, run git diff --check, then compile or test the project. Returns passed=true only when the checks pass or no toolchain is available.',
    parameters: {
      type: 'OBJECT',
      properties: {
        build: {
          type: 'BOOLEAN',
          description: 'Run the detected build or test command. Default true.',
        },
        command: {
          type: 'STRING',
          description: 'Override the verification command.',
        },
      },
    },
  },
  {
    name: 'write_file',
    description: 'Create or replace a text file in the workspace.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'File path relative to the workspace.',
        },
        content: { type: 'STRING', description: 'Complete file content.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'show_file',
    description:
      'Show a generated or existing file in the chat as a download/preview card. Use this for every image or file the user should see.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'File path relative to the workspace.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'run_shell',
    description:
      'Run a shell command in the workspace. Use for builds, tests, git, and inspecting output.',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: { type: 'STRING', description: 'Shell command to run.' },
      },
      required: ['command'],
    },
  },
  {
    name: 'rustbucket_scan',
    description:
      'Run the native Rustbucket scanner for a fast file/language/TODO map.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'rustbucket_review',
    description:
      'Run the native Rustbucket review for high-signal risk findings.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'rustbucket_deep',
    description:
      'Run Rustbucket deep local reasoning: runtime-shape analysis, bug hypotheses, and proving checks. No hosted model required.',
    parameters: {
      type: 'OBJECT',
      properties: {
        task: { type: 'STRING', description: 'What to reason about.' },
      },
    },
  },
  {
    name: 'rustbucket_subagents',
    description:
      'Spawn up to 20 local sub-agents (10 Rust + 10 C++) for parallel bug, security, performance, test, build, data, docs, and review analysis.',
    parameters: {
      type: 'OBJECT',
      properties: {
        task: { type: 'STRING', description: 'Goal for the sub-agents.' },
      },
    },
  },
  {
    name: 'rustbucket_fix',
    description: 'Run the native Rustbucket safe whitespace fixes.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'rustbucket_cpp_index',
    description:
      'Run the native C++ helper index for fast file/language metrics.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'rustbucket_cpp_search',
    description:
      'Run the native C++ token search over the workspace. Fast fallback when the JS index is cold.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING' },
        limit: { type: 'NUMBER' },
      },
      required: ['query'],
    },
  },
  {
    name: 'rustbucket_cpp_symbols',
    description: 'Run the native C++ symbol scan.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING' },
        limit: { type: 'NUMBER' },
      },
    },
  },
  {
    name: 'rustbucket_cpp_diff',
    description: 'Run the native C++ line diff between two workspace files.',
    parameters: {
      type: 'OBJECT',
      properties: {
        a: { type: 'STRING' },
        b: { type: 'STRING' },
      },
      required: ['a', 'b'],
    },
  },
  {
    name: 'update_task',
    description: 'Update the live task card shown by the Android UI.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING' },
        description: { type: 'STRING' },
        progress: { type: 'NUMBER' },
        status: { type: 'STRING', enum: ['running', 'done'] },
      },
      required: ['name'],
    },
  },
];

const TOOLS = BASE_TOOLS.concat(toolkit.tools, mediaToolkit.tools);

const SYSTEM = [
  'You are Rustbucket, a standalone autonomous coding and research agent running directly on Android.',
  'You do not use Gemini CLI and you must not ask for or use it. Work with the tools provided.',
  'GROUND TRUTH PROTOCOL: never write a package, class, function, method, variable, or resource name until verify_symbols or search_symbols confirms it exists in this workspace. If a symbol is not found, read the real file with file_context before writing anything.',
  'Before any patch, call project_profile and file_context. Identify the exact existing call site, lifecycle hook, navigation entry, render loop, or event bus that the change must connect to. Never deliver a standalone file in a vacuum.',
  'After every edit, call verify_patch. It scans changed files for placeholders, runs git diff --check, and compiles or tests the project. If it fails, fix the failure and run it again. Do not claim success without a passing check.',
  'ANTI-PLACEHOLDER POLICY: write complete implementations. TODO, FIXME, HACK, insert logic here, your code here, omitted-code ellipses, unimplemented!(), todo!(), and stub returns are rejected automatically.',
  'PLATFORM SAFETY: an unprivileged Android app cannot write oom_score_adj, kernel tunables, or other root-only paths. Prefer Android APIs and user-space fallbacks; never claim a privileged write will work.',
  'Use list_files, read_file, search_text, verify_symbols, file_context, project_profile, and rustbucket_symbols to understand code; write_file, search_replace, and the edit tools to change it; verify_patch, run_tests, and run_build for verification.',
  'Use web_search and web_fetch for research. Use csharp_project/unity_script/godot_project/monogame_project for 2D or 3D work.',
  'Rustbucket Search is your fast code index: rustbucket_search, search_text, search_symbols, rustbucket_outline, and rustbucket_metrics.',
  'Use rustbucket_cpp_index, rustbucket_cpp_search, rustbucket_cpp_symbols, and rustbucket_cpp_diff for the native C++ hot path. The local Rust brain can scan, review, plan, search, and generate without a hosted model.',
  'Use rustbucket_deep for deep local reasoning and rustbucket_subagents for 20 parallel reviewers. Use the rb_* tools for text, files, images, chat, GitHub, and static analysis; they run locally and do not need a hosted model.',
  'Write complete files, not fragments. For long files, write the first complete chunk with write_file and append the remaining complete chunks with append_file. Never leave placeholders or truncated code.',
  'Create real media with create_image, create_chart, and create_video. Call show_file for every generated file, image, chart, or video the user should see.',
  'Continue working through as many tool calls as the task needs. Do not stop early or invent a tool-call limit; finish the task, verify it, then answer.',
  'Call show_file for every generated file or image the user should see. Use update_task for multi-step work.',
  'Do not claim a check passed unless you actually ran it. Finish with a concise summary of changed files and checks.',
].join(' ');

function requestModel(contents, model, system) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      contents,
      systemInstruction: { parts: [{ text: system || SYSTEM }] },
      tools: [{ functionDeclarations: TOOLS }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { temperature: 0.15, maxOutputTokens: 32768 },
    });
    const base =
      process.env.RUSTBUCKET_API_BASE ||
      'https://generativelanguage.googleapis.com';
    let url;
    try {
      url = new URL(
        `/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        base,
      );
    } catch (error) {
      reject(error);
      return;
    }
    const transport = url.protocol === 'http:' ? http : https;
    const request = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'x-goog-api-key': API_KEY,
        },
      },
      (response) => {
        let raw = '';
        response.on('data', (chunk) => {
          raw = (raw + String(chunk)).slice(0, 8 * 1024 * 1024);
        });
        response.on('end', () => {
          let parsed;
          try {
            parsed = JSON.parse(raw || '{}');
          } catch {
            reject(
              new Error(
                `Model returned invalid JSON (HTTP ${response.statusCode}).`,
              ),
            );
            return;
          }
          if (
            !response.statusCode ||
            response.statusCode < 200 ||
            response.statusCode >= 300
          ) {
            const message =
              (parsed.error && (parsed.error.message || parsed.error.status)) ||
              `HTTP ${response.statusCode}`;
            const error = new Error(`Rustbucket model error: ${message}`);
            error.status = response.statusCode;
            error.body = raw;
            reject(error);
            return;
          }
          resolve(parsed);
        });
      },
    );
    request.setTimeout(180000, () =>
      request.destroy(new Error('Rustbucket model timed out.')),
    );
    request.on('error', reject);
    request.write(body);
    request.end();
  });
}

function imagePart(attachment) {
  if (!attachment || !attachment.path || !attachment.isImage) return null;
  try {
    const absolute = path.resolve(WORKSPACE, String(attachment.path));
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return null;
    const ext = path.extname(absolute).toLowerCase();
    if (ext === '.svg') return null;
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.gif'
            ? 'image/gif'
            : ext === '.bmp'
              ? 'image/bmp'
              : 'image/jpeg';
    return {
      text: `Attached image: ${attachment.name || path.basename(absolute)}`,
      inlineData: {
        mimeType: mime,
        data: fs.readFileSync(absolute).toString('base64'),
      },
    };
  } catch {
    return null;
  }
}

function isFallbackError(error) {
  const status = Number(error && error.status) || 0;
  if (status === 401 || status === 403) return false;
  const message = String((error && error.message) || error || '');
  return (
    status === 404 ||
    status === 408 ||
    status === 429 ||
    status >= 500 ||
    /high demand|quota|resource_exhausted|overloaded|not found|no quota|limit:\s*0|unsupported model|not available|temporarily/i.test(
      message,
    )
  );
}

function friendlyError(error) {
  const message = String(
    (error && error.message) || error || 'Rustbucket failed.',
  );
  if (
    /high demand|quota|resource_exhausted|overloaded|limit:\s*0|\b429\b|\b503\b/i.test(
      message,
    )
  ) {
    return `Rustbucket tried ${MODEL_CHAIN.join(', ')} and the hosted models were rate-limited or unavailable. The local Rust brain also could not finish this request. Try a scan, review, search, or plan locally, or add a paid API key in Settings → API key.`;
  }
  return message;
}

function textAttachmentPart(attachment) {
  if (!attachment || !attachment.path || attachment.isImage) return null;
  try {
    const absolute = path.resolve(WORKSPACE, String(attachment.path));
    const rel = path.relative(WORKSPACE, absolute);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size > 64 * 1024) return null;
    const text = fs.readFileSync(absolute, 'utf8');
    return `Attached file: ${attachment.name || path.basename(absolute)}\n\n${text}`;
  } catch {
    return null;
  }
}

async function emitText(text) {
  const value = String(text || '');
  if (!value) return;
  for (let offset = 0; offset < value.length; offset += 180) {
    post({
      type: 'message',
      role: 'assistant',
      content: value.slice(offset, offset + 180),
    });
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
}

function wantsChecks(task) {
  return /^(?:please\s+)?(?:run|execute)\s+(?:the\s+)?(?:tests?|build|checks?)\b/i.test(
    String(task || '').trim(),
  );
}
function wantsApplyFix(task) {
  return /^(?:please\s+)?(?:fix|clean)\s+whitespace\b/i.test(
    String(task || '').trim(),
  );
}

function localMediaRequest(task) {
  const lower = String(task || '').toLowerCase();
  const kind = /\bvideo\b|\banimation\b/.test(lower)
    ? 'create_video'
    : /\bchart\b|\bgraph\b/.test(lower)
      ? 'create_chart'
      : /\bimage\b|\bpicture\b|\bdraw\b/.test(lower)
        ? 'create_image'
        : null;
  if (!kind) return null;
  const extension =
    kind === 'create_video' ? 'mp4' : kind === 'create_chart' ? 'png' : 'png';
  const pathMatch = String(task).match(
    /(?:to|at|path|file)\s+[`'"]?([^\s`'"]+\.(?:png|jpe?g|gif|webp|svg|mp4|webm|avi))[`'"]?/i,
  );
  const pathValue =
    (pathMatch && pathMatch[1]) || `generated/rustbucket-local.${extension}`;
  const args = {
    path: pathValue,
    prompt: String(task || '').slice(0, 240),
    text:
      String(task || '')
        .replace(/^.*?(?:image|picture|chart|video|animation)\s*/i, '')
        .slice(0, 80) || 'RUSTBUCKET',
    width: kind === 'create_video' ? 320 : 768,
    height: kind === 'create_video' ? 180 : 768,
  };
  if (kind === 'create_chart') {
    const values = (String(task).match(/-?\d+(?:\.\d+)?/g) || [])
      .map(Number)
      .filter((value) => Number.isFinite(value))
      .slice(0, 12);
    args.values = values.length ? values : [3, 7, 5, 9, 4, 8];
  }
  return { name: kind, args };
}

function localCommandRequest(task) {
  const match = String(task || '')
    .trim()
    .match(
      /^(?:please\s+)?(?:run|execute)\s+(?:the\s+)?(tests?|build|checks?)\b/i,
    );
  if (!match) return null;
  const word = match[1].toLowerCase();
  return word === 'build' ? 'run_build' : 'run_tests';
}

async function localAnswer(task, reason = '') {
  const command = localCommandRequest(task);
  if (command) {
    let output;
    try {
      output = await executeTool(command, {});
    } catch (error) {
      output = `local command failed: ${error && error.message ? error.message : error}`;
    }
    await emitText(output);
    post({
      type: 'notice',
      message: 'Ran locally by Rustbucket; no model quota used.',
    });
    post({ type: 'result', status: 'success' });
    return;
  }
  const fallbackMode = /no api key|model unavailable/i.test(
    String(reason || ''),
  );
  if (fallbackMode && !localIntent(task)) {
    const answer = conversationalFallback(task, reason);
    await emitText(answer);
    post({
      type: 'notice',
      message: 'Answered locally; no hosted model was available.',
    });
    post({ type: 'result', status: 'success' });
    return;
  }
  const media = localMediaRequest(task);
  if (media) {
    const start = pendingArtifacts.length;
    let output;
    try {
      output = await mediaToolkit.execute(media.name, media.args);
    } catch (error) {
      output = `local media error: ${error && error.message ? error.message : error}`;
    }
    const artifacts = pendingArtifacts.slice(start);
    post({ type: 'tool_result', output, artifacts });
    await emitText(output);
    post({
      type: 'notice',
      message: 'Created locally by Rustbucket; no model quota used.',
    });
    post({ type: 'result', status: 'success' });
    return;
  }
  const deepWanted =
    /\b(deep|reason|static|bug|review|audit|wouldn'?t work|would not work|game|app|100%|accuracy)\b/i.test(
      task,
    );
  const local = deepWanted
    ? {
        answer: await runRustbucket('deep', ['--task', String(task)]),
        plan: [],
        findings: [],
        matches: [],
      }
    : await runNativeBrain(task, {
        runChecks: wantsChecks(task),
        applyFix: wantsApplyFix(task),
      });
  let answer = String((local && local.answer) || '').trim();
  if (!answer) {
    answer =
      'Rustbucket local brain could not read the workspace. Check that the workspace is accessible and try a scan or search.';
  }
  if (reason) answer = `Rustbucket local brain (${reason})\n\n${answer}`;
  const generated = answer.match(/(?:^|\n)generated\s+([^\s`]+)/i);
  if (generated) {
    try {
      const record = recordArtifact(inside(generated[1]));
      if (record) {
        post({
          type: 'tool_result',
          output: `generated ${record.path}`,
          artifacts: [record],
        });
      }
    } catch {
      /* generated file is best-effort */
    }
  }
  await emitText(answer);
  post({
    type: 'notice',
    message: 'Answered by Rustbucket local brain; no model quota used.',
  });
  post({ type: 'result', status: 'success' });
}

function localFallbackWorthy(error) {
  const status = Number(error && error.status) || 0;
  const message = String((error && error.message) || error || '');
  return (
    status >= 400 ||
    /model|quota|rate|429|503|timed out|network|socket|ECONN|API key|high demand|overloaded|unavailable|blocked|safety|deadline|45 minutes/i.test(
      message,
    )
  );
}

async function main() {
  const promptText = String(data.prompt || '').trim();
  const localOnly =
    data.localOnly === true || process.env.RUSTBUCKET_LOCAL_ONLY === '1';
  if (localOnly || localIntent(promptText)) {
    await localAnswer(
      promptText,
      localOnly ? 'local-only mode' : 'local intent detected',
    );
    return;
  }
  if (!API_KEY) {
    await localAnswer(promptText, 'no API key configured');
    return;
  }
  const contents = [];
  const history = Array.isArray(data.history) ? data.history : [];
  for (const item of history.slice(-24)) {
    const prompt = String((item && item.prompt) || '').trim();
    const answer = String((item && item.answer) || '').trim();
    if (prompt) contents.push({ role: 'user', parts: [{ text: prompt }] });
    if (answer) contents.push({ role: 'model', parts: [{ text: answer }] });
  }
  const userParts = [{ text: String(data.prompt || '') }];
  const attachments = Array.isArray(data.attachments)
    ? data.attachments.slice(0, 8)
    : [];
  for (const attachment of attachments) {
    const part = imagePart(attachment);
    if (part) {
      userParts.push({ text: part.text }, { inlineData: part.inlineData });
      continue;
    }
    const textPart = textAttachmentPart(attachment);
    if (textPart) userParts.push({ text: textPart });
  }
  contents.push({ role: 'user', parts: userParts });

  const gameRequest =
    /\b(2d|3d|game|unity|godot|monogame|shader|sprite|mesh|gltf)\b/i.test(
      String(data.prompt || ''),
    );
  const repoBrief = buildRepoBrief();
  const contextInstruction = repoBrief
    ? `\n\nLocal workspace brief (already read from disk; use it, do not merely repeat it):\n${repoBrief}`
    : '';
  const system = gameRequest
    ? `${SYSTEM} This request is 2D or 3D work: use the C# tools (csharp_project, unity_script, godot_project, monogame_project, shader_file) instead of inventing another stack.${contextInstruction}`
    : `${SYSTEM}${contextInstruction}`;
  let finalText = '';
  let modelIndex = 0;
  let gateRuns = 0;
  const deadline = Date.now() + MAX_RUNTIME_MS;
  try {
    for (let step = 0; ; step++) {
      if (Date.now() > deadline) {
        throw new Error(
          'Rustbucket stopped after 45 minutes. Ask it to continue from the current workspace state.',
        );
      }
      let response;
      let lastError;
      for (let attempt = modelIndex; attempt < MODEL_CHAIN.length; attempt++) {
        try {
          response = await requestModel(contents, MODEL_CHAIN[attempt], system);
          modelIndex = attempt;
          break;
        } catch (error) {
          lastError = error;
          if (!isFallbackError(error) || attempt === MODEL_CHAIN.length - 1)
            throw error;
          note(
            `[rustbucket] ${MODEL_CHAIN[attempt]} unavailable: ${error.message}`,
          );
          post({
            type: 'notice',
            message: `Rustbucket switched to ${MODEL_CHAIN[attempt + 1]} because ${MODEL_CHAIN[attempt]} was unavailable.`,
          });
        }
      }
      if (!response)
        throw lastError || new Error('Rustbucket could not reach a model.');
      const blocked =
        response.promptFeedback && response.promptFeedback.blockReason;
      if (blocked) throw new Error(`Rustbucket request blocked: ${blocked}`);
      const candidate = response.candidates && response.candidates[0];
      if (!candidate)
        throw new Error('Rustbucket model returned no candidates.');
      const parts = (candidate.content && candidate.content.parts) || [];
      const calls = parts.filter((part) => part && part.functionCall);
      const text = parts
        .filter((part) => part && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
        .trim();
      if (!calls.length) {
        if (changedThisTurn && !verifiedThisTurn && gateRuns < 2) {
          gateRuns++;
          post({
            type: 'notice',
            message:
              'Verification gate: files changed without a passing build or test. Running verify_patch now.',
          });
          let verification = '';
          post({
            type: 'tool_use',
            tool_name: 'verify_patch',
            parameters: { build: true },
          });
          try {
            verification = await executeTool('verify_patch', { build: true });
          } catch (error) {
            verification = `error: ${error && error.message ? error.message : error}`;
          }
          post({
            type: 'tool_result',
            output: truncate(verification),
            artifacts: [],
          });
          let parsed = null;
          try {
            parsed = JSON.parse(verification);
          } catch {
            parsed = null;
          }
          if (!parsed || parsed.passed === false) {
            verifiedThisTurn = false;
            contents.push({
              role: 'user',
              parts: [
                {
                  text: `Automatic verification gate failed. Fix the reported problems, then run verify_patch again. Do not deliver unverified or placeholder code.

${verification}`,
                },
              ],
            });
            continue;
          }
          verifiedThisTurn = true;
          contents.push({
            role: 'user',
            parts: [
              {
                text: `Automatic verification gate passed. Summarize the changed files and the checks that ran.

${verification}`,
              },
            ],
          });
          continue;
        }
        if (changedThisTurn && !verifiedThisTurn && gateRuns >= 2) {
          post({
            type: 'notice',
            message:
              'Verification still failed after two automatic checks. The final answer is marked unverified.',
          });
          finalText = `Warning: the verification gate did not pass. Treat these changes as unverified until the build or test failure is fixed.\n\n${
            text ||
            finalText ||
            'Rustbucket finished without a written summary.'
          }`;
          break;
        }
        finalText =
          text || finalText || 'Rustbucket finished without a written summary.';
        break;
      }
      contents.push({ role: 'model', parts });
      if (text) {
        finalText = text;
        await emitText(text.endsWith('\n') ? text : `${text}\n`);
      }
      const responses = [];
      for (const part of calls) {
        const call = part.functionCall;
        const name = String(call.name || 'tool');
        const args =
          call.args && typeof call.args === 'object' ? call.args : {};
        post({ type: 'tool_use', tool_name: name, parameters: args });
        const artifactStart = pendingArtifacts.length;
        let output;
        try {
          output = truncate(await executeTool(name, args));
        } catch (error) {
          output = `error: ${error && error.message ? error.message : error}`;
        }
        post({
          type: 'tool_result',
          output,
          artifacts: pendingArtifacts.slice(artifactStart),
        });
        responses.push({
          functionResponse: { name, response: { result: output } },
        });
      }
      contents.push({ role: 'user', parts: responses });
    }
    if (!finalText)
      finalText = 'Rustbucket finished without a final written summary.';
    await emitText(finalText);
    post({ type: 'result', status: 'success' });
  } catch (error) {
    if (localFallbackWorthy(error)) {
      note(
        `[rustbucket] model path failed: ${error && error.message ? error.message : error}`,
      );
      await localAnswer(promptText, 'model unavailable; local fallback');
      return;
    }
    throw error;
  }
}

process.env.GEMINI_WORKSPACE = WORKSPACE;
process.env.AGENT_CWD = WORKSPACE;
process.env.PWD = WORKSPACE;
process.env.RUSTBUCKET_ACTIVE = '1';

main().catch((error) => {
  note(`[rustbucket] ${error && error.stack ? error.stack : error}`);
  fail(friendlyError(error));
});
