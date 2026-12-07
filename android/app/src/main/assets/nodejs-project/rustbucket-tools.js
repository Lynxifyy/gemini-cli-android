'use strict';

/*
 * Rustbucket tool catalog. Every tool is workspace-scoped and returns text
 * that can go straight back to the model. The catalog is deliberately broad:
 * code navigation, editing, git, tests, web research, archives, and C# game
 * project generation all share the same small runtime.
 */

const crypto = require('node:crypto');
const dns = require('node:dns');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { SearchIndex } = require('./rustbucket-search.js');
const { registerExtraTools } = require('./rustbucket-extra-tools.js');

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const SKIP = new Set([
  '.git',
  '.gemini',
  '.gradle',
  '.idea',
  'build',
  'dist',
  'node_modules',
  'out',
  'target',
]);

function createToolkit(ctx) {
  const root = path.resolve(ctx.workspace);
  const index = new SearchIndex(root);
  const tools = [];
  const handlers = new Map();
  const inside = (value) => ctx.inside(value);
  const truncate = (value, limit = 60000) => ctx.truncate(value, limit);
  const record = (file) => {
    try {
      ctx.recordArtifact(file);
    } catch {
      /* artifact recording is best-effort */
    }
  };
  const invalidate = () => index.invalidate();
  const abs = (value) => inside(value || '.');
  const text = (value) => String(value == null ? '' : value);

  function add(name, description, properties = {}, required = []) {
    tools.push({
      name,
      description,
      parameters: { type: 'OBJECT', properties, required },
    });
  }

  function handle(name, fn) {
    handlers.set(name, fn);
  }

  async function shell(command) {
    const result = await ctx.runShell(command);
    if (typeof result === 'string') return result;
    const stderr = result.stderr ? `\n${result.stderr}` : '';
    return `exit ${result.code}\n${result.stdout}${stderr}`;
  }

  function write(relative, content, show = true) {
    const file = abs(relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    invalidate();
    if (show) record(file);
    return file;
  }

  function listTree(target, maxDepth = 5) {
    const out = [];
    const walk = (dir, depth) => {
      if (out.length >= 1200 || depth > maxDepth) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (out.length >= 1200) return;
        if (entry.name.startsWith('.') && entry.name !== '.env.example')
          continue;
        if (entry.isDirectory() && SKIP.has(entry.name)) continue;
        const child = path.join(dir, entry.name);
        const rel = path.relative(root, child).split(path.sep).join('/');
        if (entry.isDirectory()) {
          out.push(`${rel}/`);
          walk(child, depth + 1);
        } else if (entry.isFile()) {
          out.push(`${rel} (${fs.statSync(child).size} bytes)`);
        }
      }
    };
    walk(abs(target), 0);
    return out.join('\n') || '(empty directory)';
  }

  function requestText(url, options = {}, redirects = 0) {
    return new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = new URL(String(url));
      } catch (error) {
        reject(error);
        return;
      }
      const transport = parsed.protocol === 'http:' ? http : https;
      const request = transport.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
          path: `${parsed.pathname}${parsed.search}`,
          method: options.method || 'GET',
          headers: Object.assign(
            { 'user-agent': 'Rustbucket/1.0', accept: '*/*' },
            options.headers || {},
          ),
          timeout: 30000,
        },
        (response) => {
          if (
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location &&
            redirects < 5
          ) {
            response.resume();
            resolve(
              requestText(
                new URL(response.headers.location, parsed).toString(),
                options,
                redirects + 1,
              ),
            );
            return;
          }
          let body = '';
          const limit = options.maxBytes || 2 * 1024 * 1024;
          response.on('data', (chunk) => {
            body = (body + chunk.toString('utf8')).slice(0, limit);
          });
          response.on('end', () => {
            if (
              !response.statusCode ||
              response.statusCode < 200 ||
              response.statusCode >= 300
            ) {
              reject(
                new Error(`HTTP ${response.statusCode}: ${body.slice(0, 500)}`),
              );
              return;
            }
            resolve(body);
          });
        },
      );
      request.on('timeout', () =>
        request.destroy(new Error('request timed out')),
      );
      request.on('error', reject);
      if (options.body != null) request.write(options.body);
      request.end();
    });
  }

  function requestBuffer(url, options = {}, redirects = 0) {
    return new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = new URL(String(url));
      } catch (error) {
        reject(error);
        return;
      }
      const transport = parsed.protocol === 'http:' ? http : https;
      const request = transport.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
          path: `${parsed.pathname}${parsed.search}`,
          method: options.method || 'GET',
          headers: Object.assign(
            { 'user-agent': 'Rustbucket/1.0', accept: '*/*' },
            options.headers || {},
          ),
          timeout: 30000,
        },
        (response) => {
          if (
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location &&
            redirects < 5
          ) {
            response.resume();
            resolve(
              requestBuffer(
                new URL(response.headers.location, parsed).toString(),
                options,
                redirects + 1,
              ),
            );
            return;
          }
          const chunks = [];
          let size = 0;
          const limit = options.maxBytes || 32 * 1024 * 1024;
          response.on('data', (chunk) => {
            size += chunk.length;
            if (size <= limit) chunks.push(chunk);
          });
          response.on('end', () => {
            if (
              !response.statusCode ||
              response.statusCode < 200 ||
              response.statusCode >= 300
            ) {
              reject(
                new Error(
                  `HTTP ${response.statusCode}: ${Buffer.concat(chunks).toString('utf8').slice(0, 500)}`,
                ),
              );
              return;
            }
            resolve(Buffer.concat(chunks));
          });
        },
      );
      request.on('timeout', () =>
        request.destroy(new Error('request timed out')),
      );
      request.on('error', reject);
      request.end();
    });
  }

  function stripHtml(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function decodeEntities(value) {
    return stripHtml(String(value));
  }

  function json(value) {
    return JSON.stringify(value, null, 2);
  }

  function queryJson(value, expression) {
    let current = value;
    for (const part of String(expression || '')
      .split('.')
      .filter(Boolean)) {
      if (current == null) return null;
      if (/^\d+$/.test(part)) current = current[Number(part)];
      else current = current[part];
    }
    return current;
  }

  function parseCsv(source) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (quoted) {
        if (ch === '"' && source[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch !== '\r') field += ch;
    }
    if (field || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function csharpProject(args) {
    const name =
      String(args.name || 'RustbucketGame').replace(/[^A-Za-z0-9_.-]/g, '') ||
      'RustbucketGame';
    const requested = String(args.kind || 'console').toLowerCase();
    const kind = /unity/.test(requested)
      ? 'unity'
      : /godot/.test(requested)
        ? 'godot'
        : /mono/.test(requested)
          ? 'monogame'
          : /2d|3d|game/.test(requested)
            ? 'unity'
            : 'console';
    const base = String(args.path || `csharp/${name}`);
    const files = [];
    if (kind.includes('unity')) {
      files.push({
        path: `${base}/Assets/Scripts/${name}.cs`,
        content: `using UnityEngine;\n\npublic class ${name} : MonoBehaviour\n{\n    void Start()\n    {\n        Debug.Log("${name} started");\n    }\n\n    void Update()\n    {\n    }\n}\n`,
      });
      files.push({
        path: `${base}/ProjectSettings/ProjectVersion.txt`,
        content: 'm_EditorVersion: 2022.3.0f1\n',
      });
    } else if (kind.includes('godot')) {
      files.push({
        path: `${base}/project.godot`,
        content:
          '; Engine configuration file.\nconfig_version=5\n\n[application]\nconfig/name="' +
          name +
          '"\n',
      });
      files.push({
        path: `${base}/Main.cs`,
        content: `using Godot;\n\npublic partial class Main : Node\n{\n    public override void _Ready()\n    {\n        GD.Print("${name} ready");\n    }\n}\n`,
      });
    } else if (kind.includes('monogame')) {
      files.push({
        path: `${base}/${name}.csproj`,
        content: `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="MonoGame.Framework.DesktopGL" Version="3.8.*" />\n    <PackageReference Include="MonoGame.Content.Builder.Task" Version="3.8.*" />\n  </ItemGroup>\n</Project>\n`,
      });
      files.push({
        path: `${base}/Game1.cs`,
        content: `using Microsoft.Xna.Framework;\nusing Microsoft.Xna.Framework.Graphics;\n\npublic class Game1 : Game\n{\n    private GraphicsDeviceManager graphics;\n\n    public Game1()\n    {\n        graphics = new GraphicsDeviceManager(this);\n        Content.RootDirectory = "Content";\n    }\n\n    protected override void Update(GameTime gameTime)\n    {\n        base.Update(gameTime);\n    }\n\n    protected override void Draw(GameTime gameTime)\n    {\n        GraphicsDevice.Clear(Color.CornflowerBlue);\n        base.Draw(gameTime);\n    }\n}\n`,
      });
    } else {
      files.push({
        path: `${base}/${name}.csproj`,
        content: `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n`,
      });
      files.push({
        path: `${base}/Program.cs`,
        content: `Console.WriteLine("${name}");\n`,
      });
    }
    for (const file of files) write(file.path, file.content);
    return `created C# ${kind} project at ${base}\n${files.map((file) => file.path).join('\n')}`;
  }

  add(
    'append_file',
    'Append text to a workspace file, creating it if needed.',
    {
      path: { type: 'STRING' },
      content: { type: 'STRING' },
    },
    ['path', 'content'],
  );
  handle('append_file', (a) => {
    const file = abs(a.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, text(a.content));
    invalidate();
    record(file);
    return `appended ${Buffer.byteLength(text(a.content))} bytes to ${path.relative(root, file)}`;
  });

  add(
    'delete_file',
    'Delete a file or empty directory in the workspace.',
    {
      path: { type: 'STRING' },
      recursive: { type: 'BOOLEAN' },
    },
    ['path'],
  );
  handle('delete_file', (a) => {
    const file = abs(a.path);
    fs.rmSync(file, { recursive: Boolean(a.recursive), force: true });
    invalidate();
    return `deleted ${path.relative(root, file)}`;
  });

  add(
    'move_file',
    'Move or rename a workspace file.',
    {
      from: { type: 'STRING' },
      to: { type: 'STRING' },
    },
    ['from', 'to'],
  );
  handle('move_file', (a) => {
    const from = abs(a.from);
    const to = abs(a.to);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    invalidate();
    return `moved ${path.relative(root, from)} -> ${path.relative(root, to)}`;
  });

  add(
    'copy_file',
    'Copy a workspace file.',
    {
      from: { type: 'STRING' },
      to: { type: 'STRING' },
    },
    ['from', 'to'],
  );
  handle('copy_file', (a) => {
    const from = abs(a.from);
    const to = abs(a.to);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    invalidate();
    record(to);
    return `copied ${path.relative(root, from)} -> ${path.relative(root, to)}`;
  });

  add(
    'make_dir',
    'Create a directory in the workspace.',
    { path: { type: 'STRING' } },
    ['path'],
  );
  handle('make_dir', (a) => {
    const dir = abs(a.path);
    fs.mkdirSync(dir, { recursive: true });
    return `created ${path.relative(root, dir)}`;
  });

  add(
    'file_info',
    'Show size, type, line count, and timestamps for a file.',
    { path: { type: 'STRING' } },
    ['path'],
  );
  handle('file_info', (a) => {
    const file = abs(a.path);
    const stat = fs.statSync(file);
    const ext = path.extname(file).slice(1).toLowerCase();
    let lines = 0;
    if (stat.isFile() && stat.size < 2 * 1024 * 1024) {
      try {
        lines = fs.readFileSync(file, 'utf8').split('\n').length;
      } catch {
        lines = 0;
      }
    }
    return json({
      path: path.relative(root, file),
      size: stat.size,
      lines,
      ext,
      directory: stat.isDirectory(),
      modified: stat.mtime.toISOString(),
    });
  });

  add('tree', 'List the workspace tree with bounded depth.', {
    path: { type: 'STRING' },
    depth: { type: 'NUMBER' },
  });
  handle('tree', (a) => listTree(a.path || '.', Number(a.depth) || 5));

  add(
    'search_text',
    'Search the workspace with Rustbucket Search (ranked token + phrase index).',
    {
      query: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
    ['query'],
  );
  handle('search_text', (a) => json(index.search(a.query, a.limit)));

  add(
    'search_regex',
    'Search source lines with a regular expression.',
    {
      pattern: { type: 'STRING' },
      flags: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
    ['pattern'],
  );
  handle('search_regex', (a) =>
    json(index.regex(a.pattern, a.flags || 'i', a.limit)),
  );

  add(
    'search_symbols',
    'Find declarations and symbols in the workspace index.',
    {
      query: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
  );
  handle('search_symbols', (a) => json(index.findSymbols(a.query, a.limit)));

  add(
    'search_replace',
    'Replace text or a regular expression across indexed files.',
    {
      query: { type: 'STRING' },
      replacement: { type: 'STRING' },
      regex: { type: 'BOOLEAN' },
      all: { type: 'BOOLEAN' },
    },
    ['query', 'replacement'],
  );
  handle('search_replace', (a) =>
    json({ changed: index.replace(a.query, a.replacement, a) }),
  );

  add(
    'read_many',
    'Read several workspace files in one call.',
    {
      paths: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    ['paths'],
  );
  handle('read_many', (a) =>
    (Array.isArray(a.paths) ? a.paths : [])
      .map((item) => {
        try {
          return `--- ${item} ---\n${fs.readFileSync(abs(item), 'utf8')}`;
        } catch (error) {
          return `--- ${item} ---\nerror: ${error.message}`;
        }
      })
      .join('\n\n'),
  );

  add(
    'write_many',
    'Write several files in one call.',
    {
      files: { type: 'ARRAY', items: { type: 'OBJECT' } },
    },
    ['files'],
  );
  handle('write_many', (a) => {
    const files = Array.isArray(a.files) ? a.files : [];
    return files
      .map((item) => {
        const file = write(item.path, text(item.content));
        return `wrote ${path.relative(root, file)}`;
      })
      .join('\n');
  });

  add(
    'replace_lines',
    'Replace an inclusive 1-based line range in a file.',
    {
      path: { type: 'STRING' },
      start: { type: 'NUMBER' },
      end: { type: 'NUMBER' },
      content: { type: 'STRING' },
    },
    ['path', 'start', 'end', 'content'],
  );
  handle('replace_lines', (a) => {
    const file = abs(a.path);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const start = Math.max(1, Number(a.start) || 1);
    const end = Math.max(start, Number(a.end) || start);
    lines.splice(start - 1, end - start + 1, text(a.content));
    write(a.path, lines.join('\n'));
    return `replaced lines ${start}-${end} in ${a.path}`;
  });

  add(
    'insert_lines',
    'Insert text before a 1-based line number.',
    {
      path: { type: 'STRING' },
      line: { type: 'NUMBER' },
      content: { type: 'STRING' },
    },
    ['path', 'line', 'content'],
  );
  handle('insert_lines', (a) => {
    const file = abs(a.path);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.splice(Math.max(0, (Number(a.line) || 1) - 1), 0, text(a.content));
    write(a.path, lines.join('\n'));
    return `inserted at ${a.path}:${a.line}`;
  });

  add(
    'delete_lines',
    'Delete an inclusive 1-based line range.',
    {
      path: { type: 'STRING' },
      start: { type: 'NUMBER' },
      end: { type: 'NUMBER' },
    },
    ['path', 'start', 'end'],
  );
  handle('delete_lines', (a) => {
    const file = abs(a.path);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const start = Math.max(1, Number(a.start) || 1);
    const end = Math.max(start, Number(a.end) || start);
    lines.splice(start - 1, end - start + 1);
    write(a.path, lines.join('\n'));
    return `deleted lines ${start}-${end} in ${a.path}`;
  });

  add(
    'format_file',
    'Format a file with the available formatter for its language.',
    { path: { type: 'STRING' } },
    ['path'],
  );
  handle('format_file', async (a) => {
    const file = abs(a.path);
    const ext = path.extname(file).slice(1).toLowerCase();
    const quoted = JSON.stringify(file);
    const command =
      ext === 'rs'
        ? `rustfmt ${quoted}`
        : ext === 'kt' || ext === 'kts'
          ? `ktlint -F ${quoted}`
          : ext === 'js' || ext === 'ts' || ext === 'tsx'
            ? `npx --yes prettier --write ${quoted}`
            : ext === 'py'
              ? `python3 -m black ${quoted}`
              : ext === 'c' ||
                  ext === 'cc' ||
                  ext === 'cpp' ||
                  ext === 'h' ||
                  ext === 'hpp'
                ? `clang-format -i ${quoted}`
                : '';
    if (!command) return `no formatter configured for .${ext}`;
    return shell(command);
  });

  add(
    'lint_file',
    'Run the available linter for a file.',
    { path: { type: 'STRING' } },
    ['path'],
  );
  handle('lint_file', (a) => {
    const file = abs(a.path);
    const ext = path.extname(file).slice(1).toLowerCase();
    const quoted = JSON.stringify(file);
    if (ext === 'rs') return shell(`cargo clippy --quiet`);
    if (ext === 'py') return shell(`python3 -m py_compile ${quoted}`);
    if (ext === 'js' || ext === 'ts')
      return shell(`npx --yes eslint ${quoted}`);
    return shell(`sh -n ${quoted}`);
  });

  add('run_tests', 'Run project tests, or a supplied test command.', {
    command: { type: 'STRING' },
  });
  handle('run_tests', (a) => shell(a.command || defaultTestCommand()));
  add('run_build', 'Run a project build, or a supplied build command.', {
    command: { type: 'STRING' },
  });
  handle('run_build', (a) => shell(a.command || defaultBuildCommand()));

  function defaultTestCommand() {
    if (fs.existsSync(path.join(root, 'Cargo.toml')))
      return 'cargo test --quiet';
    if (fs.existsSync(path.join(root, 'gradlew')))
      return './gradlew test --console=plain';
    if (fs.existsSync(path.join(root, 'package.json')))
      return 'npm test -- --runInBand';
    if (fs.existsSync(path.join(root, 'pyproject.toml')))
      return 'python3 -m pytest -q';
    if (fs.existsSync(path.join(root, 'Makefile'))) return 'make test';
    return 'echo "no test command detected"';
  }

  function defaultBuildCommand() {
    if (fs.existsSync(path.join(root, 'Cargo.toml')))
      return 'cargo build --quiet';
    if (fs.existsSync(path.join(root, 'gradlew')))
      return './gradlew assembleDebug --console=plain';
    if (fs.existsSync(path.join(root, 'package.json'))) return 'npm run build';
    if (fs.existsSync(path.join(root, 'Makefile'))) return 'make';
    return 'echo "no build command detected"';
  }

  const gitTools = {
    git_status: 'status --short --branch',
    git_diff: 'diff --stat',
    git_log: 'log --oneline -20',
    git_branch: 'branch --show-current',
  };
  for (const [name, command] of Object.entries(gitTools)) {
    add(name, `Run git ${command}.`, {});
    handle(name, () => shell(`git ${command}`));
  }

  add(
    'git_add',
    'Stage workspace paths.',
    { paths: { type: 'ARRAY', items: { type: 'STRING' } } },
    ['paths'],
  );
  handle('git_add', (a) =>
    shell(
      `git add -- ${(a.paths || []).map((item) => JSON.stringify(item)).join(' ')}`,
    ),
  );
  add(
    'git_commit',
    'Commit staged changes with a message.',
    { message: { type: 'STRING' } },
    ['message'],
  );
  handle('git_commit', (a) =>
    shell(`git commit -m ${JSON.stringify(a.message)}`),
  );
  add(
    'git_checkout',
    'Create or switch a git branch.',
    { branch: { type: 'STRING' }, create: { type: 'BOOLEAN' } },
    ['branch'],
  );
  handle('git_checkout', (a) =>
    shell(`git checkout ${a.create ? '-b ' : ''}${JSON.stringify(a.branch)}`),
  );
  add('git_stash', 'Save or restore git stash entries.', {
    action: { type: 'STRING' },
  });
  handle('git_stash', (a) =>
    shell(
      `git stash ${a.action === 'pop' ? 'pop' : a.action === 'list' ? 'list' : 'push'}`,
    ),
  );

  add('rustbucket_index', 'Build and report the Rustbucket Search index.', {});
  handle('rustbucket_index', () => json(index.metrics()));
  add(
    'rustbucket_search',
    'Fast ranked search using Rustbucket Search.',
    {
      query: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
    ['query'],
  );
  handle('rustbucket_search', (a) => json(index.search(a.query, a.limit)));
  add('rustbucket_symbols', 'List symbols from the Rustbucket Search index.', {
    query: { type: 'STRING' },
    limit: { type: 'NUMBER' },
  });
  handle('rustbucket_symbols', (a) =>
    json(index.findSymbols(a.query, a.limit)),
  );
  add(
    'rustbucket_outline',
    'Show the symbol outline for one indexed file.',
    { path: { type: 'STRING' } },
    ['path'],
  );
  handle(
    'rustbucket_outline',
    (a) => json(index.outline(a.path)) || `not indexed: ${a.path}`,
  );
  add(
    'rustbucket_deps',
    'Show dependency manifests plus the UI and native-bridge graph.',
    {},
  );
  handle('rustbucket_deps', () => {
    const names = [
      'package.json',
      'Cargo.toml',
      'pyproject.toml',
      'requirements.txt',
      'build.gradle',
      'build.gradle.kts',
      'pom.xml',
      'go.mod',
      'settings.gradle',
      'settings.gradle.kts',
      'AndroidManifest.xml',
      'app/src/main/AndroidManifest.xml',
      'android/app/src/main/AndroidManifest.xml',
    ];
    const manifests =
      names
        .map((name) => {
          const file = path.join(root, name);
          return fs.existsSync(file)
            ? `--- ${name} ---\n${fs.readFileSync(file, 'utf8').slice(0, 12000)}`
            : '';
        })
        .filter(Boolean)
        .join('\n\n') || 'no dependency manifest found';
    const ui = [];
    const bridges = [];
    const has = (pattern) => index.regex(pattern, '', 1).length > 0;
    if (has('androidx\\.compose|@Composable')) ui.push('Jetpack Compose');
    if (has('setContentView|findViewById|R\\.layout\\.'))
      ui.push('Android XML Views');
    if (has('ImGui::|imgui\\.h')) ui.push('Dear ImGui (C++)');
    if (has('JNIEXPORT|System\\.loadLibrary|external fun')) bridges.push('JNI');
    if (has('Class\\.forName|getDeclaredMethod|getDeclaredField'))
      bridges.push('Java reflection');
    return `${manifests}\n\n--- project graph ---\nUI: ${
      ui.length ? ui.join(', ') : 'unknown'
    }\nNative bridges: ${
      bridges.length ? bridges.join(', ') : 'none detected'
    }`;
  });
  add('rustbucket_todos', 'Find TODO, FIXME, HACK, and XXX comments.', {
    limit: { type: 'NUMBER' },
  });
  handle('rustbucket_todos', (a) => json(index.todos(a.limit)));
  add(
    'rustbucket_metrics',
    'Report file, line, token, symbol, and language metrics.',
    {},
  );
  handle('rustbucket_metrics', () => json(index.metrics()));

  add(
    'web_fetch',
    'Fetch a URL and return readable text.',
    { url: { type: 'STRING' }, max_bytes: { type: 'NUMBER' } },
    ['url'],
  );
  handle('web_fetch', async (a) =>
    truncate(
      stripHtml(
        await requestText(a.url, { maxBytes: a.max_bytes || 2 * 1024 * 1024 }),
      ),
    ),
  );
  add(
    'web_search',
    'Search the web through DuckDuckGo HTML and return result links/snippets.',
    { query: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['query'],
  );
  handle('web_search', async (a) => {
    const html = await requestText(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(a.query)}`,
    );
    const results = [];
    const re =
      /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while (
      (match = re.exec(html)) !== null &&
      results.length < Math.min(20, Number(a.limit) || 8)
    ) {
      results.push({ title: decodeEntities(match[2]), url: match[1] });
    }
    return results.length
      ? json(results)
      : 'no web results (search may be rate-limited)';
  });
  add(
    'http_request',
    'Send an HTTP request and return the response body.',
    {
      url: { type: 'STRING' },
      method: { type: 'STRING' },
      headers: { type: 'OBJECT' },
      body: { type: 'STRING' },
    },
    ['url'],
  );
  handle('http_request', async (a) =>
    truncate(
      await requestText(a.url, {
        method: a.method || 'GET',
        headers: a.headers || {},
        body: a.body,
      }),
    ),
  );
  add(
    'download_file',
    'Download a URL into the workspace.',
    { url: { type: 'STRING' }, path: { type: 'STRING' } },
    ['url', 'path'],
  );
  handle('download_file', async (a) => {
    const body = await requestBuffer(a.url);
    const file = write(a.path, body);
    return `downloaded ${body.length} bytes to ${path.relative(root, file)}`;
  });

  add(
    'json_query',
    'Read a JSON file and query a dot path.',
    { path: { type: 'STRING' }, query: { type: 'STRING' } },
    ['path', 'query'],
  );
  handle('json_query', (a) =>
    json(queryJson(JSON.parse(fs.readFileSync(abs(a.path), 'utf8')), a.query)),
  );
  add(
    'csv_query',
    'Read a CSV file as JSON rows, optionally filtering a column.',
    {
      path: { type: 'STRING' },
      column: { type: 'STRING' },
      equals: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
    ['path'],
  );
  handle('csv_query', (a) => {
    const rows = parseCsv(fs.readFileSync(abs(a.path), 'utf8'));
    if (!rows.length) return '[]';
    const header = rows[0];
    const records = rows
      .slice(1)
      .map((row) =>
        Object.fromEntries(
          header.map((key, i) => [key, row[i] == null ? '' : row[i]]),
        ),
      );
    const filtered = a.column
      ? records.filter((row) => String(row[a.column]) === String(a.equals))
      : records;
    return json(filtered.slice(0, Math.min(1000, Number(a.limit) || 200)));
  });

  add('zip_list', 'List a ZIP archive.', { path: { type: 'STRING' } }, [
    'path',
  ]);
  handle('zip_list', (a) => shell(`unzip -l ${JSON.stringify(abs(a.path))}`));
  add(
    'zip_extract',
    'Extract a ZIP archive into a workspace directory.',
    { path: { type: 'STRING' }, to: { type: 'STRING' } },
    ['path'],
  );
  handle('zip_extract', (a) =>
    shell(
      `unzip -o ${JSON.stringify(abs(a.path))} -d ${JSON.stringify(abs(a.to || '.'))}`,
    ),
  );
  add(
    'zip_create',
    'Create a ZIP archive from a workspace path.',
    { path: { type: 'STRING' }, output: { type: 'STRING' } },
    ['path', 'output'],
  );
  handle('zip_create', (a) =>
    shell(
      `cd ${JSON.stringify(root)} && zip -r ${JSON.stringify(abs(a.output))} ${JSON.stringify(a.path || '.')}`,
    ),
  );

  add('tar_list', 'List a tar archive.', { path: { type: 'STRING' } }, [
    'path',
  ]);
  handle('tar_list', (a) => shell(`tar -tf ${JSON.stringify(abs(a.path))}`));
  add(
    'tar_extract',
    'Extract a tar archive into a workspace directory.',
    { path: { type: 'STRING' }, to: { type: 'STRING' } },
    ['path'],
  );
  handle('tar_extract', (a) =>
    shell(
      `tar -xf ${JSON.stringify(abs(a.path))} -C ${JSON.stringify(abs(a.to || '.'))}`,
    ),
  );

  add(
    'hash_file',
    'Compute a file hash.',
    { path: { type: 'STRING' }, algorithm: { type: 'STRING' } },
    ['path'],
  );
  handle('hash_file', (a) => {
    const file = abs(a.path);
    const algorithm = ['sha256', 'sha1', 'md5'].includes(a.algorithm)
      ? a.algorithm
      : 'sha256';
    return `${algorithm} ${crypto.createHash(algorithm).update(fs.readFileSync(file)).digest('hex')}  ${path.relative(root, file)}`;
  });
  add(
    'diff_files',
    'Show a unified diff between two workspace files.',
    { a: { type: 'STRING' }, b: { type: 'STRING' } },
    ['a', 'b'],
  );
  handle('diff_files', (a) =>
    shell(`diff -u ${JSON.stringify(abs(a.a))} ${JSON.stringify(abs(a.b))}`),
  );
  add('base64_encode', 'Base64-encode text or a file.', {
    text: { type: 'STRING' },
    path: { type: 'STRING' },
  });
  handle('base64_encode', (a) =>
    a.path
      ? fs.readFileSync(abs(a.path)).toString('base64')
      : Buffer.from(text(a.text)).toString('base64'),
  );
  add(
    'base64_decode',
    'Decode base64 text into a workspace file.',
    { text: { type: 'STRING' }, path: { type: 'STRING' } },
    ['text', 'path'],
  );
  handle('base64_decode', (a) => {
    const file = write(a.path, Buffer.from(a.text, 'base64'));
    return `decoded to ${path.relative(root, file)}`;
  });

  add('env_info', 'Show safe runtime and environment information.', {});
  handle('env_info', () =>
    json({
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      cwd: root,
      memory: process.memoryUsage(),
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
          /^(PATH|HOME|TMPDIR|LANG|SHELL|GEMINI_WORKSPACE|AGENT_CWD)$/.test(
            key,
          ),
        ),
      ),
    }),
  );
  add('disk_usage', 'Show filesystem usage.', {});
  handle('disk_usage', () => shell('df -k .'));
  add('process_list', 'List processes visible to the app.', {});
  handle('process_list', () => shell('ps -A 2>/dev/null || ps'));
  add(
    'port_check',
    'Check whether a local TCP port is open.',
    { host: { type: 'STRING' }, port: { type: 'NUMBER' } },
    ['port'],
  );
  handle(
    'port_check',
    (a) =>
      new Promise((resolve) => {
        const socket = net.createConnection(
          { host: a.host || '127.0.0.1', port: Number(a.port) },
          () => {
            socket.destroy();
            resolve(`open ${a.host || '127.0.0.1'}:${a.port}`);
          },
        );
        socket.setTimeout(3000, () => {
          socket.destroy();
          resolve(`closed ${a.host || '127.0.0.1'}:${a.port}`);
        });
        socket.on('error', () =>
          resolve(`closed ${a.host || '127.0.0.1'}:${a.port}`),
        );
      }),
  );
  add('dns_lookup', 'Resolve a hostname.', { host: { type: 'STRING' } }, [
    'host',
  ]);
  handle(
    'dns_lookup',
    (a) =>
      new Promise((resolve, reject) =>
        dns.lookup(a.host, (error, address, family) => {
          if (error) reject(error);
          else resolve(`${a.host} -> ${address} (IPv${family})`);
        }),
      ),
  );
  add('uuid', 'Generate a UUID.', {});
  handle('uuid', () => crypto.randomUUID());
  add('timestamp', 'Show the current UTC timestamp.', {});
  handle('timestamp', () => new Date().toISOString());

  add(
    'csharp_project',
    'Create a C# console, Unity, Godot, or MonoGame project. Use this for 2D/3D work.',
    {
      name: { type: 'STRING' },
      kind: {
        type: 'STRING',
        enum: ['console', 'unity', 'godot', 'monogame', '2d', '3d'],
      },
      path: { type: 'STRING' },
    },
    ['name'],
  );
  handle('csharp_project', (a) => csharpProject(a));

  add(
    'unity_script',
    'Create a Unity C# MonoBehaviour script.',
    {
      path: { type: 'STRING' },
      class_name: { type: 'STRING' },
      body: { type: 'STRING' },
    },
    ['path'],
  );
  handle('unity_script', (a) => {
    const name = String(
      a.class_name || path.basename(a.path, '.cs') || 'RustbucketBehaviour',
    ).replace(/[^A-Za-z0-9_]/g, '');
    const body = text(
      a.body ||
        '    void Start()\n    {\n    }\n\n    void Update()\n    {\n    }\n',
    );
    write(
      a.path,
      `using UnityEngine;\n\npublic class ${name} : MonoBehaviour\n{\n${body}\n}\n`,
    );
    return `created Unity script ${a.path}`;
  });
  add('godot_project', 'Create a Godot C# project.', {
    name: { type: 'STRING' },
    path: { type: 'STRING' },
  });
  handle('godot_project', (a) => csharpProject({ ...a, kind: 'godot' }));
  add('monogame_project', 'Create a MonoGame C# project.', {
    name: { type: 'STRING' },
    path: { type: 'STRING' },
  });
  handle('monogame_project', (a) => csharpProject({ ...a, kind: 'monogame' }));
  add(
    'shader_file',
    'Create an HLSL, GLSL, or Unity ShaderLab shader.',
    {
      path: { type: 'STRING' },
      kind: { type: 'STRING', enum: ['hlsl', 'glsl', 'shaderlab'] },
      body: { type: 'STRING' },
    },
    ['path'],
  );
  handle('shader_file', (a) => {
    const kind = String(a.kind || 'hlsl').toLowerCase();
    const body = text(
      a.body ||
        (kind === 'glsl'
          ? 'void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(fragCoord, 0.0, 1.0); }\n'
          : kind === 'shaderlab'
            ? 'Shader "Rustbucket/Unlit" {\n  SubShader { Pass { CGPROGRAM\n  #pragma vertex vert\n  #pragma fragment frag\n  ENDCG } }\n}\n'
            : 'float4 main(float4 position : SV_POSITION) : SV_TARGET { return float4(1, 0.5, 0, 1); }\n'),
    );
    write(a.path, body);
    return `created ${kind} shader ${a.path}`;
  });
  add(
    'gltf_inspect',
    'Inspect a glTF/GLB JSON scene.',
    { path: { type: 'STRING' } },
    ['path'],
  );
  handle('gltf_inspect', (a) => {
    const file = abs(a.path);
    const bytes = fs.readFileSync(file);
    const start = bytes.indexOf('{');
    if (start < 0) throw new Error('not a JSON glTF');
    const data = JSON.parse(bytes.slice(start).toString('utf8'));
    return json({
      asset: data.asset,
      scenes: (data.scenes || []).length,
      nodes: (data.nodes || []).length,
      meshes: (data.meshes || []).length,
      materials: (data.materials || []).length,
      animations: (data.animations || []).length,
    });
  });

  add(
    'benchmark',
    'Time a shell command in milliseconds.',
    { command: { type: 'STRING' } },
    ['command'],
  );
  handle('benchmark', async (a) => {
    const started = Date.now();
    const output = await shell(a.command);
    return `${Date.now() - started} ms\n${output}`;
  });
  add('memory_info', 'Show Rustbucket runtime memory usage.', {});
  handle('memory_info', () => json(process.memoryUsage()));
  add(
    'apk_info',
    'Show Android APK package metadata with aapt when available.',
    { path: { type: 'STRING' } },
    ['path'],
  );
  handle('apk_info', (a) =>
    shell(`aapt dump badging ${JSON.stringify(abs(a.path))}`),
  );
  add('android_manifest', 'Read an AndroidManifest.xml file.', {
    path: { type: 'STRING' },
  });
  handle('android_manifest', (a) => {
    const candidates = [
      a.path,
      'app/src/main/AndroidManifest.xml',
      'android/app/src/main/AndroidManifest.xml',
    ].filter(Boolean);
    const found = candidates.map(abs).find((file) => fs.existsSync(file));
    return found
      ? fs.readFileSync(found, 'utf8')
      : 'AndroidManifest.xml not found';
  });
  add('gradle_task', 'Run a Gradle task.', { task: { type: 'STRING' } }, [
    'task',
  ]);
  handle('gradle_task', (a) => shell(`./gradlew ${a.task} --console=plain`));
  add('npm_script', 'Run an npm script.', { script: { type: 'STRING' } }, [
    'script',
  ]);
  handle('npm_script', (a) => shell(`npm run ${JSON.stringify(a.script)}`));
  add('cargo_task', 'Run a cargo command.', { args: { type: 'STRING' } }, [
    'args',
  ]);
  handle('cargo_task', (a) => shell(`cargo ${a.args}`));
  add(
    'python_task',
    'Run a Python module or script.',
    { args: { type: 'STRING' } },
    ['args'],
  );
  handle('python_task', (a) => shell(`python3 ${a.args}`));
  add('make_task', 'Run a make target.', { target: { type: 'STRING' } });
  handle('make_task', (a) => shell(`make ${a.target || ''}`));

  registerExtraTools({
    add,
    handle,
    abs,
    write,
    json,
    text,
    root,
    requestText,
  });

  return {
    tools,
    has: (name) => handlers.has(name),
    execute: async (name, args) => {
      const handler = handlers.get(name);
      if (!handler) throw new Error(`unknown Rustbucket tool: ${name}`);
      const result = await handler(
        args && typeof args === 'object' ? args : {},
      );
      return truncate(result);
    },
    metrics: () => index.metrics(),
  };
}

module.exports = { createToolkit };
