'use strict';

/*
 * Portable code-intelligence runtime for Gemini CLI on Android.
 *
 * The Android app ships this file plus Tree-sitter WASM grammars.  Everything
 * here uses Node built-ins so the same commands work on a phone and on a
 * desktop checkout (where the external compilers may add deeper checks).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, spawn } = require('node:child_process');

const ROOT = process.env.GEMINI_CODEINTEL_ROOT || __dirname;
const GRAMMARS = path.join(ROOT, 'grammars');
const TREE_SITTER = path.join(ROOT, 'tree-sitter');
const VERSION = '1.0.0';
const WORKDIR = process.env.CODEINTEL_CWD || process.cwd();
const STDIN_FILE = process.env.CODEINTEL_STDIN_FILE || '';
const resolveCwd = (value) => (value ? path.resolve(WORKDIR, value) : WORKDIR);

const LANG_ALIASES = {
  js: 'typescript',
  javascript: 'typescript',
  jsx: 'tsx',
  ts: 'typescript',
  typescript: 'typescript',
  tsx: 'tsx',
  lua: 'luau',
  luau: 'luau',
  py: 'python',
  python: 'python',
  c: 'cpp',
  cc: 'cpp',
  cpp: 'cpp',
  'c++': 'cpp',
  h: 'cpp',
  hpp: 'cpp',
  kt: 'kotlin',
  kotlin: 'kotlin',
  kts: 'kotlin',
};

const EXT_LANG = {
  '.js': 'typescript',
  '.jsx': 'tsx',
  '.mjs': 'typescript',
  '.cjs': 'typescript',
  '.ts': 'typescript',
  '.tsx': 'tsx',
  '.lua': 'luau',
  '.luau': 'luau',
  '.py': 'python',
  '.c': 'cpp',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.h': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
};

const IGNORE_DIRS = new Set([
  '.git',
  '.gradle',
  '.idea',
  'build',
  'dist',
  'node_modules',
  'out',
  'target',
  '.next',
  '.cache',
]);

function langFor(file) {
  return EXT_LANG[path.extname(file).toLowerCase()] || 'unknown';
}

function normalizeLang(value, file) {
  if (!value) return file ? langFor(file) : 'unknown';
  return LANG_ALIASES[String(value).toLowerCase()] || String(value).toLowerCase();
}

function pos(node) {
  const p = node.startPosition || { row: 0, column: 0 };
  return { line: p.row + 1, column: p.column + 1 };
}

function snippet(text, node) {
  return text
    .slice(node.startIndex, Math.min(node.endIndex, node.startIndex + 160))
    .replace(/\s+/g, ' ')
    .trim();
}

let parserReady;
let ParserCtor;
let QueryCtor;
const languageCache = new Map();

async function loadTreeSitter() {
  if (!parserReady) {
    parserReady = (async () => {
      const mod = require(path.join(TREE_SITTER, 'tree-sitter.cjs'));
      ParserCtor = mod.Parser;
      QueryCtor = mod.Query;
      await ParserCtor.init({
        locateFile: (name) => path.join(TREE_SITTER, name),
      });
      return mod;
    })();
  }
  return parserReady;
}

async function getParser(language) {
  const lang = normalizeLang(language);
  if (lang === 'kotlin' || lang === 'unknown') return null;
  const wasm = path.join(GRAMMARS, `${lang}.wasm`);
  if (!fs.existsSync(wasm)) return null;
  const mod = await loadTreeSitter();
  let grammar = languageCache.get(lang);
  if (!grammar) {
    grammar = await mod.Language.load(wasm);
    languageCache.set(lang, grammar);
  }
  const parser = new ParserCtor();
  parser.setLanguage(grammar);
  return parser;
}

function parseWith(parser, text) {
  return parser.parse(text);
}

function collectParseIssues(tree, text, file) {
  const issues = [];
  const seen = new Set();
  const visit = (node) => {
    const bad = node.type === 'ERROR' || node.isMissing;
    if (bad) {
      const p = pos(node);
      const key = `${p.line}:${p.column}:${node.type}`;
      if (!seen.has(key)) {
        seen.add(key);
        issues.push({
          file,
          line: p.line,
          column: p.column,
          severity: 'error',
          code: node.isMissing ? 'missing-node' : 'syntax-error',
          message: node.isMissing
            ? `Missing ${node.type.replace(/_/g, ' ')}`
            : `Unexpected syntax near "${snippet(text, node).slice(0, 80)}"`,
        });
      }
    }
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (child) visit(child);
    }
  };
  visit(tree.rootNode);
  return issues;
}

function stripCommentsAndStrings(text, language) {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (language === 'luau' && c === '-' && next === '-') {
      const long = text.slice(i, i + 4);
      if (long.startsWith('--[[')) {
        const end = text.indexOf(']]', i + 4);
        i = end < 0 ? n : end + 2;
      } else {
        const end = text.indexOf('\n', i);
        i = end < 0 ? n : end;
      }
      out += ' ';
      continue;
    }
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? n : end;
      out += ' ';
      continue;
    }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      out += ' ';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < n) {
        if (text[i] === '\\') i += 2;
        else if (text[i] === quote) {
          i++;
          break;
        } else i++;
      }
      out += '""';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function balanceIssues(text, file, language) {
  const clean = stripCommentsAndStrings(text, language);
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = new Set(Object.values(pairs));
  const stack = [];
  const issues = [];
  let line = 1;
  let col = 1;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === '\n') {
      line++;
      col = 1;
      continue;
    }
    if (pairs[c]) stack.push({ c, line, col });
    else if (closers.has(c)) {
      const open = stack.pop();
      if (!open || pairs[open.c] !== c) {
        issues.push({
          file,
          line,
          column: col,
          severity: 'error',
          code: 'unbalanced-delimiter',
          message: `Unmatched "${c}"`,
        });
      }
    }
    col++;
  }
  for (const open of stack) {
    issues.push({
      file,
      line: open.line,
      column: open.col,
      severity: 'error',
      code: 'unbalanced-delimiter',
      message: `Unclosed "${open.c}"`,
    });
  }
  return issues;
}

const LUAU_BLOCK_START = new Set([
  'function',
  'if',
  'for',
  'while',
  'do',
  'repeat',
]);
const LUAU_TYPO = {
  functon: 'function',
  funtion: 'function',
  functiom: 'function',
  retrun: 'return',
  retun: 'return',
  locall: 'local',
  loacl: 'local',
  elseif: 'elseif',
  endn: 'end',
  whiel: 'while',
  forr: 'for',
  teh: 'then',
  nilk: 'nil',
  flase: 'false',
  ture: 'true',
};

function luauLint(text, file, tree) {
  const issues = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const lineNo = index + 1;
    const noComment = line.replace(/--.*$/, '');
    for (const [bad, good] of Object.entries(LUAU_TYPO)) {
      const re = new RegExp(`\\b${bad.replace(/ /g, '\\s+')}\\b`);
      const m = re.exec(noComment);
      if (m) {
        issues.push({
          file,
          line: lineNo,
          column: m.index + 1,
          severity: 'error',
          code: 'luau-typo',
          message: `Unknown keyword "${m[0]}"; did you mean "${good}"?`,
        });
      }
    }
    const condition = noComment.match(/\b(if|elseif|while)\b(.*)/);
    if (condition) {
      const expr = condition[2].replace(/\b(==|~=|<=|>=|!=)\b/g, '');
      const single = expr.match(/(?<![=<>~!])=(?!=)/);
      if (single) {
        issues.push({
          file,
          line: lineNo,
          column: condition.index + single.index + 1,
          severity: 'error',
          code: 'luau-assignment-in-condition',
          message: 'Assignment in a condition; use "==" for comparison.',
        });
      }
    }
  });

  const clean = stripCommentsAndStrings(text, 'luau');
  const tokens = clean.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || [];
  const block = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'do' && (block[block.length - 1] === 'for' || block[block.length - 1] === 'while')) {
      continue;
    }
    if (LUAU_BLOCK_START.has(t)) block.push(t);
    else if (t === 'end') {
      if (!block.length) {
        issues.push({
          file,
          line: 1,
          column: 1,
          severity: 'error',
          code: 'luau-extra-end',
          message: 'Unexpected "end".',
        });
      } else block.pop();
    } else if (t === 'until') {
      if (block[block.length - 1] === 'repeat') block.pop();
      else {
        issues.push({
          file,
          line: 1,
          column: 1,
          severity: 'error',
          code: 'luau-until-without-repeat',
          message: 'Unexpected "until".',
        });
      }
    }
  }
  if (block.length) {
    issues.push({
      file,
      line: 1,
      column: 1,
      severity: 'error',
      code: 'luau-missing-end',
      message: `Missing "end" for ${block.slice(-3).join(', ')}.`,
    });
  }

  if (tree) {
    const declarations = new Map();
    const identifiers = new Map();
    const visit = (node) => {
      if (node.type === 'variable_declaration') {
        const name = node.childForFieldName('name') || node.namedChild(0);
        if (name && name.type === 'identifier') {
          declarations.set(name.text, (declarations.get(name.text) || 0) + 1);
        }
      }
      if (node.type === 'identifier') {
        identifiers.set(node.text, (identifiers.get(node.text) || 0) + 1);
      }
      for (let i = 0; i < node.childCount; i++) visit(node.child(i));
    };
    visit(tree.rootNode);
    for (const [name, count] of declarations) {
      if (count === 1 && (identifiers.get(name) || 0) <= 1 && !name.startsWith('_')) {
        issues.push({
          file,
          line: 1,
          column: 1,
          severity: 'warning',
          code: 'luau-unused-local',
          message: `Local "${name}" is declared but never used.`,
        });
      }
    }
  }
  return issues;
}

function kotlinLint(text, file) {
  const issues = balanceIssues(text, file, 'kotlin');
  const typo = {
    functon: 'fun',
    fucntion: 'fun',
    vla: 'val',
    vlar: 'val',
    varr: 'var',
    retrun: 'return',
    improt: 'import',
    pakage: 'package',
    calss: 'class',
    intreface: 'interface',
  };
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const noComment = line.replace(/\/\/.*$/, '');
    for (const [bad, good] of Object.entries(typo)) {
      const re = new RegExp(`\\b${bad}\\b`);
      const m = re.exec(noComment);
      if (m) {
        issues.push({
          file,
          line: index + 1,
          column: m.index + 1,
          severity: 'error',
          code: 'kotlin-typo',
          message: `Unknown declaration "${m[0]}"; did you mean "${good}"?`,
        });
      }
    }
  });
  return issues;
}

function genericLint(text, file, language) {
  return balanceIssues(text, file, language);
}

function commandExists(cmd) {
  const result = spawnSync('sh', ['-c', `command -v ${cmd} >/dev/null 2>&1`], {
    stdio: 'ignore',
  });
  return result.status === 0;
}

function externalDiagnostics(file, language, text) {
  const issues = [];
  if (!commandExists('sh')) return issues;
  if (language === 'python' && commandExists('python3')) {
    const result = spawnSync('python3', ['-m', 'py_compile', file], {
      encoding: 'utf8',
      timeout: 30000,
    });
    if (result.status !== 0) {
      const message = (result.stderr || result.stdout || 'Python compile failed')
        .trim()
        .split('\n')
        .slice(-6)
        .join('\n');
      issues.push({
        file,
        line: 1,
        column: 1,
        severity: 'error',
        code: 'python-compile',
        message,
      });
    }
  }
  if (language === 'typescript' && file.endsWith('.js') && commandExists('node')) {
    const result = spawnSync('node', ['--check', file], {
      encoding: 'utf8',
      timeout: 30000,
    });
    if (result.status !== 0) {
      issues.push({
        file,
        line: 1,
        column: 1,
        severity: 'error',
        code: 'node-check',
        message: (result.stderr || 'node --check failed').trim().slice(0, 2000),
      });
    }
  }
  if (language === 'cpp' && commandExists('clang++')) {
    const result = spawnSync(
      'clang++',
      ['-std=c++20', '-fsyntax-only', '-x', 'c++', file],
      { encoding: 'utf8', timeout: 30000 },
    );
    if (result.status !== 0) {
      const message = (result.stderr || 'clang++ failed')
        .trim()
        .split('\n')
        .slice(0, 8)
        .join('\n');
      issues.push({
        file,
        line: 1,
        column: 1,
        severity: 'error',
        code: 'clang-syntax',
        message,
      });
    }
  }
  if (language === 'kotlin' && commandExists('kotlinc')) {
    const result = spawnSync('kotlinc', [file, '-d', os.tmpdir()], {
      encoding: 'utf8',
      timeout: 60000,
    });
    if (result.status !== 0) {
      issues.push({
        file,
        line: 1,
        column: 1,
        severity: 'error',
        code: 'kotlinc',
        message: (result.stderr || 'kotlinc failed').trim().slice(0, 2000),
      });
    }
  }
  return issues;
}

function listFiles(target, language) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return [target];
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORE_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile()) {
        const lang = langFor(full);
        if (lang !== 'unknown' && (!language || lang === language)) files.push(full);
      }
    }
  };
  walk(target);
  return files;
}

async function diagnose(options) {
  const files = [];
  if (options.paths.length) {
    for (const target of options.paths) {
      const resolved = path.resolve(WORKDIR, target);
      if (!fs.existsSync(resolved)) {
        return { ok: false, issues: [{ file: target, line: 1, column: 1, severity: 'error', code: 'missing-file', message: 'File not found.' }] };
      }
      for (const file of listFiles(resolved, options.language)) files.push(file);
    }
  }
  if (!files.length && options.stdin) {
    const text = STDIN_FILE ? fs.readFileSync(STDIN_FILE, 'utf8') : fs.readFileSync(0, 'utf8');
    const language = normalizeLang(options.language);
    const file = options.stdinName || `<stdin:${language}>`;
    const parser = await getParser(language);
    let tree = null;
    const issues = [];
    if (parser) {
      tree = parseWith(parser, text);
      issues.push(...collectParseIssues(tree, text, file));
    }
    if (language === 'luau') issues.push(...luauLint(text, file, tree));
    else if (language === 'kotlin') issues.push(...kotlinLint(text, file));
    else issues.push(...genericLint(text, file, language));
    if (options.deep) issues.push(...externalDiagnostics(file, language, text));
    return summarize(issues, [file]);
  }
  if (!files.length) {
    return { ok: false, issues: [{ file: '.', line: 1, column: 1, severity: 'error', code: 'no-input', message: 'Pass one or more files/directories, or --stdin.' }] };
  }

  const issues = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const language = normalizeLang(options.language, file);
    const parser = await getParser(language);
    let tree = null;
    if (parser) {
      tree = parseWith(parser, text);
      issues.push(...collectParseIssues(tree, text, file));
    }
    if (language === 'luau') issues.push(...luauLint(text, file, tree));
    else if (language === 'kotlin') issues.push(...kotlinLint(text, file));
    else issues.push(...genericLint(text, file, language));
    if (options.deep) issues.push(...externalDiagnostics(file, language, text));
  }
  return summarize(issues, files);
}

function summarize(issues, files) {
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.filter((issue) => issue.severity === 'warning').length;
  return {
    ok: errors === 0,
    files,
    errors,
    warnings,
    issues,
  };
}

function walkTree(root, callback) {
  const visit = (node) => {
    callback(node);
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (child) visit(child);
    }
  };
  visit(root);
}

function nodeName(node) {
  const named =
    node.childForFieldName('name') ||
    node.childForFieldName('declarator') ||
    node.childForFieldName('function') ||
    node.namedChild(0);
  if (named) {
    if (named.type === 'identifier' || named.type === 'field_identifier' || named.type === 'property_identifier') {
      return named.text;
    }
    const id = named.descendantsOfType?.('identifier')?.[0];
    if (id) return id.text;
    return named.text?.split('\n')[0].slice(0, 80) || '';
  }
  return '';
}

function definitionTypes(language) {
  if (language === 'luau') {
    return new Set(['function_declaration', 'local_function', 'variable_declaration', 'function_definition']);
  }
  if (language === 'typescript' || language === 'tsx') {
    return new Set([
      'function_declaration',
      'function_expression',
      'arrow_function',
      'class_declaration',
      'interface_declaration',
      'method_definition',
      'variable_declarator',
      'type_alias_declaration',
      'enum_declaration',
    ]);
  }
  if (language === 'python') {
    return new Set(['function_definition', 'class_definition', 'assignment']);
  }
  if (language === 'cpp') {
    return new Set(['function_definition', 'class_specifier', 'struct_specifier', 'declaration']);
  }
  return new Set();
}

function callTypes(language) {
  if (language === 'luau') return new Set(['function_call', 'method_call']);
  if (language === 'typescript' || language === 'tsx') return new Set(['call_expression', 'new_expression']);
  if (language === 'python') return new Set(['call']);
  if (language === 'cpp') return new Set(['call_expression']);
  return new Set();
}

async function astQuery(options) {
  const files = [];
  for (const target of options.paths) {
    const resolved = path.resolve(WORKDIR, target);
    if (!fs.existsSync(resolved)) continue;
    for (const file of listFiles(resolved, options.language)) files.push(file);
  }
  if (!files.length) {
    return { ok: false, error: 'No supported source files found.' };
  }
  const results = [];
  const limit = options.limit || 200;
  const needle = options.query || '';
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const language = normalizeLang(options.language, file);
    const parser = await getParser(language);
    if (!parser) {
      if (language === 'kotlin') {
        const patterns = [
          [/\b(?:fun)\s+([A-Za-z_][A-Za-z0-9_]*)/g, 'function'],
          [/\b(?:class|interface|object)\s+([A-Za-z_][A-Za-z0-9_]*)/g, 'type'],
          [/\b(?:val|var)\s+([A-Za-z_][A-Za-z0-9_]*)/g, 'property'],
        ];
        const lines = text.split(/\r?\n/);
        lines.forEach((line, index) => {
          for (const [re, kind] of patterns) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(line))) {
              if (options.mode === 'definitions' || options.mode === 'symbol') {
                if (options.mode === 'symbol' && needle && !m[1].toLowerCase().includes(needle.toLowerCase())) continue;
                results.push({ file, line: index + 1, column: m.index + 1, kind, name: m[1], text: line.trim() });
              }
            }
          }
        });
      } else {
        results.push({
          file,
          line: 1,
          column: 1,
          kind: 'language-unsupported',
          name: language,
          text: 'Install a Tree-sitter grammar or use diagnose for lexical checks.',
        });
      }
      continue;
    }
    const tree = parseWith(parser, text);
    if (options.mode === 'query' && needle) {
      try {
        const query = new QueryCtor(parser.language, needle);
        for (const capture of query.captures(tree.rootNode)) {
          const p = pos(capture.node);
          results.push({
            file,
            line: p.line,
            column: p.column,
            kind: capture.name,
            name: nodeName(capture.node) || capture.name,
            text: snippet(text, capture.node),
          });
          if (results.length >= limit) break;
        }
      } catch (error) {
        results.push({
          file,
          line: 1,
          column: 1,
          kind: 'query-error',
          name: 'query',
          text: String(error && error.message ? error.message : error),
        });
      }
      continue;
    }
    const defs = definitionTypes(language);
    const calls = callTypes(language);
    walkTree(tree.rootNode, (node) => {
      if (results.length >= limit) return;
      const kind = node.type;
      if (options.mode === 'definitions' && !defs.has(kind)) return;
      if (options.mode === 'calls' && !calls.has(kind)) return;
      if (options.mode === 'node' && kind !== needle) return;
      if (options.mode === 'symbol' && needle) {
        if (node.type !== 'identifier' && node.type !== 'field_identifier' && node.type !== 'property_identifier' && node.type !== 'type_identifier') return;
        if (!node.text.toLowerCase().includes(needle.toLowerCase())) return;
      }
      const name = nodeName(node);
      if (options.mode === 'symbol' && needle && !name.toLowerCase().includes(needle.toLowerCase()) && !node.text.toLowerCase().includes(needle.toLowerCase())) return;
      const p = pos(node);
      let role = 'node';
      if (defs.has(kind)) role = 'definition';
      else if (calls.has(kind)) role = 'call';
      else if (node.type === 'identifier') role = 'reference';
      if (options.mode === 'symbol' && role === 'node') role = 'reference';
      results.push({
        file,
        line: p.line,
        column: p.column,
        kind: role === 'definition' ? kind : role === 'call' ? kind : node.type,
        name: name || node.text.slice(0, 80),
        text: snippet(text, node),
      });
    });
  }
  return { ok: true, mode: options.mode, query: needle, count: results.length, results: results.slice(0, limit) };
}

function runShell(command, cwd, timeout) {
  const started = Date.now();
  const result = spawnSync('sh', ['-c', command], {
    cwd: cwd || WORKDIR,
    encoding: 'utf8',
    timeout: timeout || 120000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  return {
    command,
    cwd: cwd || WORKDIR,
    status: result.status,
    signal: result.signal,
    timedOut: result.error && result.error.code === 'ETIMEDOUT',
    durationMs: Date.now() - started,
    stdout: (result.stdout || '').slice(-12000),
    stderr: (result.stderr || '').slice(-8000),
  };
}

function verify(options) {
  if (!options.command) {
    return { ok: false, error: 'Pass a command after --, e.g. incremental_verify -- npm test' };
  }
  const result = runShell(options.command, resolveCwd(options.cwd), options.timeout);
  return { ok: result.status === 0, ...result };
}

function bisect(options) {
  if (!commandExists('git')) {
    return { ok: false, error: 'git is not installed in this environment.' };
  }
  if (!options.good || !options.bad || !options.command) {
    return { ok: false, error: 'Usage: auto_bisect --good GOOD --bad BAD -- COMMAND' };
  }
  const steps = [];
  const run = (args) => {
    const result = spawnSync('git', args, {
      cwd: resolveCwd(options.cwd),
      encoding: 'utf8',
      timeout: options.timeout || 600000,
      maxBuffer: 8 * 1024 * 1024,
    });
    steps.push({ args, status: result.status, output: (result.stdout || '') + (result.stderr || '') });
    return result;
  };
  run(['bisect', 'reset']);
  const start = run(['bisect', 'start']);
  if (start.status !== 0) return { ok: false, steps, error: 'git bisect start failed.' };
  run(['bisect', 'good', options.good]);
  run(['bisect', 'bad', options.bad]);
  const result = run(['bisect', 'run', 'sh', '-c', options.command]);
  const log = run(['bisect', 'log']);
  run(['bisect', 'reset']);
  return {
    ok: result.status === 0,
    firstBadCommit: (log.stdout || '').match(/[0-9a-f]{40}/)?.[0] || null,
    steps,
    result: (result.stdout || '') + (result.stderr || ''),
  };
}

function randomInput(seed, length) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789_[]{}()=+-*/.,:;"\'\\n';
  let state = seed >>> 0;
  let out = '';
  for (let i = 0; i < length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out += alphabet[state % alphabet.length];
  }
  return out;
}

function fuzz(options) {
  if (!options.command) {
    return {
      ok: false,
      error:
        'Pass --command "your test command" (use $FUZZ_INPUT and $FUZZ_SEED). ' +
        'Example: fuzz_harness --iterations 50 --command "node test.js $FUZZ_INPUT"',
    };
  }
  const iterations = Math.max(1, Math.min(options.iterations || 20, 1000));
  const baseSeed = options.seed || Date.now() % 2147483647;
  const failures = [];
  for (let i = 0; i < iterations; i++) {
    const seed = (baseSeed + i) >>> 0;
    const input = randomInput(seed, options.length || 24);
    const result = spawnSync('sh', ['-c', options.command], {
      cwd: resolveCwd(options.cwd),
      encoding: 'utf8',
      timeout: options.timeout || 30000,
      env: { ...process.env, FUZZ_INPUT: input, FUZZ_SEED: String(seed) },
      maxBuffer: 4 * 1024 * 1024,
    });
    if (result.status !== 0) {
      failures.push({
        iteration: i,
        seed,
        input,
        status: result.status,
        stderr: (result.stderr || '').slice(-3000),
        stdout: (result.stdout || '').slice(-3000),
      });
      if (failures.length >= 5) break;
    }
  }
  return { ok: failures.length === 0, iterations, failures };
}

function termStatePath() {
  const home = process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
  const dir = path.join(home, '.geminix');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'terms.json');
}

function readTerms() {
  try {
    return JSON.parse(fs.readFileSync(termStatePath(), 'utf8'));
  } catch {
    return {};
  }
}

function writeTerms(value) {
  fs.writeFileSync(termStatePath(), JSON.stringify(value, null, 2));
}

function termCommand(options) {
  const state = readTerms();
  const action = options.termAction || 'list';
  if (action === 'list') return { ok: true, sessions: state };
  if (action === 'start') {
    if (!options.command) return { ok: false, error: 'Pass a command to start.' };
    const name = options.name || `term-${Date.now().toString(36)}`;
    const log = path.join(path.dirname(termStatePath()), `${name}.log`);
    const fd = fs.openSync(log, 'a');
    const child = spawn('sh', ['-c', options.command], {
      cwd: resolveCwd(options.cwd),
      detached: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, NO_COLOR: '1' },
    });
    fs.closeSync(fd);
    child.unref();
    state[name] = {
      name,
      pid: child.pid,
      command: options.command,
      cwd: resolveCwd(options.cwd),
      log,
      startedAt: new Date().toISOString(),
    };
    writeTerms(state);
    return { ok: true, session: state[name] };
  }
  const name = options.name;
  if (!name || !state[name]) return { ok: false, error: `Unknown session "${name || ''}".` };
  if (action === 'read') {
    const text = fs.existsSync(state[name].log) ? fs.readFileSync(state[name].log, 'utf8') : '';
    const lines = text.split(/\r?\n/);
    return { ok: true, session: state[name], output: lines.slice(-(options.lines || 120)).join('\n') };
  }
  if (action === 'kill' || action === 'stop') {
    try {
      process.kill(-state[name].pid, 'SIGTERM');
    } catch {
      try {
        process.kill(state[name].pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
    }
    delete state[name];
    writeTerms(state);
    return { ok: true, killed: name };
  }
  if (action === 'write') {
    return {
      ok: false,
      error: 'Interactive writes need a FIFO; start the session with a command that reads a file, or use verify for one-shot commands.',
    };
  }
  return { ok: false, error: `Unknown action "${action}".` };
}

function runCapture(command, args, timeout) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: timeout || 30000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error ? String(result.error.message || result.error) : null,
  };
}

function androidCommand(command, args) {
  if (commandExists('adb')) {
    const result = runCapture('adb', ['shell', command, ...args]);
    if (result.status === 0) return result;
  }
  return runCapture(command, args);
}

function snapshot(options) {
  const file = options.file
    ? path.resolve(WORKDIR, options.file)
    : path.join(process.env.GEMINI_HOME || os.tmpdir(), `snapshot-${Date.now()}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (commandExists('adb')) {
    const result = spawnSync('adb', ['exec-out', 'screencap', '-p'], {
      timeout: 30000,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (result.status === 0 && result.stdout && result.stdout.length) {
      fs.writeFileSync(file, result.stdout);
      return { ok: true, file, bytes: result.stdout.length, source: 'adb' };
    }
  }
  const result = androidCommand('screencap', ['-p', file]);
  if (result.status !== 0) {
    return { ok: false, file, error: result.stderr || result.error || 'screencap failed' };
  }
  return { ok: true, file, bytes: fs.existsSync(file) ? fs.statSync(file).size : 0, source: 'device' };
}

function decodeXml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function hierarchy(options) {
  const remote = '/sdcard/geminix-ui.xml';
  const dump = androidCommand('uiautomator', ['dump', remote]);
  if (dump.status !== 0) {
    return { ok: false, error: dump.stderr || dump.error || 'uiautomator dump failed' };
  }
  let xml = '';
  if (commandExists('adb')) {
    const cat = runCapture('adb', ['shell', 'cat', remote]);
    xml = cat.stdout;
  } else {
    const cat = runCapture('cat', [remote]);
    xml = cat.stdout;
  }
  if (!xml && fs.existsSync(remote)) xml = fs.readFileSync(remote, 'utf8');
  if (options.file) fs.writeFileSync(path.resolve(WORKDIR, options.file), xml);
  const nodes = [];
  const re = /<node\b([^>]*)\/?>/g;
  let match;
  while ((match = re.exec(xml))) {
    const attrs = {};
    const attrRe = /([\w:-]+)="([^"]*)"/g;
    let attr;
    while ((attr = attrRe.exec(match[1]))) attrs[attr[1]] = decodeXml(attr[2]);
    nodes.push({
      text: attrs.text || '',
      resourceId: attrs['resource-id'] || '',
      className: attrs.class || '',
      package: attrs.package || '',
      clickable: attrs.clickable === 'true',
      bounds: attrs.bounds || '',
      contentDescription: attrs['content-desc'] || '',
    });
  }
  return { ok: true, nodes, count: nodes.length, xml: options.raw ? xml : undefined };
}

const SHAPES = {
  circle: (primary) => `<circle cx="12" cy="12" r="9" fill="${primary}"/>`,
  rounded: (primary) => `<rect x="3" y="3" width="18" height="18" rx="5" fill="${primary}"/>`,
  star: (primary) => `<path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.3 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z" fill="${primary}"/>`,
  bolt: (primary) => `<path d="M13 2L4 14h7l-1 8 9-12h-7z" fill="${primary}"/>`,
  wave: (primary) => `<path d="M2 14c3-5 6-5 9 0s6 5 9 0v5c-3 5-6 5-9 0s-6-5-9 0z" fill="${primary}"/>`,
  grid: (primary) => `<g fill="${primary}"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></g>`,
};

const VECTOR_PATHS = {
  circle: 'M12,3a9,9 0,1 0,0 18a9,9 0,1 0,0 -18z',
  rounded: 'M8,3h8a5,5 0,0 1,5 5v8a5,5 0,0 1,-5 5h-8a5,5 0,0 1,-5 -5v-8a5,5 0,0 1,5 -5z',
  star: 'M12,2l2.9,6.3l6.9,0.8l-5.1,4.7l1.4,6.8l-6.1,-3.3l-6.1,3.3l1.4,-6.8l-5.1,-4.7l6.9,-0.8z',
  bolt: 'M13,2L4,14h7l-1,8l9,-12h-7z',
  wave: 'M2,14c3,-5 6,-5 9,0s6,5 9,0v5c-3,5 -6,5 -9,0s-6,-5 -9,0z',
  grid: 'M3,3h7v7h-7zM14,3h7v7h-7zM3,14h7v7h-7zM14,14h7v7h-7z',
};

function asset(options) {
  const name = options.name || 'generated_icon';
  const kind = options.kind || 'rounded';
  const primary = options.primary || '#4285F4';
  const secondary = options.secondary || '#FFFFFF';
  const out = options.out ? path.resolve(WORKDIR, options.out) : path.join(WORKDIR, 'assets');
  fs.mkdirSync(out, { recursive: true });
  const shape = SHAPES[kind] || SHAPES.rounded;
  const pathData = VECTOR_PATHS[kind] || VECTOR_PATHS.rounded;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">\n  ${shape(primary)}\n</svg>\n`;
  const vector = `<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="24dp"\n    android:height="24dp"\n    android:viewportWidth="24"\n    android:viewportHeight="24">\n  <path android:fillColor="${primary}" android:pathData="${pathData}"/>\n</vector>\n`;
  const svgFile = path.join(out, `${name}.svg`);
  const xmlFile = path.join(out, `${name}.xml`);
  fs.writeFileSync(svgFile, svg);
  fs.writeFileSync(xmlFile, vector);
  return { ok: true, name, kind, files: [svgFile, xmlFile], primary, secondary };
}

function doctor() {
  const commands = ['sh', 'node', 'python3', 'git', 'make', 'cmake', 'ninja', 'clang', 'clang++', 'kotlinc', 'adb', 'screencap', 'uiautomator', 'dumpsys'];
  const available = {};
  for (const command of commands) available[command] = commandExists(command);
  const grammars = {};
  for (const file of fs.readdirSync(GRAMMARS)) {
    if (file.endsWith('.wasm')) grammars[file.replace(/\.wasm$/, '')] = fs.statSync(path.join(GRAMMARS, file)).size;
  }
  return {
    ok: true,
    version: VERSION,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    commands: available,
    grammars,
  };
}

function parseArgs(argv) {
  const options = {
    action: argv[0],
    paths: [],
    mode: 'symbol',
    limit: 200,
    lines: 120,
    iterations: 20,
  };
  const rest = argv.slice(1);
  let command = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--') {
      command = rest.slice(i + 1);
      break;
    }
    if (arg === '--json') options.json = true;
    else if (arg === '--stdin') options.stdin = true;
    else if (arg === '--deep') options.deep = true;
    else if (arg === '--raw') options.raw = true;
    else if (arg === '--language' || arg === '--lang') options.language = rest[++i];
    else if (arg === '--mode') options.mode = rest[++i];
    else if (arg === '--query' || arg === '-q') options.query = rest[++i];
    else if (arg === '--limit') options.limit = Number(rest[++i]);
    else if (arg === '--cwd') options.cwd = rest[++i];
    else if (arg === '--timeout') options.timeout = Number(rest[++i]);
    else if (arg === '--name' || arg === '-n') options.name = rest[++i];
    else if (arg === '--kind' || arg === '-k') options.kind = rest[++i];
    else if (arg === '--out' || arg === '-o') options.out = rest[++i];
    else if (arg === '--primary') options.primary = rest[++i];
    else if (arg === '--secondary') options.secondary = rest[++i];
    else if (arg === '--file' || arg === '-f') options.file = rest[++i];
    else if (arg === '--good') options.good = rest[++i];
    else if (arg === '--bad') options.bad = rest[++i];
    else if (arg === '--seed') options.seed = Number(rest[++i]);
    else if (arg === '--iterations') options.iterations = Number(rest[++i]);
    else if (arg === '--length') options.length = Number(rest[++i]);
    else if (arg === '--lines') options.lines = Number(rest[++i]);
    else if (arg === '--command' || arg === '-c') options.command = rest[++i];
    else if (arg === '--stdin-name') options.stdinName = rest[++i];
    else if (arg === 'start' || arg === 'list' || arg === 'read' || arg === 'kill' || arg === 'stop' || arg === 'write') {
      if (options.action === 'term' || options.action === 'term_mux') options.termAction = arg;
      else options.action = arg;
    }
    else if (!arg.startsWith('-')) {
      if (options.action === 'term') {
        if (!options.name) options.name = arg;
      } else options.paths.push(arg);
    }
  }
  if (command.length) options.command = command.map((v) => (/\s/.test(v) ? JSON.stringify(v) : v)).join(' ');
  return options;
}

async function main() {
  const argv = process.env.CODEINTEL_ARGS_FILE
    ? fs.readFileSync(process.env.CODEINTEL_ARGS_FILE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0)
    : process.argv.slice(2);
  const options = parseArgs(argv);
  const command = options.action;
  let result;
  if (command === 'diagnose' || command === 'codecheck' || command === 'diagnose_code') {
    result = await diagnose(options);
  } else if (command === 'ast' || command === 'ast_query') {
    result = await astQuery(options);
  } else if (command === 'verify' || command === 'incremental_verify') {
    result = verify(options);
  } else if (command === 'bisect' || command === 'auto_bisect') {
    result = bisect(options);
  } else if (command === 'fuzz' || command === 'fuzz_harness') {
    result = fuzz(options);
  } else if (command === 'term' || command === 'term_mux') {
    result = termCommand(options);
  } else if (command === 'snapshot' || command === 'render_ui_snapshot') {
    result = snapshot(options);
  } else if (command === 'hierarchy' || command === 'inspect_layout_hierarchy') {
    result = hierarchy(options);
  } else if (command === 'asset' || command === 'gen_asset_pipeline') {
    result = asset(options);
  } else if (command === 'doctor') {
    result = doctor();
  } else {
    result = {
      ok: false,
      error: 'Usage: codeintel <diagnose|ast|verify|bisect|fuzz|term|snapshot|hierarchy|asset|doctor> [options]',
    };
  }
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (typeof result === 'string') {
    console.log(result);
  } else if (result && result.error) {
    console.error(`error: ${result.error}`);
    if (result.issues) {
      for (const issue of result.issues) {
        console.error(`${issue.file}:${issue.line}:${issue.column}: ${issue.severity}: ${issue.message}`);
      }
    }
  } else if (result && result.issues) {
    for (const issue of result.issues) {
      console.log(`${issue.file}:${issue.line}:${issue.column}: ${issue.severity} [${issue.code}] ${issue.message}`);
    }
    console.log(`${result.errors} error(s), ${result.warnings} warning(s) in ${result.files.length} file(s)`);
  } else if (result && result.results) {
    for (const hit of result.results) {
      console.log(`${hit.file}:${hit.line}:${hit.column}: ${hit.kind} ${hit.name} — ${hit.text}`);
    }
    console.log(`${result.count} result(s)`);
  } else if (result && result.sessions) {
    for (const session of Object.values(result.sessions)) {
      console.log(`${session.name} pid=${session.pid} ${session.command}`);
    }
  } else if (result && result.nodes) {
    for (const node of result.nodes) {
      if (node.text || node.resourceId) {
        console.log(`${node.bounds} ${node.className} ${node.resourceId} ${JSON.stringify(node.text)}`);
      }
    }
    console.log(`${result.count} node(s)`);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
  if (result && result.ok === false) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`${error && error.stack ? error.stack : error}`);
  process.exitCode = 1;
});
