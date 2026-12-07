'use strict';

/*
 * Rustbucket Search: a small in-process index for source workspaces.
 *
 * It keeps a token postings map, path index, symbol table, and line text so
 * searches do not spawn a process or walk the tree on every query. The index
 * is rebuilt lazily after writes and is bounded by file count and file size.
 */

const fs = require('node:fs');
const path = require('node:path');

const SKIP = new Set([
  '.git',
  '.gemini',
  '.gradle',
  '.idea',
  '.rustbucket',
  'build',
  'dist',
  'node_modules',
  'out',
  'target',
]);
const TEXT_EXT = new Set([
  'c',
  'cc',
  'cpp',
  'cs',
  'css',
  'go',
  'gradle',
  'h',
  'hpp',
  'html',
  'java',
  'js',
  'json',
  'kt',
  'kts',
  'md',
  'mjs',
  'php',
  'properties',
  'py',
  'rb',
  'rs',
  'sh',
  'sql',
  'swift',
  'toml',
  'ts',
  'tsx',
  'txt',
  'xml',
  'yaml',
  'yml',
]);
const MAX_FILES = 50000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 96 * 1024 * 1024;
const TOKEN = /[A-Za-z_$][A-Za-z0-9_$]*/g;
const DECL =
  /^\s*(?:export\s+)?(?:pub\s+)?(?:async\s+)?(?:class|interface|object|struct|enum|fun|def|fn|function|const|let|var|type|trait|impl)\s+([A-Za-z_$][\w$]*)/;

function relPath(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function isText(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  return TEXT_EXT.has(ext);
}

class SearchIndex {
  constructor(root, options = {}) {
    this.root = path.resolve(root);
    this.maxFiles = options.maxFiles || MAX_FILES;
    this.maxFileBytes = options.maxFileBytes || MAX_FILE_BYTES;
    this.maxTotalBytes = options.maxTotalBytes || MAX_TOTAL_BYTES;
    this.files = [];
    this.postings = new Map();
    this.symbols = [];
    this.bytes = 0;
    this.dirty = true;
    this.builtAt = 0;
  }

  invalidate() {
    this.dirty = true;
  }

  ensure() {
    if (this.dirty) this.build();
  }

  build() {
    this.files = [];
    this.postings = new Map();
    this.symbols = [];
    this.bytes = 0;
    this.walk(this.root);
    this.files.sort((a, b) => a.rel.localeCompare(b.rel));
    this.dirty = false;
    this.builtAt = Date.now();
  }

  walk(dir) {
    if (this.files.length >= this.maxFiles || this.bytes >= this.maxTotalBytes)
      return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (
        this.files.length >= this.maxFiles ||
        this.bytes >= this.maxTotalBytes
      )
        return;
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
      if (entry.isDirectory() && SKIP.has(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        this.walk(file);
        continue;
      }
      if (!entry.isFile() || !isText(file)) continue;
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (stat.size > this.maxFileBytes) continue;
      let text;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const index = this.files.length;
      const rel = relPath(this.root, file);
      const counts = new Map();
      let match;
      TOKEN.lastIndex = 0;
      while ((match = TOKEN.exec(text)) !== null) {
        const token = match[0].toLowerCase();
        counts.set(token, (counts.get(token) || 0) + 1);
      }
      for (const [token, count] of counts) {
        let bucket = this.postings.get(token);
        if (!bucket) {
          bucket = new Map();
          this.postings.set(token, bucket);
        }
        bucket.set(index, count);
      }
      const lines = text.split('\n');
      const symbols = [];
      lines.forEach((line, lineNumber) => {
        const decl = DECL.exec(line);
        if (decl)
          symbols.push({
            name: decl[1],
            line: lineNumber + 1,
            text: line.trim(),
          });
      });
      this.files.push({ rel, text, lines, symbols, size: stat.size });
      this.symbols.push(...symbols.map((symbol) => ({ ...symbol, path: rel })));
      this.bytes += stat.size;
    }
  }

  queryTokens(query) {
    const tokens = [];
    const re = new RegExp(TOKEN.source, 'g');
    let match;
    while ((match = re.exec(String(query || ''))) !== null)
      tokens.push(match[0].toLowerCase());
    return [...new Set(tokens)];
  }

  search(query, limit = 40) {
    this.ensure();
    const text = String(query || '').trim();
    if (!text) return [];
    const tokens = this.queryTokens(text);
    if (!tokens.length) return [];
    const scores = new Map();
    for (const token of tokens) {
      const bucket = this.postings.get(token);
      if (!bucket) continue;
      for (const [index, count] of bucket) {
        const file = this.files[index];
        const pathBoost = file.rel.toLowerCase().includes(token) ? 3 : 0;
        scores.set(index, (scores.get(index) || 0) + count + pathBoost);
      }
    }
    const phrase = text.toLowerCase();
    const results = [...scores.entries()]
      .map(([index, score]) => {
        const file = this.files[index];
        const line = file.lines.findIndex((value) =>
          value.toLowerCase().includes(phrase),
        );
        return {
          path: file.rel,
          score: score + (line >= 0 ? 12 : 0),
          line: line >= 0 ? line + 1 : 1,
          snippet: file.lines[line >= 0 ? line : 0].trim().slice(0, 240),
        };
      })
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
      .slice(0, Math.max(1, Math.min(200, Number(limit) || 40)));
    return results;
  }

  regex(pattern, flags = 'i', limit = 60) {
    this.ensure();
    let re;
    try {
      re = new RegExp(String(pattern), String(flags).replace(/[^gimsuy]/g, ''));
    } catch (error) {
      throw new Error(`invalid regular expression: ${error.message}`);
    }
    const out = [];
    for (const file of this.files) {
      for (let line = 0; line < file.lines.length; line++) {
        re.lastIndex = 0;
        if (re.test(file.lines[line])) {
          out.push({
            path: file.rel,
            line: line + 1,
            text: file.lines[line].trim().slice(0, 300),
          });
          if (out.length >= Math.max(1, Math.min(500, Number(limit) || 60)))
            return out;
        }
      }
    }
    return out;
  }

  findSymbols(query, limit = 80) {
    this.ensure();
    const needle = String(query || '').toLowerCase();
    return this.symbols
      .filter((symbol) => !needle || symbol.name.toLowerCase().includes(needle))
      .slice(0, Math.max(1, Math.min(500, Number(limit) || 80)));
  }

  outline(file, limit = 400) {
    this.ensure();
    const rel = String(file || '').replace(/^\.\//, '');
    const entry = this.files.find((item) => item.rel === rel);
    if (!entry) return null;
    return {
      path: entry.rel,
      symbols: entry.symbols.slice(
        0,
        Math.max(1, Math.min(1000, Number(limit) || 400)),
      ),
      lines: entry.lines.length,
    };
  }

  todos(limit = 120) {
    this.ensure();
    const out = [];
    for (const file of this.files) {
      for (let line = 0; line < file.lines.length; line++) {
        if (/\b(TODO|FIXME|HACK|XXX)\b/.test(file.lines[line])) {
          out.push({
            path: file.rel,
            line: line + 1,
            text: file.lines[line].trim().slice(0, 260),
          });
          if (out.length >= Math.max(1, Math.min(500, Number(limit) || 120)))
            return out;
        }
      }
    }
    return out;
  }

  metrics() {
    this.ensure();
    const languages = new Map();
    let lines = 0;
    for (const file of this.files) {
      const ext = path.extname(file.rel).slice(1).toLowerCase() || 'none';
      languages.set(ext, (languages.get(ext) || 0) + 1);
      lines += file.lines.length;
    }
    return {
      files: this.files.length,
      bytes: this.bytes,
      lines,
      symbols: this.symbols.length,
      tokens: this.postings.size,
      languages: [...languages.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([name, files]) => ({ name, files })),
      builtAt: this.builtAt,
    };
  }

  replace(query, replacement, options = {}) {
    this.ensure();
    const pattern = String(query || '');
    if (!pattern) throw new Error('query is required');
    const useRegex = Boolean(options.regex);
    const all = options.all !== false;
    const re = useRegex
      ? new RegExp(pattern, all ? 'g' : '')
      : new RegExp(
          pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          all ? 'g' : '',
        );
    const changed = [];
    for (const file of this.files) {
      if (!re.test(file.text)) continue;
      re.lastIndex = 0;
      const next = file.text.replace(
        re,
        String(replacement == null ? '' : replacement),
      );
      if (next === file.text) continue;
      fs.writeFileSync(path.join(this.root, file.rel), next);
      changed.push(file.rel);
    }
    if (changed.length) this.invalidate();
    return changed;
  }
}

module.exports = { SearchIndex };
