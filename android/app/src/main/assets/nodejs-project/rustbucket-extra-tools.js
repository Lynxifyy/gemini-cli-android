'use strict';

/*
 * Rustbucket's extended tool catalog. Every tool is deterministic, workspace
 * scoped, and callable without a hosted model. The main toolkit registers this
 * module so the model sees one flat function list.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SKIP = new Set([
  '.git',
  '.gemini',
  '.gradle',
  '.idea',
  '.openhands',
  '.kotlin',
  '.cache',
  '.venv',
  'build',
  'bundle',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'target',
]);

function registerExtraTools(api) {
  const { add, handle, abs, write, json, text, root, requestText } = api;
  const names = [];
  const tool = (name, description, properties, required, fn) => {
    add(name, description, properties || {}, required || []);
    handle(name, fn);
    names.push(name);
  };
  const read = (value) => fs.readFileSync(abs(value), 'utf8');
  const file = (value) => abs(value);
  const rel = (value) =>
    path.relative(root, abs(value)).split(path.sep).join('/');
  const lines = (value) => String(value == null ? '' : value).split(/\r?\n/);
  const words = (value) =>
    String(value || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  const sentences = (value) =>
    String(value || '').match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [];
  const truncate = (value, n) => {
    const s = String(value == null ? '' : value);
    return s.length > n ? `${s.slice(0, n)}\n… truncated` : s;
  };
  const jsonOut = (value) => json(value);
  const slug = (value) =>
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'untitled';
  const camel = (value) =>
    words(value)
      .map((w, i) =>
        i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase(),
      )
      .join('');
  const pascal = (value) =>
    words(value)
      .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
      .join('');
  const snake = (value) =>
    words(value)
      .map((w) => w.toLowerCase())
      .join('_');
  const kebab = (value) =>
    words(value)
      .map((w) => w.toLowerCase())
      .join('-');
  const constant = (value) =>
    words(value)
      .map((w) => w.toUpperCase())
      .join('_');
  const title = (value) =>
    words(value)
      .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  const stripHtml = (value) =>
    String(value || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  const allFiles = (max = 5000) => {
    const out = [];
    const walk = (dir) => {
      if (out.length >= max) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (out.length >= max) return;
        if (entry.name.startsWith('.') && entry.name !== '.env.example')
          continue;
        if (entry.isDirectory() && SKIP.has(entry.name)) continue;
        const child = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(child);
        else if (entry.isFile()) out.push(child);
      }
    };
    walk(root);
    return out;
  };
  const codeFiles = (max = 5000) =>
    allFiles(max).filter((p) =>
      /\.(rs|kt|kts|java|js|mjs|cjs|ts|tsx|py|go|c|h|cc|cpp|hpp|cs|swift|rb|php|sh|bash|sql|html|css|xml|gradle|toml|yml|yaml)$/i.test(
        p,
      ),
    );
  const firstNumber = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  const sha = (value, algorithm = 'sha256') =>
    crypto.createHash(algorithm).update(value).digest('hex');
  const base64 = (value) =>
    Buffer.from(String(value || ''), 'utf8').toString('base64');
  const unbase64 = (value) =>
    Buffer.from(String(value || ''), 'base64').toString('utf8');

  // Text tools: 40 deterministic transforms and extractors.
  tool(
    'rb_text_upper',
    'Uppercase text.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => text(a.text).toUpperCase(),
  );
  tool(
    'rb_text_lower',
    'Lowercase text.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => text(a.text).toLowerCase(),
  );
  tool(
    'rb_text_title',
    'Title-case text.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => title(a.text),
  );
  tool(
    'rb_text_sentence',
    'Sentence-case text.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => text(a.text).replace(/(^\s*\w|[.!?]\s+\w)/g, (m) => m.toUpperCase()),
  );
  tool(
    'rb_text_camel',
    'Convert text to camelCase.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => camel(a.text),
  );
  tool(
    'rb_text_snake',
    'Convert text to snake_case.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => snake(a.text),
  );
  tool(
    'rb_text_kebab',
    'Convert text to kebab-case.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => kebab(a.text),
  );
  tool(
    'rb_text_pascal',
    'Convert text to PascalCase.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => pascal(a.text),
  );
  tool(
    'rb_text_constant',
    'Convert text to CONSTANT_CASE.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => constant(a.text),
  );
  tool(
    'rb_text_slug',
    'Create a URL slug.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => slug(a.text),
  );
  tool(
    'rb_text_reverse',
    'Reverse text by character.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => Array.from(text(a.text)).reverse().join(''),
  );
  tool(
    'rb_text_sort_lines',
    'Sort lines ascending.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .sort((x, y) => x.localeCompare(y))
        .join('\n'),
  );
  tool(
    'rb_text_sort_lines_desc',
    'Sort lines descending.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .sort((x, y) => y.localeCompare(x))
        .join('\n'),
  );
  tool(
    'rb_text_dedupe_lines',
    'Remove duplicate lines while preserving order.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => [...new Set(lines(a.text))].join('\n'),
  );
  tool(
    'rb_text_trim_lines',
    'Trim trailing whitespace from every line.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .map((line) => line.replace(/[ \t]+$/, ''))
        .join('\n'),
  );
  tool(
    'rb_text_number_lines',
    'Number every line.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .map((line, i) => `${String(i + 1).padStart(3, ' ')}  ${line}`)
        .join('\n'),
  );
  tool(
    'rb_text_wrap',
    'Wrap text at a column.',
    { text: { type: 'STRING' }, width: { type: 'NUMBER' } },
    ['text'],
    (a) => {
      const width = Math.max(20, firstNumber(a.width, 80));
      const out = [];
      let line = '';
      for (const word of words(a.text)) {
        if ((line + ' ' + word).trim().length > width) {
          out.push(line);
          line = word;
        } else line = `${line} ${word}`.trim();
      }
      if (line) out.push(line);
      return out.join('\n');
    },
  );
  tool(
    'rb_text_indent',
    'Indent every line.',
    { text: { type: 'STRING' }, spaces: { type: 'NUMBER' } },
    ['text'],
    (a) =>
      lines(a.text)
        .map((line) => ' '.repeat(Math.max(1, firstNumber(a.spaces, 2))) + line)
        .join('\n'),
  );
  tool(
    'rb_text_outdent',
    'Remove leading indentation.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .map((line) => line.replace(/^[ \t]{1,4}/, ''))
        .join('\n'),
  );
  tool(
    'rb_text_strip_html',
    'Strip HTML tags and entities.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => stripHtml(a.text),
  );
  tool(
    'rb_text_markdown_plain',
    'Convert Markdown to plain text.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      stripHtml(
        text(a.text)
          .replace(/^#{1,6}\s+/gm, '')
          .replace(/[*_~`]/g, '')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
      ),
  );
  tool(
    'rb_text_word_count',
    'Count words.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => String(words(a.text).length),
  );
  tool(
    'rb_text_char_count',
    'Count characters.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => String(text(a.text).length),
  );
  tool(
    'rb_text_sentence_count',
    'Count sentences.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => String(sentences(a.text).length),
  );
  tool(
    'rb_text_reading_time',
    'Estimate reading time in minutes.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => `${Math.max(1, Math.ceil(words(a.text).length / 220))} min`,
  );
  tool(
    'rb_text_keywords',
    'Extract frequent meaningful words.',
    { text: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['text'],
    (a) => {
      const stop = new Set(
        'the a an and or but if then than that this these those to of in on for with from is are was were be been being it its as at by can could should would will just not you your we our they their i me my'.split(
          ' ',
        ),
      );
      const counts = new Map();
      for (const word of words(a.text)
        .map((w) => w.toLowerCase().replace(/[^a-z0-9_-]/g, ''))
        .filter((w) => w.length > 2 && !stop.has(w)))
        counts.set(word, (counts.get(word) || 0) + 1);
      return (
        [...counts.entries()]
          .sort((x, y) => y[1] - x[1])
          .slice(0, Math.max(1, firstNumber(a.limit, 12)))
          .map(([w, n]) => `${w} (${n})`)
          .join('\n') || 'no keywords'
      );
    },
  );
  tool(
    'rb_text_extract_emails',
    'Extract email addresses.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      (
        text(a.text).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []
      ).join('\n') || 'no emails',
  );
  tool(
    'rb_text_extract_urls',
    'Extract URLs.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      (text(a.text).match(/https?:\/\/[^\s)>\]]+/gi) || []).join('\n') ||
      'no URLs',
  );
  tool(
    'rb_text_extract_phones',
    'Extract phone-like numbers.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      (text(a.text).match(/\+?\d[\d ()-]{7,}\d/g) || []).join('\n') ||
      'no phone numbers',
  );
  tool(
    'rb_text_extract_dates',
    'Extract date-like strings.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      (
        text(a.text).match(
          /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g,
        ) || []
      ).join('\n') || 'no dates',
  );
  tool(
    'rb_text_extract_hashtags',
    'Extract hashtags.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => (text(a.text).match(/#[\w-]+/g) || []).join('\n') || 'no hashtags',
  );
  tool(
    'rb_text_extract_mentions',
    'Extract @mentions.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => (text(a.text).match(/@[\w.-]+/g) || []).join('\n') || 'no mentions',
  );
  tool(
    'rb_text_extract_code_blocks',
    'Extract fenced code blocks.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => {
      const found = [...text(a.text).matchAll(/```[\w-]*\n([\s\S]*?)```/g)].map(
        (m, i) => `--- block ${i + 1} ---\n${m[1].trimEnd()}`,
      );
      return found.join('\n\n') || 'no fenced code blocks';
    },
  );
  tool(
    'rb_text_extract_links',
    'Extract Markdown links.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      [...text(a.text).matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)]
        .map((m) => `${m[1]} -> ${m[2]}`)
        .join('\n') || 'no Markdown links',
  );
  tool(
    'rb_text_extract_tables',
    'Extract Markdown tables.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => {
      const rows = lines(a.text).filter((line) => /^\s*\|.*\|\s*$/.test(line));
      return rows.join('\n') || 'no Markdown table rows';
    },
  );
  tool(
    'rb_text_headings',
    'Extract Markdown headings.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .filter((line) => /^#{1,6}\s+/.test(line))
        .join('\n') || 'no headings',
  );
  tool(
    'rb_text_bullets',
    'Extract bullet lines.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .filter((line) => /^\s*[-*+]\s+/.test(line))
        .join('\n') || 'no bullets',
  );
  tool(
    'rb_text_quote',
    'Quote every line.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .map((line) => `> ${line}`)
        .join('\n'),
  );
  tool(
    'rb_text_csv_to_json',
    'Convert CSV to JSON.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => {
      const rows = lines(a.text)
        .filter((line) => line.trim())
        .map((line) =>
          line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, '')),
        );
      if (!rows.length) return '[]';
      const header = rows.shift();
      return jsonOut(
        rows.map((row) =>
          Object.fromEntries(header.map((key, i) => [key, row[i] || ''])),
        ),
      );
    },
  );
  tool(
    'rb_text_json_to_csv',
    'Convert an array of JSON objects to CSV.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => {
      const data = JSON.parse(text(a.text));
      if (!Array.isArray(data) || !data.length) return '';
      const keys = [...new Set(data.flatMap((row) => Object.keys(row || {})))];
      return [
        keys.join(','),
        ...data.map((row) =>
          keys
            .map((key) => JSON.stringify(row[key] == null ? '' : row[key]))
            .join(','),
        ),
      ].join('\n');
    },
  );
  tool(
    'rb_text_truncate',
    'Truncate text safely.',
    { text: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['text'],
    (a) => truncate(a.text, Math.max(20, firstNumber(a.limit, 500))),
  );

  // Code generation: 35 scaffolds that write real, complete starter files.
  const emit = (target, content) => {
    const filePath = write(target, content);
    return `created ${path.relative(root, filePath)}`;
  };
  const codeName = (a, fallback) =>
    pascal(a.name || fallback || 'Rustbucket').replace(/[^A-Za-z0-9_]/g, '') ||
    fallback ||
    'Rustbucket';
  const codePath = (a, fallback) => a.path || fallback;
  const codeGen = [
    [
      'rb_code_rust_struct',
      'Generate a Rust struct with serde-ready fields.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/rust/model.rs'),
          `use serde::{Deserialize, Serialize};\n\n#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${codeName(a, 'Model')} {\n    pub id: String,\n    pub name: String,\n}\n`,
        ),
    ],
    [
      'rb_code_rust_enum',
      'Generate a Rust enum with Display.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/rust/state.rs'),
          `use std::fmt;\n\n#[derive(Debug, Clone, Copy, PartialEq, Eq)]\npub enum ${codeName(a, 'State')} {\n    Idle,\n    Running,\n    Done,\n}\n\nimpl fmt::Display for ${codeName(a, 'State')} {\n    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {\n        write!(f, "{:?}", self)\n    }\n}\n`,
        ),
    ],
    [
      'rb_code_rust_test',
      'Generate a Rust unit-test module.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/rust/tests.rs'),
          `#[cfg(test)]\nmod tests {\n    use super::*;\n\n    #[test]\n    fn ${snake(a.name || 'works')}() {\n        assert_eq!(2 + 2, 4);\n    }\n}\n`,
        ),
    ],
    [
      'rb_code_rust_http',
      'Generate a Rust HTTP client with reqwest.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/rust/http.rs'),
          `use reqwest::Client;\nuse serde::Deserialize;\n\n#[derive(Debug, Deserialize)]\npub struct Response {\n    pub ok: bool,\n}\n\npub async fn fetch(url: &str) -> Result<Response, reqwest::Error> {\n    Client::new().get(url).send().await?.json().await\n}\n`,
        ),
    ],
    [
      'rb_code_cpp_class',
      'Generate a C++ class header.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/cpp/model.hpp'),
          `#pragma once\n\n#include <string>\n\nclass ${codeName(a, 'Model')} {\npublic:\n    explicit ${codeName(a, 'Model')}(std::string name) : name_(std::move(name)) {}\n    const std::string &name() const { return name_; }\n\nprivate:\n    std::string name_;\n};\n`,
        ),
    ],
    [
      'rb_code_cpp_header',
      'Generate a C++ header guard skeleton.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/cpp/header.hpp'),
          `#pragma once\n\nnamespace rustbucket {\n\nvoid ${snake(a.name || 'run')}();\n\n}  // namespace rustbucket\n`,
        ),
    ],
    [
      'rb_code_cpp_test',
      'Generate a C++ test skeleton.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/cpp/test.cpp'),
          `#include <cassert>\n\nint main() {\n    assert(2 + 2 == 4);\n    return 0;\n}\n`,
        ),
    ],
    [
      'rb_code_kotlin_data_class',
      'Generate a Kotlin data class.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/kotlin/Model.kt'),
          `data class ${codeName(a, 'Model')}(\n    val id: String,\n    val name: String,\n)\n`,
        ),
    ],
    [
      'rb_code_kotlin_compose_screen',
      'Generate a Compose Material 3 screen.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/kotlin/Screen.kt'),
          `package com.rustbucket.generated\n\nimport androidx.compose.foundation.layout.*\nimport androidx.compose.material3.*\nimport androidx.compose.runtime.Composable\nimport androidx.compose.ui.Modifier\nimport androidx.compose.ui.unit.dp\n\n@Composable\nfun ${codeName(a, 'Screen')}() {\n    Column(Modifier.fillMaxSize().padding(24.dp)) {\n        Text("${codeName(a, 'Screen')}", style = MaterialTheme.typography.headlineMedium)\n        Spacer(Modifier.height(12.dp))\n        Text("Generated by Rustbucket")\n    }\n}\n`,
        ),
    ],
    [
      'rb_code_kotlin_test',
      'Generate a Kotlin JUnit test.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/kotlin/ModelTest.kt'),
          `import org.junit.Assert.assertEquals\nimport org.junit.Test\n\nclass ${codeName(a, 'Model')}Test {\n    @Test\n    fun works() {\n        assertEquals(4, 2 + 2)\n    }\n}\n`,
        ),
    ],
    [
      'rb_code_java_pojo',
      'Generate a Java POJO.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/java/Model.java'),
          `public final class ${codeName(a, 'Model')} {\n    private final String name;\n\n    public ${codeName(a, 'Model')}(String name) {\n        this.name = name;\n    }\n\n    public String getName() {\n        return name;\n    }\n}\n`,
        ),
    ],
    [
      'rb_code_java_test',
      'Generate a Java JUnit test.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/java/ModelTest.java'),
          `import static org.junit.Assert.assertEquals;\nimport org.junit.Test;\n\npublic class ${codeName(a, 'Model')}Test {\n    @Test\n    public void works() {\n        assertEquals(4, 2 + 2);\n    }\n}\n`,
        ),
    ],
    [
      'rb_code_python_dataclass',
      'Generate a Python dataclass.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/python/model.py'),
          `from dataclasses import dataclass\n\n@dataclass\nclass ${codeName(a, 'Model')}:\n    id: str\n    name: str\n`,
        ),
    ],
    [
      'rb_code_python_cli',
      'Generate a Python CLI with argparse.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/python/cli.py'),
          `import argparse\n\ndef main() -> int:\n    parser = argparse.ArgumentParser()\n    parser.add_argument("--name", default="${codeName(a, 'Rustbucket')}")\n    args = parser.parse_args()\n    print(f"hello {args.name}")\n    return 0\n\nif __name__ == "__main__":\n    raise SystemExit(main())\n`,
        ),
    ],
    [
      'rb_code_python_test',
      'Generate a Python pytest test.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/python/test_model.py'),
          `def test_works():\n    assert 2 + 2 == 4\n`,
        ),
    ],
    [
      'rb_code_js_function',
      'Generate a modern JavaScript function.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/js/function.js'),
          `export function ${camel(a.name || 'run')}(value) {\n  return value == null ? '' : String(value);\n}\n`,
        ),
    ],
    [
      'rb_code_ts_interface',
      'Generate a TypeScript interface.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/ts/model.ts'),
          `export interface ${codeName(a, 'Model')} {\n  id: string;\n  name: string;\n}\n`,
        ),
    ],
    [
      'rb_code_ts_test',
      'Generate a TypeScript test.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/ts/model.test.ts'),
          `import { describe, expect, it } from 'vitest';\n\ndescribe('${codeName(a, 'Model')}', () => {\n  it('adds', () => expect(2 + 2).toBe(4));\n});\n`,
        ),
    ],
    [
      'rb_code_go_struct',
      'Generate a Go struct.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/go/model.go'),
          `package main\n\ntype ${codeName(a, 'Model')} struct {\n\tID   string\n\tName string\n}\n`,
        ),
    ],
    [
      'rb_code_go_test',
      'Generate a Go test.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/go/model_test.go'),
          `package main\n\nimport "testing"\n\nfunc TestWorks(t *testing.T) {\n\tif 2+2 != 4 {\n\t\tt.Fatal("math is broken")\n\t}\n}\n`,
        ),
    ],
    [
      'rb_code_csharp_class',
      'Generate a C# class.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/csharp/Model.cs'),
          `namespace Rustbucket.Generated;\n\npublic sealed class ${codeName(a, 'Model')}\n{\n    public string Name { get; }\n\n    public ${codeName(a, 'Model')}(string name) => Name = name;\n}\n`,
        ),
    ],
    [
      'rb_code_sql_table',
      'Generate a SQL table.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/sql/schema.sql'),
          `CREATE TABLE ${snake(a.name || 'items')} (\n    id TEXT PRIMARY KEY,\n    name TEXT NOT NULL,\n    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP\n);\n`,
        ),
    ],
    [
      'rb_code_sql_query',
      'Generate a safe parameterized SQL query.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/sql/query.sql'),
          `SELECT id, name\nFROM ${snake(a.name || 'items')}\nWHERE name = ?\nORDER BY name\nLIMIT 50;\n`,
        ),
    ],
    [
      'rb_code_html_page',
      'Generate a complete responsive HTML page.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/web/index.html'),
          `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${codeName(a, 'Rustbucket')}</title>\n  <style>body{font-family:system-ui;margin:0;background:#0b0806;color:#ffe9d6;display:grid;place-items:center;min-height:100vh}main{padding:2rem;border:1px solid #8a3a00;border-radius:24px}</style>\n</head>\n<body><main><h1>${codeName(a, 'Rustbucket')}</h1><p>Built locally.</p></main></body>\n</html>\n`,
        ),
    ],
    [
      'rb_code_css_card',
      'Generate a polished CSS card.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/web/card.css'),
          `.card {\n  padding: 1.25rem;\n  border-radius: 1.25rem;\n  background: linear-gradient(145deg, #1f1712, #0b0806);\n  border: 1px solid #8a3a00;\n  color: #ffe9d6;\n  box-shadow: 0 18px 60px rgba(255, 120, 30, .16);\n}\n`,
        ),
    ],
    [
      'rb_code_js_component',
      'Generate a dependency-free web component.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/web/component.js'),
          `export class ${codeName(a, 'Widget')} extends HTMLElement {\n  connectedCallback() {\n    this.innerHTML = '<button type="button">${codeName(a, 'Widget')}</button>';\n  }\n}\ncustomElements.define('${kebab(a.name || 'widget')}', ${codeName(a, 'Widget')});\n`,
        ),
    ],
    [
      'rb_code_react_component',
      'Generate a React function component.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/web/Component.jsx'),
          `export default function ${codeName(a, 'Widget')}() {\n  return <section><h2>${codeName(a, 'Widget')}</h2></section>;\n}\n`,
        ),
    ],
    [
      'rb_code_dockerfile',
      'Generate a production Dockerfile.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/docker/Dockerfile'),
          `FROM node:20-alpine\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci --omit=dev\nCOPY . .\nUSER node\nCMD ["node", "index.js"]\n`,
        ),
    ],
    [
      'rb_code_compose_file',
      'Generate a Docker Compose file.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/docker/compose.yml'),
          `services:\n  app:\n    build: .\n    ports:\n      - "8080:8080"\n    restart: unless-stopped\n`,
        ),
    ],
    [
      'rb_code_makefile',
      'Generate a Makefile.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/Makefile'),
          `.PHONY: test build\n\ntest:\n\t@echo "running tests"\n\nbuild:\n\t@echo "building"\n`,
        ),
    ],
    [
      'rb_code_gitignore',
      'Generate a multi-language .gitignore.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/.gitignore'),
          `node_modules/\nbuild/\ndist/\n.gradle/\n.idea/\ntarget/\n*.apk\n*.jks\n.env\n`,
        ),
    ],
    [
      'rb_code_license_mit',
      'Generate an MIT licence.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/LICENSE'),
          `MIT License\n\nCopyright (c) ${new Date().getFullYear()} ${codeName(a, 'Rustbucket')}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction.\n`,
        ),
    ],
    [
      'rb_code_readme',
      'Generate a project README.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/README.md'),
          `# ${codeName(a, 'Rustbucket')}\n\nGenerated by Rustbucket.\n\n## Run\n\n\`\`\`sh\nmake test\n\`\`\`\n`,
        ),
    ],
    [
      'rb_code_changelog',
      'Generate a Keep-a-Changelog file.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, 'generated/CHANGELOG.md'),
          `# Changelog\n\n## [Unreleased]\n\n### Added\n\n- Initial ${codeName(a, 'Rustbucket')} scaffold.\n`,
        ),
    ],
    [
      'rb_code_ci_workflow',
      'Generate a GitHub Actions CI workflow.',
      { name: { type: 'STRING' }, path: { type: 'STRING' } },
      (a) =>
        emit(
          codePath(a, '.github/workflows/ci.yml'),
          `name: CI\non: [push, pull_request]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: echo "add your test command"\n`,
        ),
    ],
  ];
  for (const [name, description, props, fn] of codeGen)
    tool(name, description, props, [], fn);

  // File tools: 35 inspect, transform, and organize operations.
  const mime = (ext) =>
    ({
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.pdf': 'application/pdf',
      '.json': 'application/json',
      '.js': 'text/javascript',
      '.mjs': 'text/javascript',
      '.ts': 'text/typescript',
      '.kt': 'text/x-kotlin',
      '.java': 'text/x-java',
      '.rs': 'text/x-rust',
      '.py': 'text/x-python',
      '.html': 'text/html',
      '.css': 'text/css',
      '.md': 'text/markdown',
      '.txt': 'text/plain',
      '.zip': 'application/zip',
      '.apk': 'application/vnd.android.package-archive',
    })[ext.toLowerCase()] || 'application/octet-stream';
  tool(
    'rb_file_sha256',
    'SHA-256 a file.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => sha(fs.readFileSync(file(a.path))),
  );
  tool(
    'rb_file_md5',
    'MD5 a file.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => sha(fs.readFileSync(file(a.path)), 'md5'),
  );
  tool(
    'rb_file_mime',
    'Detect a file MIME type from its extension.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => mime(path.extname(file(a.path))),
  );
  tool(
    'rb_file_permissions',
    'Show file mode bits.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => (fs.statSync(file(a.path)).mode & 0o777).toString(8),
  );
  tool(
    'rb_file_lines',
    'Count lines in a file.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => String(lines(read(a.path)).length),
  );
  tool(
    'rb_file_head',
    'Read the first N lines.',
    { path: { type: 'STRING' }, lines: { type: 'NUMBER' } },
    ['path'],
    (a) =>
      lines(read(a.path))
        .slice(0, Math.max(1, firstNumber(a.lines, 20)))
        .join('\n'),
  );
  tool(
    'rb_file_tail',
    'Read the last N lines.',
    { path: { type: 'STRING' }, lines: { type: 'NUMBER' } },
    ['path'],
    (a) =>
      lines(read(a.path))
        .slice(-Math.max(1, firstNumber(a.lines, 20)))
        .join('\n'),
  );
  tool(
    'rb_file_replace',
    'Replace literal text in a file.',
    {
      path: { type: 'STRING' },
      find: { type: 'STRING' },
      replace: { type: 'STRING' },
    },
    ['path', 'find', 'replace'],
    (a) => {
      const before = read(a.path);
      const after = before.split(text(a.find)).join(text(a.replace));
      if (after === before) return 'no matches';
      write(a.path, after);
      return `replaced ${before.split(text(a.find)).length - 1} occurrence(s)`;
    },
  );
  tool(
    'rb_file_replace_regex',
    'Replace a regular expression in a file.',
    {
      path: { type: 'STRING' },
      pattern: { type: 'STRING' },
      replace: { type: 'STRING' },
      flags: { type: 'STRING' },
    },
    ['path', 'pattern', 'replace'],
    (a) => {
      const re = new RegExp(text(a.pattern), text(a.flags || 'g'));
      const before = read(a.path);
      const after = before.replace(re, text(a.replace));
      if (after === before) return 'no matches';
      write(a.path, after);
      return 'regex replacement written';
    },
  );
  tool(
    'rb_file_insert',
    'Insert text at a 1-based line.',
    {
      path: { type: 'STRING' },
      line: { type: 'NUMBER' },
      text: { type: 'STRING' },
    },
    ['path', 'line', 'text'],
    (a) => {
      const rows = lines(read(a.path));
      rows.splice(Math.max(0, firstNumber(a.line, 1) - 1), 0, text(a.text));
      write(a.path, rows.join('\n'));
      return 'inserted';
    },
  );
  tool(
    'rb_file_prepend',
    'Prepend text to a file.',
    { path: { type: 'STRING' }, text: { type: 'STRING' } },
    ['path', 'text'],
    (a) => {
      write(a.path, text(a.text) + read(a.path));
      return 'prepended';
    },
  );
  tool(
    'rb_file_truncate',
    'Truncate a file to N bytes.',
    { path: { type: 'STRING' }, bytes: { type: 'NUMBER' } },
    ['path'],
    (a) => {
      fs.truncateSync(file(a.path), Math.max(0, firstNumber(a.bytes, 0)));
      return 'truncated';
    },
  );
  tool(
    'rb_file_touch',
    'Create or update a file timestamp.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => {
      const p = file(a.path);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      if (!fs.existsSync(p)) fs.writeFileSync(p, '');
      const now = new Date();
      fs.utimesSync(p, now, now);
      return `touched ${rel(p)}`;
    },
  );
  tool(
    'rb_file_find',
    'Find files by glob-like substring.',
    { query: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['query'],
    (a) =>
      allFiles(20000)
        .filter((p) =>
          rel(p).toLowerCase().includes(text(a.query).toLowerCase()),
        )
        .slice(0, Math.max(1, firstNumber(a.limit, 100)))
        .map(rel)
        .join('\n') || 'no matches',
  );
  tool(
    'rb_file_largest',
    'List the largest workspace files.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) =>
      allFiles(20000)
        .map((p) => [rel(p), fs.statSync(p).size])
        .sort((x, y) => y[1] - x[1])
        .slice(0, Math.max(1, firstNumber(a.limit, 20)))
        .map(([p, n]) => `${n}\t${p}`)
        .join('\n'),
  );
  tool(
    'rb_file_recent',
    'List recently modified files.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) =>
      allFiles(20000)
        .map((p) => [rel(p), fs.statSync(p).mtimeMs])
        .sort((x, y) => y[1] - x[1])
        .slice(0, Math.max(1, firstNumber(a.limit, 20)))
        .map(([p, n]) => `${new Date(n).toISOString()}\t${p}`)
        .join('\n'),
  );
  tool('rb_file_duplicates', 'Find duplicate files by SHA-256.', {}, [], () => {
    const seen = new Map();
    const dupes = [];
    for (const p of allFiles(20000)) {
      const digest = sha(fs.readFileSync(p));
      if (seen.has(digest)) dupes.push(`${rel(p)} == ${seen.get(digest)}`);
      else seen.set(digest, rel(p));
    }
    return dupes.join('\n') || 'no duplicate files';
  });
  tool(
    'rb_file_tree_json',
    'Return a JSON workspace tree.',
    { path: { type: 'STRING' }, depth: { type: 'NUMBER' } },
    [],
    (a) => {
      const base = abs(a.path || '.');
      const maxDepth = Math.max(1, firstNumber(a.depth, 3));
      const walk = (dir, depth) => {
        if (depth > maxDepth) return [];
        let entries = [];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return [];
        }
        return entries
          .filter(
            (e) =>
              !e.name.startsWith('.') && !(e.isDirectory() && SKIP.has(e.name)),
          )
          .map((e) => {
            const p = path.join(dir, e.name);
            return {
              name: e.name,
              path: rel(p),
              dir: e.isDirectory(),
              children: e.isDirectory() ? walk(p, depth + 1) : undefined,
            };
          });
      };
      return jsonOut(walk(base, 1));
    },
  );
  tool(
    'rb_file_word_count',
    'Count words in a file.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => String(words(read(a.path)).length),
  );
  tool(
    'rb_file_json_pretty',
    'Pretty-print a JSON file.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => {
      write(a.path, JSON.stringify(JSON.parse(read(a.path)), null, 2));
      return 'pretty-printed';
    },
  );
  tool(
    'rb_file_json_minify',
    'Minify a JSON file.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => {
      write(a.path, JSON.stringify(JSON.parse(read(a.path))));
      return 'minified';
    },
  );
  tool(
    'rb_file_csv_json',
    'Convert a CSV file to a JSON file.',
    { path: { type: 'STRING' }, out: { type: 'STRING' } },
    ['path'],
    (a) => {
      const rows = lines(read(a.path))
        .filter((line) => line.trim())
        .map((line) =>
          line.split(',').map((c) => c.trim().replace(/^"|"$/g, '')),
        );
      const header = rows.shift() || [];
      const data = rows.map((row) =>
        Object.fromEntries(header.map((key, i) => [key, row[i] || ''])),
      );
      const target = a.out || a.path.replace(/\.[^.]+$/, '') + '.json';
      write(target, JSON.stringify(data, null, 2));
      return `wrote ${rel(abs(target))}`;
    },
  );
  tool(
    'rb_file_json_csv',
    'Convert a JSON array file to CSV.',
    { path: { type: 'STRING' }, out: { type: 'STRING' } },
    ['path'],
    (a) => {
      const data = JSON.parse(read(a.path));
      const keys = [
        ...new Set((data || []).flatMap((row) => Object.keys(row || {}))),
      ];
      const csv = [
        keys.join(','),
        ...data.map((row) =>
          keys
            .map((key) => JSON.stringify(row[key] == null ? '' : row[key]))
            .join(','),
        ),
      ].join('\n');
      const target = a.out || a.path.replace(/\.[^.]+$/, '') + '.csv';
      write(target, csv);
      return `wrote ${rel(abs(target))}`;
    },
  );
  tool(
    'rb_file_xml_pretty',
    'Indent an XML file.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => {
      let depth = 0;
      const out = read(a.path)
        .replace(/>\s*</g, '><')
        .replace(/></g, '>\n<')
        .split('\n')
        .map((line) => {
          if (/^<\//.test(line)) depth = Math.max(0, depth - 1);
          const value = '  '.repeat(depth) + line;
          if (/^<[^/!?][^>]*[^/]>$/.test(line)) depth++;
          return value;
        })
        .join('\n');
      write(a.path, out);
      return 'xml formatted';
    },
  );
  tool(
    'rb_file_markdown_toc',
    'Generate a Markdown table of contents.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) =>
      lines(read(a.path))
        .filter((line) => /^#{1,6}\s+/.test(line))
        .map((line) => {
          const level = line.match(/^#+/)[0].length;
          const label = line.replace(/^#+\s+/, '').trim();
          return `${'  '.repeat(level - 1)}- [${label}](#${slug(label)})`;
        })
        .join('\n') || 'no headings',
  );
  tool(
    'rb_file_line_endings',
    'Convert line endings to LF or CRLF.',
    { path: { type: 'STRING' }, style: { type: 'STRING' } },
    ['path'],
    (a) => {
      const style = text(a.style || 'lf').toLowerCase();
      const body = read(a.path).replace(/\r\n/g, '\n');
      write(a.path, style === 'crlf' ? body.replace(/\n/g, '\r\n') : body);
      return `line endings: ${style}`;
    },
  );
  tool(
    'rb_file_merge',
    'Merge two files into a third.',
    { a: { type: 'STRING' }, b: { type: 'STRING' }, out: { type: 'STRING' } },
    ['a', 'b', 'out'],
    (a) => {
      write(a.out, read(a.a) + '\n' + read(a.b));
      return `merged into ${rel(abs(a.out))}`;
    },
  );
  tool(
    'rb_file_split',
    'Split a text file into line chunks.',
    {
      path: { type: 'STRING' },
      lines: { type: 'NUMBER' },
      prefix: { type: 'STRING' },
    },
    ['path'],
    (a) => {
      const rows = lines(read(a.path));
      const size = Math.max(1, firstNumber(a.lines, 200));
      const base = a.prefix || a.path.replace(/\.[^.]+$/, '');
      let count = 0;
      for (let i = 0; i < rows.length; i += size) {
        write(
          `${base}-${String(count + 1).padStart(3, '0')}.txt`,
          rows.slice(i, i + size).join('\n'),
        );
        count++;
      }
      return `split into ${count} files`;
    },
  );
  tool(
    'rb_file_chunk',
    'Split a text file by character count.',
    {
      path: { type: 'STRING' },
      chars: { type: 'NUMBER' },
      prefix: { type: 'STRING' },
    },
    ['path'],
    (a) => {
      const body = read(a.path);
      const size = Math.max(100, firstNumber(a.chars, 8000));
      const base = a.prefix || a.path.replace(/\.[^.]+$/, '');
      let count = 0;
      for (let i = 0; i < body.length; i += size) {
        write(
          `${base}-${String(count + 1).padStart(3, '0')}.txt`,
          body.slice(i, i + size),
        );
        count++;
      }
      return `split into ${count} chunks`;
    },
  );
  tool(
    'rb_file_compare',
    'Compare two text files and report changed lines.',
    { a: { type: 'STRING' }, b: { type: 'STRING' } },
    ['a', 'b'],
    (a) => {
      const left = lines(read(a.a));
      const right = lines(read(a.b));
      const max = Math.max(left.length, right.length);
      const out = [];
      for (let i = 0; i < max; i++)
        if (left[i] !== right[i])
          out.push(
            `${i + 1}: - ${left[i] || ''}\n${i + 1}: + ${right[i] || ''}`,
          );
      return out.slice(0, 400).join('\n') || 'files are identical';
    },
  );
  tool(
    'rb_file_binary_check',
    'Check whether a file looks binary.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => (fs.readFileSync(file(a.path)).includes(0) ? 'binary' : 'text'),
  );
  tool('rb_file_ext_stats', 'Count files by extension.', {}, [], () => {
    const counts = new Map();
    for (const p of allFiles(20000)) {
      const ext = path.extname(p) || '(none)';
      counts.set(ext, (counts.get(ext) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((x, y) => y[1] - x[1])
      .map(([e, n]) => `${e}: ${n}`)
      .join('\n');
  });
  tool('rb_file_dir_size', 'Report directory sizes.', {}, [], () => {
    const sizes = new Map();
    for (const p of allFiles(20000)) {
      const top = rel(p).split('/')[0];
      sizes.set(top, (sizes.get(top) || 0) + fs.statSync(p).size);
    }
    return [...sizes.entries()]
      .sort((x, y) => y[1] - x[1])
      .map(([d, n]) => `${n}\t${d}`)
      .join('\n');
  });
  tool('rb_file_empty_dirs', 'Find empty directories.', {}, [], () => {
    const out = [];
    const walk = (dir) => {
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      if (!entries.length) out.push(rel(dir));
      for (const e of entries)
        if (e.isDirectory() && !SKIP.has(e.name)) walk(path.join(dir, e.name));
    };
    walk(root);
    return out.join('\n') || 'no empty directories';
  });
  tool(
    'rb_file_symlinks',
    'Find symlinks in the workspace.',
    {},
    [],
    () =>
      allFiles(20000)
        .filter((p) => {
          try {
            return fs.lstatSync(p).isSymbolicLink();
          } catch {
            return false;
          }
        })
        .map(rel)
        .join('\n') || 'no symlinks',
  );

  // Image tools: 20 SVG/PNG-friendly generators and inspectors.
  const svgDoc = (w, h, body) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
  const svgOut = (a, fallback, w, h, body) => {
    const target = a.path || fallback;
    write(target, svgDoc(w, h, body));
    return `created ${rel(abs(target))} (${w}x${h} SVG)`;
  };
  tool(
    'rb_image_solid',
    'Create a solid-colour SVG image.',
    {
      path: { type: 'STRING' },
      color: { type: 'STRING' },
      width: { type: 'NUMBER' },
      height: { type: 'NUMBER' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/solid.svg',
        firstNumber(a.width, 512),
        firstNumber(a.height, 512),
        `<rect width="100%" height="100%" fill="${text(a.color || '#FF9D4D')}"/>`,
      ),
  );
  tool(
    'rb_image_gradient',
    'Create a linear-gradient SVG.',
    {
      path: { type: 'STRING' },
      from: { type: 'STRING' },
      to: { type: 'STRING' },
      width: { type: 'NUMBER' },
      height: { type: 'NUMBER' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/gradient.svg',
        firstNumber(a.width, 512),
        firstNumber(a.height, 512),
        `<defs><linearGradient id="g"><stop stop-color="${text(a.from || '#FF9D4D')}"/><stop offset="1" stop-color="${text(a.to || '#8A3A00')}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>`,
      ),
  );
  tool(
    'rb_image_checker',
    'Create a checkerboard SVG.',
    {
      path: { type: 'STRING' },
      size: { type: 'NUMBER' },
      cells: { type: 'NUMBER' },
    },
    [],
    (a) => {
      const size = firstNumber(a.size, 512);
      const cells = Math.max(2, firstNumber(a.cells, 16));
      const step = size / cells;
      let body = `<rect width="100%" height="100%" fill="#0B0806"/>`;
      for (let y = 0; y < cells; y++)
        for (let x = 0; x < cells; x++)
          if ((x + y) % 2 === 0)
            body += `<rect x="${x * step}" y="${y * step}" width="${step}" height="${step}" fill="#FF9D4D"/>`;
      return svgOut(a, 'generated/images/checker.svg', size, size, body);
    },
  );
  tool(
    'rb_image_grid',
    'Create a technical grid SVG.',
    {
      path: { type: 'STRING' },
      size: { type: 'NUMBER' },
      step: { type: 'NUMBER' },
    },
    [],
    (a) => {
      const size = firstNumber(a.size, 512);
      const step = Math.max(4, firstNumber(a.step, 32));
      let body = `<rect width="100%" height="100%" fill="#0B0806"/>`;
      for (let i = 0; i <= size; i += step)
        body += `<path d="M${i} 0V${size}M0 ${i}H${size}" stroke="#8A3A00" stroke-width="1" opacity=".5"/>`;
      return svgOut(a, 'generated/images/grid.svg', size, size, body);
    },
  );
  tool(
    'rb_image_text',
    'Create a text card SVG.',
    {
      path: { type: 'STRING' },
      text: { type: 'STRING' },
      color: { type: 'STRING' },
      background: { type: 'STRING' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/text.svg',
        1024,
        512,
        `<rect width="100%" height="100%" rx="32" fill="${text(a.background || '#0B0806')}"/><text x="50%" y="52%" text-anchor="middle" font-family="system-ui,sans-serif" font-size="64" font-weight="700" fill="${text(a.color || '#FFE9D6')}">${text(a.text || 'Rustbucket').slice(0, 80)}</text>`,
      ),
  );
  tool(
    'rb_image_badge',
    'Create a status badge SVG.',
    {
      path: { type: 'STRING' },
      label: { type: 'STRING' },
      value: { type: 'STRING' },
      color: { type: 'STRING' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/badge.svg',
        420,
        120,
        `<rect width="100%" height="100%" rx="18" fill="#1F1712"/><rect x="0" y="0" width="150" height="120" rx="18" fill="${text(a.color || '#FF9D4D')}"/><text x="75" y="74" text-anchor="middle" font-family="system-ui" font-size="34" fill="#0B0806">${text(a.label || 'status')}</text><text x="285" y="74" text-anchor="middle" font-family="system-ui" font-size="34" fill="#FFE9D6">${text(a.value || 'ready')}</text>`,
      ),
  );
  tool(
    'rb_image_placeholder',
    'Create a labelled placeholder SVG.',
    {
      path: { type: 'STRING' },
      width: { type: 'NUMBER' },
      height: { type: 'NUMBER' },
      label: { type: 'STRING' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/placeholder.svg',
        firstNumber(a.width, 800),
        firstNumber(a.height, 450),
        `<rect width="100%" height="100%" fill="#1F1712" stroke="#8A3A00" stroke-width="4" stroke-dasharray="16 12"/><text x="50%" y="52%" text-anchor="middle" font-family="system-ui" font-size="42" fill="#C9AE99">${text(a.label || 'image')}</text>`,
      ),
  );
  tool(
    'rb_image_avatar',
    'Create a monogram avatar SVG.',
    {
      path: { type: 'STRING' },
      name: { type: 'STRING' },
      color: { type: 'STRING' },
    },
    [],
    (a) => {
      const label = (text(a.name || 'RB').trim()[0] || 'R').toUpperCase();
      return svgOut(
        a,
        'generated/images/avatar.svg',
        256,
        256,
        `<circle cx="128" cy="128" r="128" fill="${text(a.color || '#FF9D4D')}"/><text x="50%" y="58%" text-anchor="middle" font-family="system-ui" font-size="128" font-weight="700" fill="#0B0806">${label}</text>`,
      );
    },
  );
  tool(
    'rb_image_icon',
    'Create a rounded app icon SVG.',
    {
      path: { type: 'STRING' },
      glyph: { type: 'STRING' },
      color: { type: 'STRING' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/icon.svg',
        512,
        512,
        `<rect width="512" height="512" rx="112" fill="#0B0806"/><circle cx="256" cy="256" r="150" fill="none" stroke="${text(a.color || '#FF9D4D')}" stroke-width="20"/><text x="50%" y="58%" text-anchor="middle" font-family="system-ui" font-size="150" font-weight="700" fill="${text(a.color || '#FF9D4D')}">${text(a.glyph || 'R')}</text>`,
      ),
  );
  tool(
    'rb_image_banner',
    'Create a wide banner SVG.',
    {
      path: { type: 'STRING' },
      title: { type: 'STRING' },
      subtitle: { type: 'STRING' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/banner.svg',
        1600,
        500,
        `<defs><linearGradient id="b"><stop stop-color="#0B0806"/><stop offset="1" stop-color="#3A1A08"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#b)"/><text x="90" y="230" font-family="system-ui" font-size="84" font-weight="700" fill="#FFE9D6">${text(a.title || 'Rustbucket')}</text><text x="94" y="310" font-family="system-ui" font-size="34" fill="#C9AE99">${text(a.subtitle || 'Local-first coding agent')}</text>`,
      ),
  );
  tool(
    'rb_image_noise',
    'Create a deterministic noise texture SVG.',
    {
      path: { type: 'STRING' },
      size: { type: 'NUMBER' },
      seed: { type: 'NUMBER' },
    },
    [],
    (a) => {
      const size = firstNumber(a.size, 512);
      let seed = firstNumber(a.seed, 42);
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      let body = `<rect width="100%" height="100%" fill="#0B0806"/>`;
      for (let i = 0; i < 1800; i++)
        body += `<circle cx="${(rand() * size).toFixed(1)}" cy="${(rand() * size).toFixed(1)}" r="${(rand() * 1.8).toFixed(1)}" fill="#FF9D4D" opacity="${(rand() * 0.5).toFixed(2)}"/>`;
      return svgOut(a, 'generated/images/noise.svg', size, size, body);
    },
  );
  tool(
    'rb_image_stripes',
    'Create diagonal stripes SVG.',
    {
      path: { type: 'STRING' },
      size: { type: 'NUMBER' },
      color: { type: 'STRING' },
    },
    [],
    (a) => {
      const size = firstNumber(a.size, 512);
      let body = `<rect width="100%" height="100%" fill="#0B0806"/>`;
      for (let i = -size; i < size * 2; i += 42)
        body += `<path d="M${i} 0L${i + size} ${size}" stroke="${text(a.color || '#FF9D4D')}" stroke-width="16" opacity=".45"/>`;
      return svgOut(a, 'generated/images/stripes.svg', size, size, body);
    },
  );
  tool(
    'rb_image_circle',
    'Create a circle avatar SVG.',
    {
      path: { type: 'STRING' },
      size: { type: 'NUMBER' },
      color: { type: 'STRING' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/circle.svg',
        firstNumber(a.size, 512),
        firstNumber(a.size, 512),
        `<rect width="100%" height="100%" fill="#0B0806"/><circle cx="50%" cy="50%" r="42%" fill="${text(a.color || '#FF9D4D')}"/>`,
      ),
  );
  tool(
    'rb_image_rounded',
    'Create a rounded rectangle SVG.',
    {
      path: { type: 'STRING' },
      width: { type: 'NUMBER' },
      height: { type: 'NUMBER' },
      radius: { type: 'NUMBER' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/rounded.svg',
        firstNumber(a.width, 800),
        firstNumber(a.height, 450),
        `<rect width="100%" height="100%" fill="#0B0806"/><rect x="8%" y="12%" width="84%" height="76%" rx="${firstNumber(a.radius, 48)}" fill="#1F1712" stroke="#FF9D4D" stroke-width="6"/>`,
      ),
  );
  tool(
    'rb_image_metadata',
    'Read image dimensions and format.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) => {
      const bytes = fs.readFileSync(file(a.path));
      if (bytes.slice(1, 4).toString() === 'PNG')
        return jsonOut({
          format: 'png',
          width: bytes.readUInt32BE(16),
          height: bytes.readUInt32BE(20),
          bytes: bytes.length,
        });
      if (bytes.slice(0, 3).toString() === 'GIF')
        return jsonOut({
          format: 'gif',
          width: bytes.readUInt16LE(6),
          height: bytes.readUInt16LE(8),
          bytes: bytes.length,
        });
      if (bytes.slice(0, 2).toString() === 'BM')
        return jsonOut({
          format: 'bmp',
          width: bytes.readInt32LE(18),
          height: Math.abs(bytes.readInt32LE(22)),
          bytes: bytes.length,
        });
      const svg = bytes.toString('utf8', 0, Math.min(bytes.length, 2048));
      const match = svg.match(/width="(\d+)"[^>]*height="(\d+)"/);
      return jsonOut({
        format: match ? 'svg' : 'unknown',
        width: match ? Number(match[1]) : 0,
        height: match ? Number(match[2]) : 0,
        bytes: bytes.length,
      });
    },
  );
  tool(
    'rb_image_palette',
    'Create a colour palette from hex colours.',
    { colors: { type: 'STRING' }, path: { type: 'STRING' } },
    [],
    (a) => {
      const colors = text(a.colors || '#FF9D4D,#8A3A00,#FFE9D6,#0B0806')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 12);
      const body = colors
        .map(
          (c, i) =>
            `<rect x="${i * 120}" y="0" width="120" height="240" fill="${c}"/>`,
        )
        .join('');
      return svgOut(
        a,
        'generated/images/palette.svg',
        colors.length * 120,
        240,
        body,
      );
    },
  );
  tool(
    'rb_image_contrast',
    'Compute WCAG contrast between two hex colours.',
    { a: { type: 'STRING' }, b: { type: 'STRING' } },
    [],
    (a) => {
      const lum = (hex) => {
        const c = text(hex || '#000000')
          .replace('#', '')
          .padEnd(6, '0')
          .slice(0, 6);
        const rgb = [0, 2, 4]
          .map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
          .map((v) =>
            v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
          );
        return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
      };
      const x = lum(a.a);
      const y = lum(a.b);
      const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      return `${ratio.toFixed(2)}:1 ${ratio >= 4.5 ? 'PASS AA' : 'FAIL AA'}`;
    },
  );
  tool(
    'rb_image_hex',
    'Convert RGB to hex.',
    { r: { type: 'NUMBER' }, g: { type: 'NUMBER' }, b: { type: 'NUMBER' } },
    ['r', 'g', 'b'],
    (a) =>
      '#' +
      [a.r, a.g, a.b]
        .map((v) =>
          Math.max(0, Math.min(255, firstNumber(v, 0)))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
        .toUpperCase(),
  );
  tool(
    'rb_image_svg_data',
    'Wrap an SVG file as a data URI.',
    { path: { type: 'STRING' } },
    ['path'],
    (a) =>
      `data:image/svg+xml;base64,${fs.readFileSync(file(a.path)).toString('base64')}`,
  );
  tool(
    'rb_image_social_card',
    'Create a social preview card SVG.',
    {
      path: { type: 'STRING' },
      title: { type: 'STRING' },
      subtitle: { type: 'STRING' },
      accent: { type: 'STRING' },
    },
    [],
    (a) =>
      svgOut(
        a,
        'generated/images/social-card.svg',
        1200,
        630,
        `<defs><linearGradient id="s"><stop stop-color="#0B0806"/><stop offset="1" stop-color="#2B1C12"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/><circle cx="1040" cy="90" r="220" fill="${text(a.accent || '#FF9D4D')}" opacity=".14"/><text x="72" y="270" font-family="system-ui" font-size="74" font-weight="700" fill="#FFE9D6">${text(a.title || 'Rustbucket')}</text><text x="76" y="350" font-family="system-ui" font-size="30" fill="#C9AE99">${text(a.subtitle || 'The local-first coding agent')}</text><rect x="76" y="430" width="300" height="10" rx="5" fill="${text(a.accent || '#FF9D4D')}"/>`,
      ),
  );

  // Chat tools: 20 local writing and conversation helpers.
  const cleanSentences = (value) =>
    sentences(value)
      .map((s) => s.trim())
      .filter(Boolean);
  tool(
    'rb_chat_summarize',
    'Summarize text into a few sentences.',
    { text: { type: 'STRING' }, sentences: { type: 'NUMBER' } },
    ['text'],
    (a) =>
      cleanSentences(a.text)
        .slice(0, Math.max(1, firstNumber(a.sentences, 3)))
        .join(' ') || 'nothing to summarize',
  );
  tool(
    'rb_chat_action_items',
    'Extract likely action items.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .map((line) => line.trim())
        .filter((line) =>
          /\b(todo|need to|must|should|action|follow up|fix|add|remove|update|ship|test|review)\b/i.test(
            line,
          ),
        )
        .slice(0, 30)
        .map((line) => `- ${line}`)
        .join('\n') || 'no action items found',
  );
  tool(
    'rb_chat_decisions',
    'Extract decisions from notes.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      lines(a.text)
        .filter((line) =>
          /\b(decided|agreed|we will|approved|chosen|final)\b/i.test(line),
        )
        .map((line) => `- ${line.trim()}`)
        .join('\n') || 'no decisions found',
  );
  tool(
    'rb_chat_tone_professional',
    'Rewrite notes in a professional tone.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      `Here is a professional version:\n\n${cleanSentences(a.text)
        .map((s) =>
          s.replace(
            /\b(gonna|wanna|kinda|sorta)\b/gi,
            (m) =>
              ({
                gonna: 'going to',
                wanna: 'want to',
                kinda: 'somewhat',
                sorta: 'somewhat',
              })[m.toLowerCase()],
          ),
        )
        .join(' ')}`,
  );
  tool(
    'rb_chat_tone_friendly',
    'Rewrite notes in a friendly tone.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      `Here is a friendly version:\n\n${cleanSentences(a.text).join(' ')} 🙂`,
  );
  tool(
    'rb_chat_tone_concise',
    'Rewrite notes concisely.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => cleanSentences(a.text).slice(0, 4).join(' '),
  );
  tool(
    'rb_chat_reply',
    'Draft a reply to a message.',
    { message: { type: 'STRING' }, intent: { type: 'STRING' } },
    ['message'],
    (a) =>
      `Thanks for the update. ${text(a.intent || 'I have reviewed this')}.\n\nI will follow up with the next step and any blockers.`,
  );
  tool(
    'rb_chat_email',
    'Draft a short email.',
    {
      to: { type: 'STRING' },
      subject: { type: 'STRING' },
      points: { type: 'STRING' },
    },
    [],
    (a) =>
      `Subject: ${text(a.subject || 'Quick update')}\n\nHi ${text(a.to || 'there')},\n\n${text(a.points || 'Here is the latest update.')}\n\nBest,\nRustbucket`,
  );
  tool(
    'rb_chat_slack_message',
    'Format a Slack-ready message.',
    { text: { type: 'STRING' }, channel: { type: 'STRING' } },
    ['text'],
    (a) =>
      `*${text(a.channel || 'update')}*\n${text(a.text)}\n\n_Shared from Rustbucket_`,
  );
  tool(
    'rb_chat_discord_message',
    'Format a Discord-ready message with optional timestamp.',
    { text: { type: 'STRING' }, timestamp: { type: 'STRING' } },
    ['text'],
    (a) => {
      const when = text(a.timestamp || '').trim();
      const stamp = when
        ? /^\d+$/.test(when)
          ? `<t:${when}:F>`
          : `<t:${Math.floor(new Date(when).getTime() / 1000)}:F>`
        : '';
      return `${text(a.text)}${stamp ? `\n\n🕒 ${stamp}` : ''}`;
    },
  );
  tool(
    'rb_chat_standup',
    'Create a daily standup note.',
    {
      yesterday: { type: 'STRING' },
      today: { type: 'STRING' },
      blockers: { type: 'STRING' },
    },
    [],
    (a) =>
      `**Yesterday**\n${text(a.yesterday || '- shipped the current task')}\n\n**Today**\n${text(a.today || '- continue implementation and tests')}\n\n**Blockers**\n${text(a.blockers || '- none')}`,
  );
  tool(
    'rb_chat_meeting_notes',
    'Structure raw meeting notes.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      `## Summary\n${cleanSentences(a.text).slice(0, 3).join(' ')}\n\n## Action items\n${
        lines(a.text)
          .filter((line) =>
            /\b(todo|need to|must|should|follow up|action)\b/i.test(line),
          )
          .map((line) => `- ${line.trim()}`)
          .join('\n') || '- none'
      }`,
  );
  tool(
    'rb_chat_prompt_rewrite',
    'Rewrite a rough prompt for clarity.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      `Role: senior software engineer.\nTask: ${text(a.text).trim()}\nContext: current workspace and existing conventions.\nRequirements: explain assumptions, make focused changes, run checks, and report exact results.\nOutput: concise summary, files changed, and verification.`,
  );
  tool(
    'rb_chat_prompt_expand',
    'Expand a short prompt into a detailed brief.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      `# Task\n${text(a.text).trim()}\n\n# Goal\nDeliver a working, tested result with no placeholders.\n\n# Steps\n1. Inspect the relevant files and constraints.\n2. Implement the smallest correct change.\n3. Add or update tests.\n4. Run the relevant checks.\n5. Report what changed and any remaining risk.\n\n# Quality bar\nCorrect, secure, accessible, and consistent with the existing codebase.`,
  );
  tool(
    'rb_chat_system_prompt',
    'Generate a focused system prompt.',
    { role: { type: 'STRING' }, rules: { type: 'STRING' } },
    [],
    (a) =>
      `You are ${text(a.role || 'a precise senior engineer')}. ${text(a.rules || 'Be concise, verify claims, inspect before editing, and never invent tool results.')}`,
  );
  tool(
    'rb_chat_persona',
    'Generate a reusable assistant persona.',
    { name: { type: 'STRING' }, style: { type: 'STRING' } },
    [],
    (a) =>
      `# ${text(a.name || 'Rustbucket')}\n\nStyle: ${text(a.style || 'direct, warm, technical, and concise')}.\n\nAlways: state assumptions, prefer evidence, and finish with a concrete next step.`,
  );
  tool(
    'rb_chat_title',
    'Name a chat from its subject (Bolix).',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => {
      const stop = new Set(
        'the a an and or but if then than that this these those to of in on for with from is are was were be been being it its as at by can could should would will just not you your we our they their i me my how what why when where who'.split(
          ' ',
        ),
      );
      const ranked = words(a.text)
        .map((w) => w.replace(/[^A-Za-z0-9+#.-]/g, ''))
        .filter((w) => w.length > 2 && !stop.has(w.toLowerCase()))
        .slice(0, 6);
      const title = ranked
        .slice(0, 4)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(' ');
      return (title || 'Rustbucket chat').slice(0, 48);
    },
  );
  tool(
    'rb_chat_outline',
    'Create a structured outline.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => {
      const points = lines(a.text)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12);
      return (
        points.map((point, i) => `${i + 1}. ${point}`).join('\n') ||
        '1. Add content first'
      );
    },
  );
  tool(
    'rb_chat_faq',
    'Turn notes into FAQ entries.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) =>
      cleanSentences(a.text)
        .slice(0, 6)
        .map(
          (s, i) =>
            `**Q${i + 1}: ${s.split(' ').slice(0, 7).join(' ')}?**\n${s}`,
        )
        .join('\n\n') || 'no content',
  );
  tool(
    'rb_chat_glossary',
    'Build a glossary from frequent terms.',
    { text: { type: 'STRING' } },
    ['text'],
    (a) => {
      const counts = new Map();
      for (const word of words(a.text)
        .map((w) => w.replace(/[^A-Za-z0-9_-]/g, ''))
        .filter((w) => w.length > 3))
        counts.set(word, (counts.get(word) || 0) + 1);
      return (
        [...counts.entries()]
          .sort((x, y) => y[1] - x[1])
          .slice(0, 12)
          .map(([w, n]) => `- **${w}** — appears ${n} time(s)`)
          .join('\n') || 'no terms'
      );
    },
  );

  // GitHub tools: 20 authenticated operations for repositories, branches,
  // commits, pull requests, issues, releases, Actions, and gists.
  const gh = async (endpoint, options = {}) => {
    const token = String(process.env.GITHUB_TOKEN || '').trim();
    if (!token)
      throw new Error(
        'GitHub is not connected. Add a PAT or sign in with the GitHub App.',
      );
    const headers = Object.assign(
      {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Rustbucket/1.9',
      },
      options.headers || {},
    );
    const body =
      options.body == null
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body);
    if (body != null) headers['Content-Type'] = 'application/json';
    const raw = await requestText(`https://api.github.com${endpoint}`, {
      method: options.method || 'GET',
      headers,
      body,
      maxBytes: 4 * 1024 * 1024,
    });
    return raw ? JSON.parse(raw) : {};
  };
  const repoPath = (a) => {
    const value = text(a.repo || process.env.GITHUB_REPOSITORY || '').trim();
    if (!value || !value.includes('/'))
      throw new Error('repo is required (owner/name)');
    return value.split('/').map(encodeURIComponent).join('/');
  };
  const brief = (items, mapper) => items.slice(0, 60).map(mapper).join('\n');
  tool(
    'rb_github_user',
    'Show the authenticated GitHub user.',
    {},
    [],
    async () => {
      const u = await gh('/user');
      return jsonOut({
        login: u.login,
        name: u.name,
        email: u.email,
        repos: u.public_repos,
        followers: u.followers,
      });
    },
  );
  tool(
    'rb_github_repos',
    'List repositories for the authenticated user.',
    { limit: { type: 'NUMBER' } },
    [],
    async (a) => {
      const items = await gh(
        `/user/repos?per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 50)))}&sort=updated`,
      );
      return brief(
        items,
        (r) =>
          `${r.full_name}\t${r.private ? 'private' : 'public'}\t${r.default_branch}\t${r.language || ''}`,
      );
    },
  );
  tool(
    'rb_github_repo',
    'Show repository metadata.',
    { repo: { type: 'STRING' } },
    ['repo'],
    async (a) => {
      const r = await gh(`/repos/${repoPath(a)}`);
      return jsonOut({
        full_name: r.full_name,
        description: r.description,
        default_branch: r.default_branch,
        stars: r.stargazers_count,
        forks: r.forks_count,
        open_issues: r.open_issues_count,
        private: r.private,
      });
    },
  );
  tool(
    'rb_github_branches',
    'List repository branches.',
    { repo: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['repo'],
    async (a) =>
      brief(
        await gh(
          `/repos/${repoPath(a)}/branches?per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 50)))}`,
        ),
        (b) =>
          `${b.name}\t${b.commit && b.commit.sha ? b.commit.sha.slice(0, 10) : ''}`,
      ),
  );
  tool(
    'rb_github_commits',
    'List recent commits.',
    {
      repo: { type: 'STRING' },
      branch: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
    ['repo'],
    async (a) => {
      const q = new URLSearchParams({
        per_page: String(Math.max(1, Math.min(100, firstNumber(a.limit, 20)))),
      });
      if (a.branch) q.set('sha', text(a.branch));
      return brief(
        await gh(`/repos/${repoPath(a)}/commits?${q}`),
        (c) => `${c.sha.slice(0, 10)}\t${c.commit.message.split('\n')[0]}`,
      );
    },
  );
  tool(
    'rb_github_pulls',
    'List pull requests.',
    {
      repo: { type: 'STRING' },
      state: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
    ['repo'],
    async (a) =>
      brief(
        await gh(
          `/repos/${repoPath(a)}/pulls?state=${encodeURIComponent(text(a.state || 'open'))}&per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 30)))}`,
        ),
        (p) =>
          `#${p.number}\t${p.state}\t${p.title}\t${p.head.ref}->${p.base.ref}`,
      ),
  );
  tool(
    'rb_github_issues',
    'List issues.',
    {
      repo: { type: 'STRING' },
      state: { type: 'STRING' },
      limit: { type: 'NUMBER' },
    },
    ['repo'],
    async (a) =>
      brief(
        await gh(
          `/repos/${repoPath(a)}/issues?state=${encodeURIComponent(text(a.state || 'open'))}&per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 30)))}`,
        ),
        (i) => `#${i.number}\t${i.state}\t${i.title}`,
      ),
  );
  tool(
    'rb_github_file',
    'Read a repository file through the GitHub API.',
    {
      repo: { type: 'STRING' },
      path: { type: 'STRING' },
      ref: { type: 'STRING' },
    },
    ['repo', 'path'],
    async (a) => {
      const q = a.ref ? `?ref=${encodeURIComponent(a.ref)}` : '';
      const data = await gh(
        `/repos/${repoPath(a)}/contents/${a.path.split('/').map(encodeURIComponent).join('/')}${q}`,
      );
      return Buffer.from(data.content || '', 'base64').toString('utf8');
    },
  );
  tool(
    'rb_github_put_file',
    'Create or update a repository file.',
    {
      repo: { type: 'STRING' },
      path: { type: 'STRING' },
      content: { type: 'STRING' },
      message: { type: 'STRING' },
      branch: { type: 'STRING' },
    },
    ['repo', 'path', 'content'],
    async (a) => {
      let sha;
      try {
        const old = await gh(
          `/repos/${repoPath(a)}/contents/${a.path.split('/').map(encodeURIComponent).join('/')}`,
        );
        sha = old.sha;
      } catch {
        sha = undefined;
      }
      const payload = {
        message: text(a.message || `Update ${a.path} from Rustbucket`),
        content: Buffer.from(text(a.content)).toString('base64'),
      };
      if (sha) payload.sha = sha;
      if (a.branch) payload.branch = text(a.branch);
      const result = await gh(
        `/repos/${repoPath(a)}/contents/${a.path.split('/').map(encodeURIComponent).join('/')}`,
        { method: 'PUT', body: payload },
      );
      return `committed ${result.commit && result.commit.sha ? result.commit.sha.slice(0, 10) : 'ok'} to ${a.path}`;
    },
  );
  tool(
    'rb_github_create_branch',
    'Create a branch from an existing ref.',
    {
      repo: { type: 'STRING' },
      branch: { type: 'STRING' },
      from: { type: 'STRING' },
    },
    ['repo', 'branch'],
    async (a) => {
      const base = text(a.from || 'main');
      const ref = await gh(
        `/repos/${repoPath(a)}/git/ref/heads/${encodeURIComponent(base)}`,
      );
      const result = await gh(`/repos/${repoPath(a)}/git/refs`, {
        method: 'POST',
        body: { ref: `refs/heads/${text(a.branch)}`, sha: ref.object.sha },
      });
      return `created ${result.ref} at ${result.object.sha.slice(0, 10)}`;
    },
  );
  tool(
    'rb_github_create_pr',
    'Open a pull request.',
    {
      repo: { type: 'STRING' },
      title: { type: 'STRING' },
      head: { type: 'STRING' },
      base: { type: 'STRING' },
      body: { type: 'STRING' },
    },
    ['repo', 'title', 'head'],
    async (a) => {
      const pr = await gh(`/repos/${repoPath(a)}/pulls`, {
        method: 'POST',
        body: {
          title: text(a.title),
          head: text(a.head),
          base: text(a.base || 'main'),
          body: text(a.body || ''),
        },
      });
      return `opened #${pr.number}: ${pr.html_url}`;
    },
  );
  tool(
    'rb_github_merge_pr',
    'Merge a pull request.',
    {
      repo: { type: 'STRING' },
      number: { type: 'NUMBER' },
      method: { type: 'STRING' },
    },
    ['repo', 'number'],
    async (a) => {
      const result = await gh(
        `/repos/${repoPath(a)}/pulls/${firstNumber(a.number, 0)}/merge`,
        { method: 'PUT', body: { merge_method: text(a.method || 'squash') } },
      );
      return `merged: ${result.sha || result.message || 'ok'}`;
    },
  );
  tool(
    'rb_github_comment',
    'Comment on an issue or pull request.',
    {
      repo: { type: 'STRING' },
      number: { type: 'NUMBER' },
      body: { type: 'STRING' },
    },
    ['repo', 'number', 'body'],
    async (a) => {
      const c = await gh(
        `/repos/${repoPath(a)}/issues/${firstNumber(a.number, 0)}/comments`,
        { method: 'POST', body: { body: text(a.body) } },
      );
      return `comment ${c.id} posted`;
    },
  );
  tool(
    'rb_github_create_issue',
    'Create a GitHub issue.',
    {
      repo: { type: 'STRING' },
      title: { type: 'STRING' },
      body: { type: 'STRING' },
      labels: { type: 'STRING' },
    },
    ['repo', 'title'],
    async (a) => {
      const issue = await gh(`/repos/${repoPath(a)}/issues`, {
        method: 'POST',
        body: {
          title: text(a.title),
          body: text(a.body || ''),
          labels: text(a.labels || '')
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        },
      });
      return `opened #${issue.number}: ${issue.html_url}`;
    },
  );
  tool(
    'rb_github_workflows',
    'List recent GitHub Actions runs.',
    { repo: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['repo'],
    async (a) => {
      const data = await gh(
        `/repos/${repoPath(a)}/actions/runs?per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 20)))}`,
      );
      return brief(
        data.workflow_runs || [],
        (r) =>
          `${r.id}\t${r.name}\t${r.status}\t${r.conclusion || ''}\t${r.head_branch}`,
      );
    },
  );
  tool(
    'rb_github_releases',
    'List repository releases.',
    { repo: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['repo'],
    async (a) =>
      brief(
        await gh(
          `/repos/${repoPath(a)}/releases?per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 20)))}`,
        ),
        (r) =>
          `${r.tag_name}\t${r.name}\t${r.prerelease ? 'prerelease' : 'release'}`,
      ),
  );
  tool(
    'rb_github_tags',
    'List repository tags.',
    { repo: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['repo'],
    async (a) =>
      brief(
        await gh(
          `/repos/${repoPath(a)}/tags?per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 30)))}`,
        ),
        (t) => `${t.name}\t${t.commit ? t.commit.sha.slice(0, 10) : ''}`,
      ),
  );
  tool(
    'rb_github_contributors',
    'List repository contributors.',
    { repo: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['repo'],
    async (a) =>
      brief(
        await gh(
          `/repos/${repoPath(a)}/contributors?per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 30)))}`,
        ),
        (c) => `${c.login}\t${c.contributions} contributions`,
      ),
  );
  tool(
    'rb_github_search_code',
    'Search GitHub code with the authenticated account.',
    { query: { type: 'STRING' }, limit: { type: 'NUMBER' } },
    ['query'],
    async (a) => {
      const data = await gh(
        `/search/code?q=${encodeURIComponent(text(a.query))}&per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 20)))}`,
      );
      return brief(
        data.items || [],
        (i) => `${i.repository.full_name}\t${i.path}`,
      );
    },
  );
  tool(
    'rb_github_gists',
    'List the authenticated user gists.',
    { limit: { type: 'NUMBER' } },
    [],
    async (a) =>
      brief(
        await gh(
          `/gists?per_page=${Math.max(1, Math.min(100, firstNumber(a.limit, 20)))}`,
        ),
        (g) => `${g.id}\t${g.description || '(no description)'}\t${g.html_url}`,
      ),
  );

  // Deep static-analysis tools: 17 evidence-first scans.
  const codeScan = (pattern, flags = 'i', limit = 200) => {
    const out = [];
    for (const p of codeFiles(8000)) {
      const body = fs.readFileSync(p, 'utf8');
      const re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
      let match;
      while ((match = re.exec(body)) && out.length < limit) {
        const line = body.slice(0, match.index).split('\n').length;
        out.push(
          `${rel(p)}:${line}: ${body.split('\n')[line - 1].trim().slice(0, 220)}`,
        );
        if (!re.global) break;
      }
    }
    return out;
  };
  tool(
    'rb_analysis_secret_scan',
    'Scan code for hard-coded secrets and credentials.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) => {
      const found = codeScan(
        '(api[_-]?key|secret|token|password|passwd|private[_-]?key)\\s*[:=]\\s*["\'][^"\']{8,}',
        'i',
        firstNumber(a.limit, 100),
      );
      return found.join('\n') || 'no assigned secrets found';
    },
  );
  tool(
    'rb_analysis_todo_scan',
    'Scan for TODO, FIXME, HACK, and XXX.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) =>
      codeScan('(TODO|FIXME|HACK|XXX)', 'i', firstNumber(a.limit, 200)).join(
        '\n',
      ) || 'no TODO markers',
  );
  tool(
    'rb_analysis_complexity',
    'Estimate cyclomatic complexity per file.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) => {
      const rows = [];
      for (const p of codeFiles(8000)) {
        const body = fs.readFileSync(p, 'utf8');
        const branches = (
          body.match(/\b(if|else if|for|while|case|catch|&&|\|\||\?)\b/g) || []
        ).length;
        rows.push([rel(p), branches, body.split('\n').length]);
      }
      return rows
        .sort((x, y) => y[1] - x[1])
        .slice(0, Math.max(1, firstNumber(a.limit, 30)))
        .map(([p, n, l]) => `${n}\tbranches\t${l}\tlines\t${p}`)
        .join('\n');
    },
  );
  tool(
    'rb_analysis_long_functions',
    'Find functions longer than a threshold.',
    { lines: { type: 'NUMBER' }, limit: { type: 'NUMBER' } },
    [],
    (a) => {
      const threshold = Math.max(20, firstNumber(a.lines, 80));
      const out = [];
      for (const p of codeFiles(8000)) {
        const rows = fs.readFileSync(p, 'utf8').split('\n');
        let start = -1;
        let name = '';
        rows.forEach((line, i) => {
          if (
            /\b(fn|fun|def|function|void|public|private|protected)\b[^\n]*[({]\s*$/.test(
              line,
            )
          ) {
            start = i;
            name = line.trim().slice(0, 100);
          }
          if (start >= 0 && i - start >= threshold && /^\s*}\s*$/.test(line)) {
            out.push(
              `${rel(p)}:${start + 1}: ${name} (${i - start + 1} lines)`,
            );
            start = -1;
          }
        });
      }
      return (
        out.slice(0, Math.max(1, firstNumber(a.limit, 50))).join('\n') ||
        'no long functions detected'
      );
    },
  );
  tool(
    'rb_analysis_large_files',
    'Find large source files.',
    { lines: { type: 'NUMBER' }, limit: { type: 'NUMBER' } },
    [],
    (a) => {
      const threshold = Math.max(100, firstNumber(a.lines, 800));
      const out = [];
      for (const p of codeFiles(8000)) {
        const count = fs.readFileSync(p, 'utf8').split('\n').length;
        if (count >= threshold) out.push([rel(p), count]);
      }
      return (
        out
          .sort((x, y) => y[1] - x[1])
          .slice(0, Math.max(1, firstNumber(a.limit, 40)))
          .map(([p, n]) => `${n}\t${p}`)
          .join('\n') || 'no large files'
      );
    },
  );
  tool(
    'rb_analysis_duplicate_code',
    'Find duplicate five-line blocks.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) => {
      const seen = new Map();
      const out = [];
      for (const p of codeFiles(8000)) {
        const rows = fs
          .readFileSync(p, 'utf8')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        for (let i = 0; i + 5 <= rows.length; i++) {
          const block = rows.slice(i, i + 5).join('\n');
          if (block.length < 120) continue;
          const digest = sha(block);
          if (seen.has(digest))
            out.push(`${rel(p)}:${i + 1} duplicates ${seen.get(digest)}`);
          else seen.set(digest, `${rel(p)}:${i + 1}`);
          if (out.length >= firstNumber(a.limit, 60)) return out.join('\n');
        }
      }
      return out.join('\n') || 'no duplicate five-line blocks';
    },
  );
  tool(
    'rb_analysis_dependency_audit',
    'Summarize declared dependencies.',
    {},
    [],
    () => {
      const out = [];
      for (const name of [
        'package.json',
        'Cargo.toml',
        'build.gradle',
        'build.gradle.kts',
        'pubspec.yaml',
        'requirements.txt',
      ]) {
        const p = path.join(root, name);
        if (!fs.existsSync(p)) continue;
        const body = fs.readFileSync(p, 'utf8');
        const matches =
          body.match(
            /["'][@A-Za-z0-9_./:-]+["']\s*:\s*["'][^"']+["']|^[A-Za-z0-9_.-]+\s*=\s*["'][^"']+["']/gm,
          ) || [];
        out.push(`# ${name}\n${matches.slice(0, 80).join('\n')}`);
      }
      return out.join('\n\n') || 'no dependency manifests found';
    },
  );
  tool(
    'rb_analysis_license_audit',
    'Find licence files and declared licences.',
    {},
    [],
    () => {
      const files = allFiles(5000).filter((p) =>
        /(^|\/)(LICENSE|LICENCE|COPYING|NOTICE)(\.|$)/i.test(rel(p)),
      );
      const manifests = [
        'package.json',
        'Cargo.toml',
        'build.gradle',
        'build.gradle.kts',
      ]
        .filter((name) => fs.existsSync(path.join(root, name)))
        .map((name) => {
          const body = fs.readFileSync(path.join(root, name), 'utf8');
          const match = body.match(/license["']?\s*[:=]\s*["']([^"']+)/i);
          return `${name}: ${match ? match[1] : 'not declared'}`;
        });
      return `Licence files:\n${files.map(rel).join('\n') || 'none'}\n\nDeclarations:\n${manifests.join('\n') || 'none'}`;
    },
  );
  tool(
    'rb_analysis_api_surface',
    'List exported or public API symbols.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) =>
      codeScan(
        '^\\s*(export\\s+)?(pub\\s+)?(class|interface|fun|fn|def|function|struct|enum|object)\\s+[A-Za-z_$][A-Za-z0-9_$]*',
        'm',
        firstNumber(a.limit, 200),
      ).join('\n') || 'no API symbols',
  );
  tool(
    'rb_analysis_test_coverage_hint',
    'Find source files without a likely test file.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) => {
      const sources = codeFiles(8000).filter((p) => !/test|spec/i.test(rel(p)));
      const tests = new Set(
        codeFiles(8000)
          .filter((p) => /test|spec/i.test(rel(p)))
          .map((p) => path.basename(p).replace(/\.(test|spec)?\.[^.]+$/, '')),
      );
      return (
        sources
          .filter((p) => !tests.has(path.basename(p).replace(/\.[^.]+$/, '')))
          .slice(0, Math.max(1, firstNumber(a.limit, 80)))
          .map(rel)
          .join('\n') || 'every source file has a likely test'
      );
    },
  );
  tool(
    'rb_analysis_dead_code_hint',
    'Find exported symbols that are never referenced elsewhere.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) => {
      const all = codeFiles(8000).map((p) => [p, fs.readFileSync(p, 'utf8')]);
      const out = [];
      for (const [p, body] of all) {
        for (const match of body.matchAll(
          /\b(?:export\s+)?(?:pub\s+)?(?:fun|fn|def|function|class|struct)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
        )) {
          const name = match[1];
          if (name.length < 4) continue;
          const uses = all.reduce(
            (n, [other, textValue]) =>
              n +
              (other === p
                ? 0
                : (textValue.match(new RegExp(`\\b${name}\\b`, 'g')) || [])
                    .length),
            0,
          );
          if (!uses) out.push(`${rel(p)}: ${name}`);
          if (out.length >= firstNumber(a.limit, 80)) return out.join('\n');
        }
      }
      return out.join('\n') || 'no obvious dead exports';
    },
  );
  tool(
    'rb_analysis_import_cycle_hint',
    'Find direct two-file import cycles.',
    {},
    [],
    () => {
      const imports = new Map();
      for (const p of codeFiles(8000)) {
        const body = fs.readFileSync(p, 'utf8');
        const names = [
          ...body.matchAll(
            /(?:import|require|use)\s+[^\n]*?["']([^"']+)["']|(?:import|use)\s+([A-Za-z0-9_:.]+)/g,
          ),
        ]
          .map((m) => m[1] || m[2])
          .filter(Boolean);
        imports.set(
          rel(p),
          names.map((n) =>
            n
              .split('/')
              .pop()
              .replace(/\.[^.]+$/, ''),
          ),
        );
      }
      const out = [];
      for (const [a, list] of imports)
        for (const b of list) {
          const back = imports.get(
            [...imports.keys()].find((key) => key.includes(b)) || '',
          );
          if (back && back.some((x) => a.includes(x)))
            out.push(`${a} <-> ${b}`);
        }
      return out.slice(0, 80).join('\n') || 'no direct import cycles';
    },
  );
  tool(
    'rb_analysis_config_audit',
    'Audit configuration files for risky settings.',
    {},
    [],
    () => {
      const out = [];
      const files = allFiles(5000).filter((p) =>
        /(^|\/)(\.env|docker-compose|Dockerfile|gradle\.properties|AndroidManifest\.xml|package\.json|Cargo\.toml|.*\.yml|.*\.yaml)$/i.test(
          rel(p),
        ),
      );
      for (const p of files) {
        const body = fs.readFileSync(p, 'utf8');
        if (
          /debuggable\s*=\s*["']?true|allowBackup\s*=\s*["']?true|privileged\s*:\s*true|network_mode\s*:\s*host|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*0|usesCleartextTraffic\s*=\s*["']?true/i.test(
            body,
          )
        )
          out.push(rel(p));
      }
      return out.join('\n') || 'no risky configuration settings found';
    },
  );
  tool(
    'rb_analysis_security_headers',
    'Check web configuration for security headers.',
    {},
    [],
    () => {
      const files = allFiles(5000).filter((p) =>
        /(^|\/)(next\.config|vercel\.json|netlify\.toml|nginx\.conf|_headers|index\.html)$/i.test(
          rel(p),
        ),
      );
      return (
        files
          .map((p) => {
            const body = fs.readFileSync(p, 'utf8');
            const headers = [
              'Content-Security-Policy',
              'X-Frame-Options',
              'Strict-Transport-Security',
              'X-Content-Type-Options',
            ].filter((h) => body.toLowerCase().includes(h.toLowerCase()));
            return `${rel(p)}: ${headers.length ? headers.join(', ') : 'no security headers found'}`;
          })
          .join('\n') || 'no web configuration files found'
      );
    },
  );
  tool(
    'rb_analysis_sql_injection_scan',
    'Find SQL built by string concatenation.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) =>
      codeScan(
        '(SELECT|INSERT|UPDATE|DELETE)[^\n]*(\+|\$\{|%s|concat\()',
        'i',
        firstNumber(a.limit, 100),
      ).join('\n') || 'no obvious SQL concatenation',
  );
  tool(
    'rb_analysis_xss_scan',
    'Find unsafe HTML injection sinks.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) =>
      codeScan(
        '(innerHTML|outerHTML|dangerouslySetInnerHTML|document\\.write|v-html)',
        'i',
        firstNumber(a.limit, 100),
      ).join('\n') || 'no unsafe HTML sinks found',
  );
  tool(
    'rb_analysis_path_traversal_scan',
    'Find path joins that may accept user input.',
    { limit: { type: 'NUMBER' } },
    [],
    (a) =>
      codeScan(
        '(path\\.join|path\\.resolve|File\\(|fs\\.readFile|fs\\.writeFile)[^\n]*(req\\.|request\\.|params|query|input|user)',
        'i',
        firstNumber(a.limit, 100),
      ).join('\n') || 'no obvious path traversal sinks',
  );

  if (names.length !== 188) {
    throw new Error(
      `Rustbucket extra tool count is ${names.length}, expected 188`,
    );
  }
  return names;
}

module.exports = { registerExtraTools };
