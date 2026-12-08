'use strict';

/**
 * Gemini CLI for Android - Node bootstrap.
 *
 * Runs the bundled Gemini CLI inside nodejs-mobile and exposes a token-gated
 * /chat SSE endpoint for the native Compose UI. Each turn runs in a worker with
 * stream-json output; the terminal streams remain only for compatibility.
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const { usesGemini, workerFor, modelFor } = require('./rustbucket-engine.js');
const { Readable, Writable } = require('node:stream');
const { File } = require('node:buffer');

const ROOT = __dirname;
const CONFIG = readConfig();
const STARTED_AT = Date.now();

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  } catch (error) {
    return { port: 0, token: '', workspace: ROOT };
  }
}

function ensureDir(dir) {
  if (dir) fs.mkdirSync(dir, { recursive: true });
}

ensureDir(CONFIG.workspace);
ensureDir(CONFIG.home);
ensureDir(CONFIG.geminiHome);
ensureDir(CONFIG.tmp);
ensureDir(CONFIG.cache);
// Android has no /tmp. Keep Node's tmpdir on the app-private writable path,
// and expose the bundled BusyBox/make bin directory to every shell command.
if (CONFIG.tmp) {
  os.tmpdir = () => CONFIG.tmp;
  process.env.TMPDIR = CONFIG.tmp;
  process.env.TMP = CONFIG.tmp;
  process.env.TEMP = CONFIG.tmp;
}
if (CONFIG.path) process.env.PATH = CONFIG.path;
if (CONFIG.tools) process.env.GEMINI_TOOLS_BIN = CONFIG.tools;
if (CONFIG.workspace) process.env.GEMINI_WORKSPACE = CONFIG.workspace;
process.env.GEMINI_NODE_PORT = String(CONFIG.port);
process.env.GEMINI_NODE_TOKEN = CONFIG.token;
// clipboardy refuses to load on Android without a Termux marker.
// The WebView owns clipboard access; let the module load harmlessly.
if (!process.env.TERMUX_VERSION) process.env.TERMUX_VERSION = '0';
require('./intl-shim.js');

// Node 20+ globals used by the bundled CLI. nodejs-mobile ships Node 18.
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

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class TerminalOutput extends Writable {
  constructor(name) {
    super({ decodeStrings: false });
    this.name = name;
    this.isTTY = true;
    this.fd = 1;
    this.columns = CONFIG.columns || 80;
    this.rows = CONFIG.rows || 24;
  }

  _write(chunk, _encoding, callback) {
    try {
      broadcast(typeof chunk === 'string' ? chunk : decoder.decode(chunk));
    } catch {
      /* never let output break the CLI */
    }
    callback();
  }

  getColorDepth() {
    return 24;
  }
  hasColors() {
    return true;
  }
  getWindowSize() {
    return [this.columns, this.rows];
  }
  resize(columns, rows) {
    this.columns = columns;
    this.rows = rows;
    this.emit('resize');
  }
}

class TerminalInput extends Readable {
  constructor() {
    super();
    this.isTTY = true;
    this.isRaw = false;
    this.fd = 0;
  }

  _read() {}

  setRawMode(mode) {
    this.isRaw = !!mode;
    this.emit('rawModeChange', this.isRaw);
    return this;
  }

  setEncoding(encoding) {
    super.setEncoding(encoding);
    return this;
  }

  ref() {
    return this;
  }
  unref() {
    return this;
  }

  write(data) {
    if (!data) return;
    this.push(typeof data === 'string' ? encoder.encode(data) : data);
  }
}

const stdout = new TerminalOutput('stdout');
const stderr = new TerminalOutput('stderr');
const stdin = new TerminalInput();

Object.defineProperty(process, 'stdout', {
  value: stdout,
  configurable: true,
  writable: true,
});
Object.defineProperty(process, 'stderr', {
  value: stderr,
  configurable: true,
  writable: true,
});
Object.defineProperty(process, 'stdin', {
  value: stdin,
  configurable: true,
  writable: true,
});

// The CLI re-execs itself to tune V8 memory; nodejs-mobile is already embedded.
process.env.GEMINI_CLI_NO_RELAUNCH = '1';
process.env.GEMINI_CLI_TRUST_WORKSPACE = 'true';
process.env.GEMINI_CLI_HOME = CONFIG.geminiHome;
process.env.HOME = CONFIG.home;
process.env.TMPDIR = CONFIG.tmp;
process.env.TMP = CONFIG.tmp;
process.env.TEMP = CONFIG.tmp;
process.env.TERM = 'xterm-256color';
process.env.COLORTERM = 'truecolor';
process.env.FORCE_COLOR = '3';
process.env.SHELL = process.env.SHELL || '/system/bin/sh';
delete process.env.NO_COLOR;
delete process.env.CI;
delete process.env.EDITOR;
delete process.env.VISUAL;
if (CONFIG.apiKey) {
  process.env.GEMINI_API_KEY = CONFIG.apiKey;
  process.env.GEMINI_CLI_AUTH_OVERRIDE = 'gemini-api-key';
}

if (CONFIG.workspace && fs.existsSync(CONFIG.workspace)) {
  try {
    process.chdir(CONFIG.workspace);
  } catch {
    /* keep default cwd */
  }
}

// ---------------------------------------------------------------------------
// Output fan-out
// ---------------------------------------------------------------------------

const clients = new Set();
const replay = [];
const REPLAY_LIMIT = 1024 * 1024;
let replayBytes = 0;
let exited = false;

function broadcast(chunk) {
  if (!chunk) return;
  replay.push(chunk);
  replayBytes += chunk.length;
  while (replayBytes > REPLAY_LIMIT && replay.length > 1) {
    replayBytes -= replay.shift().length;
  }
  const frame = `data: ${JSON.stringify(chunk)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
}

function sendStatus(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
}

function reportError(prefix, error) {
  const text = `\r\n\u001b[31m[${prefix}] ${error && error.stack ? error.stack : error}\u001b[0m\r\n`;
  broadcast(text);
}

process.on('uncaughtException', (error) => reportError('fatal', error));
process.on('unhandledRejection', (error) => reportError('rejection', error));

// ---------------------------------------------------------------------------
// HTTP / SSE transport
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function authorized(req, url) {
  const token = url.searchParams.get('token') || req.headers['x-gemini-token'];
  return CONFIG.token && token === CONFIG.token;
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function serveStatic(res, pathname) {
  const relative =
    pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = path.resolve(path.join(ROOT, 'web'), relative);
  const webRoot = path.resolve(path.join(ROOT, 'web')) + path.sep;
  if (!target.startsWith(webRoot)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.readFile(target, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type':
        MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

let activeChat = null;

function sendSse(res, event, payload) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  } catch {
    /* client disconnected */
  }
}

function handleChat(req, res) {
  readBody(req, 512 * 1024)
    .then((raw) => {
      let body;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        sendJson(res, 400, { ok: false, error: 'invalid JSON body' });
        return;
      }
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        sendJson(res, 400, { ok: false, error: 'prompt is required' });
        return;
      }
      const independent = body.independent === true;
      const rustbucket = body.rustbucket === true;
      if (activeChat && !independent) {
        sendJson(res, 409, {
          ok: false,
          error: 'A chat turn is already running.',
        });
        return;
      }
      const sessionId =
        typeof body.sessionId === 'string' ? body.sessionId : '';
      const apiKey =
        typeof body.apiKey === 'string' && body.apiKey
          ? body.apiKey
          : CONFIG.apiKey;
      const model =
        typeof body.model === 'string' && body.model
          ? body.model
          : CONFIG.model;
      const approvalMode =
        typeof body.approvalMode === 'string' && body.approvalMode
          ? body.approvalMode
          : CONFIG.approvalMode;
      const mode =
        body.mode === 'task'
          ? 'task'
          : body.mode === 'rustbucket'
            ? 'rustbucket'
            : 'chat';
      const workspace =
        typeof body.workspace === 'string' && body.workspace
          ? body.workspace
          : CONFIG.workspace;
      if (workspace) {
        CONFIG.workspace = workspace;
        process.env.GEMINI_WORKSPACE = workspace;
      }
      const githubToken =
        typeof body.githubToken === 'string' ? body.githubToken : '';
      const attachments = Array.isArray(body.attachments)
        ? body.attachments
            .filter((item) => item && typeof item === 'object')
            .slice(0, 8)
        : [];
      const history = Array.isArray(body.history)
        ? body.history
            .filter((item) => item && typeof item === 'object')
            .slice(-12)
        : [];
      if (githubToken) process.env.GITHUB_TOKEN = githubToken;
      else delete process.env.GITHUB_TOKEN;

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write(': connected\n\n');

      let finished = false;
      let sawResult = false;
      let outBuffer = '';
      let errBuffer = '';
      const ping = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          /* ignore */
        }
      }, 15000);

      const useRustbucketModel = body.useModel !== false;
      const localModelUrl =
        typeof body.localModelUrl === 'string' ? body.localModelUrl.trim() : '';
      const engine = {
        mode,
        apiKey,
        useModel: useRustbucketModel,
        localModelUrl,
        model,
      };
      const workerFile = workerFor(engine);
      const workerModel = modelFor(engine);
      const worker = new Worker(path.join(ROOT, workerFile), {
        workerData: {
          bundlePath: path.join(ROOT, 'bundle', 'gemini.js'),
          prompt,
          sessionId,
          apiKey,
          model: workerModel,
          approvalMode,
          mode,
          workspace,
          githubToken,
          localFirst: body.localFirst !== false,
          useModel: useRustbucketModel,
          localModelUrl,
          subagents: body.subagents !== false,
          attachments,
          history,
          rustbucket: mode === 'rustbucket',
          geminiHome: CONFIG.geminiHome,
          home: CONFIG.home,
          tmp: CONFIG.tmp,
          path: CONFIG.path,
          tools: CONFIG.tools,
        },
      });
      if (!independent) activeChat = worker;

      const finish = (code) => {
        if (finished) return;
        finished = true;
        clearInterval(ping);
        sendSse(res, 'done', { code: typeof code === 'number' ? code : 0 });
        try {
          res.end();
        } catch {
          /* ignore */
        }
        if (activeChat === worker) activeChat = null;
        worker.terminate().catch(() => {});
      };

      const emitLine = (line) => {
        const text = line.trim();
        if (!text) return;
        let event;
        try {
          event = JSON.parse(text);
        } catch {
          sendSse(res, 'log', { text });
          return;
        }
        if (event && typeof event.type === 'string') {
          if (event.type === 'result') sawResult = true;
          sendSse(res, event.type, event);
          if (event.type === 'result') setTimeout(() => finish(0), 100);
        } else {
          sendSse(res, 'log', { text });
        }
      };

      worker.on('message', (message) => {
        if (!message || typeof message.data !== 'string') return;
        if (message.stream === 'stdout') {
          outBuffer += message.data;
          let index;
          while ((index = outBuffer.indexOf('\n')) >= 0) {
            emitLine(outBuffer.slice(0, index));
            outBuffer = outBuffer.slice(index + 1);
          }
        } else if (message.stream === 'stderr') {
          errBuffer += message.data;
          let index;
          while ((index = errBuffer.indexOf('\n')) >= 0) {
            const line = errBuffer.slice(0, index);
            errBuffer = errBuffer.slice(index + 1);
            if (line.trim()) console.error('[chat-worker]', line.trim());
          }
        }
      });
      worker.on('error', (error) => {
        sendSse(res, 'error', {
          message: error && error.message ? error.message : String(error),
        });
        finish(1);
      });
      worker.on('exit', (code) => {
        if (!finished && !sawResult && code !== 0) {
          const detail = errBuffer.trim().split(/\r?\n/).slice(-8).join('\n');
          sendSse(res, 'error', {
            message: `The CLI exited with code ${code}.${detail ? `\n${detail}` : ''}`,
          });
        }
        finish(code);
      });
      res.on('close', () => {
        if (!finished) {
          finished = true;
          clearInterval(ping);
          if (activeChat === worker) activeChat = null;
          worker.terminate().catch(() => {});
        }
      });
    })
    .catch((error) => {
      sendJson(res, 400, { ok: false, error: String(error) });
    });
}

function skillUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch {
    throw new Error('Enter a valid https skill URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Skill imports require an https URL.');
  }
  if (
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '0.0.0.0' ||
    parsed.hostname.endsWith('.local')
  ) {
    throw new Error('Skill imports cannot target a local address.');
  }
  if (parsed.hostname === 'github.com' && parsed.pathname.includes('/blob/')) {
    parsed.hostname = 'raw.githubusercontent.com';
    parsed.pathname = parsed.pathname.replace('/blob/', '/');
  }
  if (
    !['raw.githubusercontent.com', 'gist.githubusercontent.com'].includes(
      parsed.hostname,
    )
  ) {
    throw new Error('Use a raw GitHub skill URL (raw.githubusercontent.com).');
  }
  return parsed;
}

function fetchSkillText(target, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('Too many redirects.'));
      return;
    }
    const request = https.get(
      target,
      {
        headers: { 'user-agent': 'Rustbucket-Android skill importer' },
        timeout: 20000,
      },
      (response) => {
        if (
          [301, 302, 303, 307, 308].includes(response.statusCode) &&
          response.headers.location
        ) {
          response.resume();
          let next;
          try {
            next = skillUrl(
              new URL(response.headers.location, target).toString(),
            );
          } catch (error) {
            reject(error);
            return;
          }
          fetchSkillText(next, redirects + 1).then(resolve, reject);
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(
            new Error(
              `Skill download failed with HTTP ${response.statusCode}.`,
            ),
          );
          return;
        }
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
          if (body.length > 1024 * 1024) {
            request.destroy();
            reject(new Error('Skill file is larger than 1 MB.'));
          }
        });
        response.on('end', () => resolve(body));
      },
    );
    request.on('timeout', () =>
      request.destroy(new Error('Skill download timed out.')),
    );
    request.on('error', reject);
  });
}

function skillName(body, target) {
  const frontmatter = String(body).match(
    /^---\s*\n[\s\S]*?\bname:\s*["']?([A-Za-z0-9._-]+)["']?/i,
  );
  const heading = String(body).match(/^#\s+([A-Za-z0-9._ -]{2,80})$/m);
  const raw =
    (frontmatter && frontmatter[1]) ||
    (heading && heading[1]) ||
    decodeURIComponent(
      target.pathname.split('/').filter(Boolean).pop() || 'skill',
    );
  return (
    raw
      .toLowerCase()
      .replace(/\.md$/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'skill'
  );
}

async function importSkill(value) {
  const target = skillUrl(value);
  const body = await fetchSkillText(target);
  if (!body.trim()) throw new Error('The skill file is empty.');
  const name = skillName(body, target);
  const dir = path.join(CONFIG.workspace, '.agents', 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'SKILL.md');
  fs.writeFileSync(file, body);
  fs.writeFileSync(
    path.join(dir, 'source.json'),
    JSON.stringify(
      { url: target.toString(), importedAt: new Date().toISOString() },
      null,
      2,
    ),
  );
  return {
    name,
    path: path.relative(CONFIG.workspace, file),
    bytes: Buffer.byteLength(body),
  };
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://127.0.0.1');
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      pid: process.pid,
      uptime: Date.now() - STARTED_AT,
    });
    return;
  }

  // UI assets are public on loopback; terminal data and controls need the token.
  const isApi =
    url.pathname === '/events' ||
    url.pathname === '/input' ||
    url.pathname === '/resize' ||
    url.pathname === '/config' ||
    url.pathname === '/chat' ||
    url.pathname === '/restart' ||
    url.pathname === '/tool/node' ||
    url.pathname === '/skills/import' ||
    url.pathname === '/skills' ||
    url.pathname === '/tool/shell' ||
    url.pathname === '/exit';

  if (isApi && !authorized(req, url)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('forbidden');
    return;
  }

  if (url.pathname === '/events') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    if (replay.length) {
      res.write(`event: replay\ndata: ${JSON.stringify(replay.join(''))}\n\n`);
    }
    res.write(': connected\n\n');
    clients.add(res);
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* ignore */
      }
    }, 15000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  }

  if (url.pathname === '/input' && req.method === 'POST') {
    try {
      const body = JSON.parse(await readBody(req));
      if (typeof body.data === 'string') stdin.write(body.data);
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error) });
    }
    return;
  }

  if (url.pathname === '/resize' && req.method === 'POST') {
    try {
      const body = JSON.parse(await readBody(req));
      const columns = Math.max(20, Math.min(500, Number(body.cols) || 80));
      const rows = Math.max(5, Math.min(200, Number(body.rows) || 24));
      stdout.resize(columns, rows);
      stderr.resize(columns, rows);
      sendJson(res, 200, { ok: true, columns, rows });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error) });
    }
    return;
  }

  if (url.pathname === '/config') {
    sendJson(res, 200, {
      version: CONFIG.version || '0.0.0',
      workspace: CONFIG.workspace,
      model: CONFIG.model || '',
      approvalMode: CONFIG.approvalMode || 'default',
      hasApiKey: Boolean(CONFIG.apiKey),
      node: process.version,
      platform: process.platform,
    });
    return;
  }

  if (url.pathname === '/skills' && req.method === 'GET') {
    const root = path.join(CONFIG.workspace, '.agents', 'skills');
    let skills = [];
    try {
      skills = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => {
          const file = path.join(root, entry.name, 'SKILL.md');
          return {
            name: entry.name,
            path: path.relative(CONFIG.workspace, file),
            bytes: fs.existsSync(file) ? fs.statSync(file).size : 0,
          };
        });
    } catch {
      /* no skills yet */
    }
    sendJson(res, 200, { ok: true, skills });
    return;
  }

  if (url.pathname === '/skills/import' && req.method === 'POST') {
    try {
      const body = JSON.parse(await readBody(req, 64 * 1024));
      const result = await importSkill(body.url);
      sendJson(res, 200, { ok: true, ...result });
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: String(error && error.message ? error.message : error),
      });
    }
    return;
  }

  if (url.pathname === '/chat' && req.method === 'POST') {
    handleChat(req, res);
    return;
  }

  if (url.pathname === '/tool/shell') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'POST required' });
      return;
    }
    readBody(req, 256 * 1024)
      .then((raw) => {
        let body;
        try {
          body = JSON.parse(raw || '{}');
        } catch {
          sendJson(res, 400, { ok: false, error: 'invalid JSON body' });
          return;
        }
        const command =
          typeof body.command === 'string' ? body.command.trim() : '';
        if (!command) {
          sendJson(res, 400, { ok: false, error: 'command is required' });
          return;
        }
        const cwd =
          typeof body.cwd === 'string' && body.cwd
            ? body.cwd
            : CONFIG.workspace;
        const rustterm = path.join(CONFIG.tools || '', 'rustterm');
        if (CONFIG.tools && fs.existsSync(rustterm)) {
          const native = spawn(
            rustterm,
            ['--command', command, '--cwd', cwd, '--timeout', '120'],
            { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
          );
          let output = '';
          let nativeErr = '';
          let settled = false;
          const finishNative = (payload) => {
            if (settled) return;
            settled = true;
            sendJson(res, 200, payload);
          };
          native.stdout.on('data', (chunk) => {
            output = (output + String(chunk)).slice(0, 1024 * 1024);
          });
          native.stderr.on('data', (chunk) => {
            nativeErr = (nativeErr + String(chunk)).slice(0, 64 * 1024);
          });
          native.on('error', (error) => {
            finishNative({
              ok: false,
              code: 127,
              stdout: '',
              stderr: String(error.message || error),
            });
          });
          native.on('close', () => {
            try {
              finishNative(JSON.parse(output || '{}'));
            } catch {
              finishNative({
                ok: false,
                code: -1,
                stdout: output,
                stderr: nativeErr || 'rustterm returned invalid output',
              });
            }
          });
          return;
        }
        const child = spawn('/system/bin/sh', ['-c', command], {
          cwd,
          env: process.env,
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
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
        }, 120000);
        child.on('error', (error) => {
          clearTimeout(timer);
          sendJson(res, 200, {
            ok: false,
            code: 127,
            stdout,
            stderr: stderr + String(error.message || error),
          });
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          sendJson(res, 200, {
            ok: code === 0,
            code: code == null ? -1 : code,
            stdout,
            stderr,
          });
        });
      })
      .catch((error) =>
        sendJson(res, 400, { ok: false, error: String(error) }),
      );
    return;
  }

  if (url.pathname === '/tool/node') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'POST required' });
      return;
    }
    const requestedCwd = url.searchParams.get('cwd') || process.cwd();
    const toolCwd = path.resolve(requestedCwd);
    const argsFile = url.searchParams.get('argsFile');
    let toolArgv = ['node'];
    const toolRequire = require('module').createRequire(
      path.join(toolCwd, 'index.js'),
    );
    if (argsFile) {
      try {
        toolArgv = [
          'node',
          ...fs.readFileSync(argsFile, 'utf8').split('\n').filter(Boolean),
        ];
      } catch {
        /* keep a bare argv when the argument file is unavailable */
      }
    }
    readBody(req, 2 * 1024 * 1024)
      .then(async (code) => {
        let output = '';
        let failure = '';
        const capture = (...args) => {
          output +=
            args
              .map((value) => {
                if (typeof value === 'string') return value;
                try {
                  return JSON.stringify(value);
                } catch {
                  return String(value);
                }
              })
              .join(' ') + '\n';
        };
        const sandbox = {
          console: {
            log: capture,
            info: capture,
            warn: capture,
            error: capture,
          },
          require: toolRequire,
          process: {
            env: Object.assign({}, process.env, { AGENT_CWD: toolCwd }),
            argv: toolArgv,
            cwd: () => toolCwd,
            platform: process.platform,
            arch: process.arch,
            version: process.version,
            exitCode: 0,
            exit: () => {},
            kill: process.kill.bind(process),
          },
          Buffer,
          WebAssembly,
          setTimeout,
          clearTimeout,
          setInterval,
          clearInterval,
          setImmediate,
          clearImmediate,
          queueMicrotask,
          URL,
          URLSearchParams,
          TextEncoder,
          TextDecoder,
          globalThis: undefined,
        };
        sandbox.globalThis = sandbox;
        try {
          if (url.searchParams.get('check') === '1') {
            new vm.Script(code, { filename: 'gemini-node-check.js' });
          } else {
            let result = vm.runInNewContext(code, sandbox, {
              filename: 'gemini-node-eval.js',
              timeout: 30000,
            });
            if (result && typeof result.then === 'function') {
              result = await result;
            }
            if (result !== undefined) capture(result);
          }
        } catch (error) {
          failure = error && error.stack ? error.stack : String(error);
        }
        const status = failure || sandbox.process.exitCode ? 1 : 0;
        res.writeHead(200, {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(`${output}${failure}\n__GEMINI_NODE_EXIT__:${status}\n`);
      })
      .catch((error) =>
        sendJson(res, 400, { ok: false, error: String(error) }),
      );
    return;
  }

  if (url.pathname === '/restart' && req.method === 'POST') {
    sendJson(res, 200, { ok: true });
    setTimeout(() => process.exit(0), 50);
    return;
  }

  if (url.pathname === '/exit' && req.method === 'POST') {
    sendJson(res, 200, { ok: true });
    setTimeout(() => process.exit(0), 50);
    return;
  }

  if (req.method === 'GET') {
    serveStatic(res, url.pathname);
    return;
  }

  res.writeHead(404);
  res.end('not found');
});

server.on('error', (error) => reportError('server', error));
server.listen(CONFIG.port, '127.0.0.1', () => {
  const address = server.address();
  console.log(`[gemini-android] listening on ${address.port}`);
  sendStatus('ready', { port: address.port, pid: process.pid });
});

// The terminal CLI is not started at boot. /chat runs one headless turn per
// request in a worker, which keeps the app responsive and gives the native UI
// structured stream-json events instead of an ANSI terminal screen.

process.on('exit', (code) => {
  exited = true;
  sendStatus('exit', { code: code ?? 0 });
});

module.exports = { server };
