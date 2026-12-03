#!/usr/bin/env node
// Rewrites Unicode property escapes and ES2024 `v`-flag regexes so the bundle
// parses on nodejs-mobile's V8, which lacks both. Run after esbuild.
import fs from 'node:fs';
import path from 'node:path';
import * as acorn from 'acorn';
import rewritePattern from 'regexpu-core';

const root = process.argv[2];
if (!root) {
  console.error('usage: normalize_bundle_regex.mjs <bundle-dir>');
  process.exit(2);
}

const needsTransform = (pattern, flags) =>
  (flags.includes('u') || flags.includes('v')) &&
  (/\\[pP]\{/.test(pattern) || flags.includes('v'));

function transform(pattern, flags) {
  if (flags.includes('v')) {
    return rewritePattern(pattern, flags, { unicodeSetsFlag: 'transform' });
  }
  return rewritePattern(pattern, flags, { unicodeFlag: 'transform' });
}

function classContents(property) {
  const out = rewritePattern(`[\\p{${property}}]`, 'u', { unicodeFlag: 'transform' });
  if (out.startsWith('(?:[') && out.endsWith('])')) return out.slice(4, -2);
  if (out.startsWith('[') && out.endsWith(']')) return out.slice(1, -1);
  return out;
}

const outputFlags = (flags) =>
  flags.includes('v') ? flags.replace(/v/g, 'u') : flags.replace(/u/g, '');

function normalizeFile(file) {
  let changed = false;
  for (let pass = 0; pass < 3; pass++) {
    const code = fs.readFileSync(file, 'utf8');
    const edits = [];
    const tokenizer = acorn.tokenizer(code, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowHashBang: true,
    });
    for (;;) {
      const token = tokenizer.getToken();
      if (token.type.label === 'eof') break;
      if (token.type.label !== 'regexp') continue;
      const { pattern, flags } = token.value;
      if (!needsTransform(pattern, flags)) continue;
      edits.push({
        start: token.start,
        end: token.end,
        text: `/${transform(pattern, flags)}/${outputFlags(flags)}`,
      });
    }

    const dynamic = /new RegExp\("((?:[^"\\]|\\.)*)"\s*,\s*"([a-z]*)"\)/g;
    for (const match of code.matchAll(dynamic)) {
      let pattern;
      try {
        pattern = JSON.parse(`"${match[1]}"`);
      } catch {
        continue;
      }
      const flags = match[2];
      if (!needsTransform(pattern, flags)) continue;
      edits.push({
        start: match.index,
        end: match.index + match[0].length,
        text: `new RegExp(${JSON.stringify(transform(pattern, flags))}, ${JSON.stringify(outputFlags(flags))})`,
      });
    }


    // Regex patterns stored in template literals (emoji-regex) and the POSIX
    // class fragments in the Js table are built with new RegExp at runtime.
    for (const match of code.matchAll(/`([^`]*\\\\[pP]\{[^`]*)`/g)) {
      const raw = match[1];
      if (raw.includes('${') || !raw.startsWith('^') || !raw.endsWith('$') || raw.includes('\n')) continue;
      const runtime = raw.replace(/\\\\/g, '\\');
      if (!needsTransform(runtime, 'u')) continue;
      const out = transform(runtime, 'u')
        .replace(/\\/g, '\\\\')
        .replace(/`/g, '\\`')
        .replace(/\$\{/g, '\\${');
      edits.push({ start: match.index + 1, end: match.index + 1 + raw.length, text: out });
    }

    const jsMatch = code.match(/var Js = (\{[\s\S]*?\});/);
    if (jsMatch) {
      try {
        const table = Function("\"use strict\"; return (" + jsMatch[1] + ");")();
        let tableChanged = false;
        for (const [key, value] of Object.entries(table)) {
          if (!Array.isArray(value) || typeof value[0] !== 'string') continue;
          if (!/\\[pP]\{/.test(value[0])) continue;
          const runtime = value[0].replace(/\\\\/g, '\\');
          const replaced = runtime.replace(/\\[pP]\{([^}]+)\}/g, (_, property) => classContents(property));
          table[key] = [replaced, ...value.slice(1)];
          tableChanged = true;
        }
        if (tableChanged) {
          const text = 'var Js = ' + JSON.stringify(table) + ';';
          edits.push({ start: jsMatch.index, end: jsMatch.index + jsMatch[0].length, text });
        }
      } catch {}
    }

    if (edits.length === 0) break;
    edits.sort((a, b) => b.start - a.start);
    let out = code;
    for (const edit of edits) {
      out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
    }
    fs.writeFileSync(file, out);
    changed = true;
    console.log(`[regex] ${path.relative(root, file)}: pass ${pass + 1}, ${edits.length} edit(s)`);
  }
  return changed;
}

let changed = 0;
for (const file of fs.readdirSync(root, { recursive: true })) {
  const full = path.join(root, file);
  if (!fs.statSync(full).isFile() || !/\.(?:js|mjs)$/.test(file)) continue;
  if (normalizeFile(full)) changed += 1;
}
console.log(`[regex] normalized ${changed} file(s)`);
