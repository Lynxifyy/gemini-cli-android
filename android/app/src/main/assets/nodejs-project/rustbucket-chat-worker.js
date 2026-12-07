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

function runShell(command) {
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
    const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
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

function runRustbucket(action) {
  const bin = path.join(
    String(data.tools || process.env.GEMINI_TOOLS_BIN || ''),
    'rustbucket-native',
  );
  if (!fs.existsSync(bin)) {
    return `Rustbucket native tool is not installed at ${bin}. Use the file and shell tools instead.`;
  }
  const args = [action, '--workspace', WORKSPACE];
  if (action === 'scan') args.push('--json');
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
  if (toolkit.has(name)) return toolkit.execute(name, args);
  if (mediaToolkit.has(name)) return mediaToolkit.execute(name, args);
  const input = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'list_files': {
      const out = [];
      listFiles(pathArg(input), out, 0);
      return out.join('\n') || '(empty directory)';
    }
    case 'read_file':
      return truncate(readTextFile(pathArg(input)), 200_000);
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
    case 'rustbucket_fix':
      return truncate(await runRustbucket('fix'));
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
    description: 'Read a UTF-8 text file in the workspace.',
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
    name: 'rustbucket_fix',
    description: 'Run the native Rustbucket safe whitespace fixes.',
    parameters: { type: 'OBJECT', properties: {} },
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
  'Inspect the workspace before editing. Make focused changes, run the relevant checks, and verify the result.',
  'Use list_files, read_file, search_text, and rustbucket_symbols to understand code; write_file, search_replace, and the edit tools to change it; run_tests/run_build for verification.',
  'Use web_search and web_fetch for research. Use csharp_project/unity_script/godot_project/monogame_project for 2D or 3D work.',
  'Rustbucket Search is your fast code index: rustbucket_search, search_text, search_symbols, rustbucket_outline, and rustbucket_metrics.',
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
    return `Rustbucket could not get a model response after trying ${MODEL_CHAIN.join(', ')}. The API key has no available quota, or every model is busy. Choose another model in the model menu or add a paid API key in Settings → API key.`;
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

async function main() {
  if (!API_KEY) {
    fail('Rustbucket needs a model API key. Add one in Settings → API key.');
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
  const system = gameRequest
    ? `${SYSTEM} This request is 2D or 3D work: use the C# tools (csharp_project, unity_script, godot_project, monogame_project, shader_file) instead of inventing another stack.`
    : SYSTEM;
  let finalText = '';
  let modelIndex = 0;
  const deadline = Date.now() + MAX_RUNTIME_MS;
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
    if (!candidate) throw new Error('Rustbucket model returned no candidates.');
    const parts = (candidate.content && candidate.content.parts) || [];
    const calls = parts.filter((part) => part && part.functionCall);
    const text = parts
      .filter((part) => part && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim();
    if (!calls.length) {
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
      const args = call.args && typeof call.args === 'object' ? call.args : {};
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
    finalText =
      'Rustbucket reached the tool-call limit without a final answer.';
  await emitText(finalText);
  post({ type: 'result', status: 'success' });
}

process.env.GEMINI_WORKSPACE = WORKSPACE;
process.env.AGENT_CWD = WORKSPACE;
process.env.PWD = WORKSPACE;
process.env.RUSTBUCKET_ACTIVE = '1';

main().catch((error) => {
  note(`[rustbucket] ${error && error.stack ? error.stack : error}`);
  fail(friendlyError(error));
});
