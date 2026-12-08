/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const SOURCE = path.resolve(
  __dirname,
  '../../android/app/src/main/assets/nodejs-project',
);
const MODULE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rustbucket-js-'));
for (const name of ['rustbucket-reasoner.js', 'rustbucket-conversation.js']) {
  fs.copyFileSync(path.join(SOURCE, name), path.join(MODULE_DIR, name));
}
const { createReasoningCore } = require(
  path.join(MODULE_DIR, 'rustbucket-reasoner.js'),
);

function setup({ history = [], files = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rustbucket-work-'));
  for (const [name, body] of Object.entries(files)) {
    const absolute = path.join(root, name);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, body);
  }
  const core = createReasoningCore({
    workspace: root,
    history,
    executeTool: async (name, args = {}) => {
      if (name === 'project_profile') {
        return JSON.stringify({
          files: Object.keys(files).length,
          lines: 10,
          languages: [{ name: 'Kotlin', files: 1 }],
          uiStack: ['Compose'],
          packageName: 'com.example',
          manifests: [],
        });
      }
      if (name === 'search_text') return '[]';
      if (name === 'search_symbols') return '[]';
      if (name === 'search_regex') return '[]';
      if (name === 'ast_query') {
        return JSON.stringify({
          symbols: [{ name: 'LoginScreen', kind: 'function', line: 6 }],
        });
      }
      if (name === 'file_context') {
        const body = files[args.path] || '';
        return JSON.stringify({
          path: args.path,
          start: 1,
          end: body.split('\n').length,
          text: body,
        });
      }
      if (name === 'list_files') return Object.keys(files).join('\n');
      if (name === 'write_file') {
        const absolute = path.join(root, args.path);
        fs.mkdirSync(path.dirname(absolute), { recursive: true });
        fs.writeFileSync(absolute, args.content);
        return `wrote ${args.path}`;
      }
      if (name === 'ast_diagnose') return JSON.stringify({ ok: true });
      if (name === 'verify_patch') return JSON.stringify({ passed: true });
      return '[]';
    },
    runRustbucket: async () => 'no findings',
  });
  return { core, root };
}

const BUILT = {
  prompt: 'build a login screen',
  answer: '## Built `generated/com/example/LoginScreen.kt`\n\nwrote file',
};
const KOTLIN = `package com.example

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable

@Composable
fun LoginScreen() {
    Text("Login", style = MaterialTheme.typography.headlineMedium)
}
`;

test('greeting does not dump workspace context', async () => {
  const { core } = setup();
  const answer = await core.respond('hello');
  assert.match(answer, /What are we working on/);
  assert.doesNotMatch(answer, /Files:/);
});

test('capability question stays conversational', async () => {
  const { core } = setup();
  const answer = await core.respond('what can you do?');
  assert.match(answer, /hold a conversation/);
  assert.doesNotMatch(answer, /Files:/);
});

test('opinion without a topic asks for the target', async () => {
  const { core } = setup({
    history: [{ prompt: 'what can you do?', answer: 'I can help.' }],
  });
  const answer = await core.respond('what do you think?');
  assert.match(answer, /About what\?/);
  assert.doesNotMatch(answer, /Files:/);
});

test('opinion after a build is grounded in the build, not a profile dump', async () => {
  const { core } = setup({ history: [BUILT] });
  const answer = await core.respond('what do you think?');
  assert.match(answer, /generated file is a starting point/);
  assert.doesNotMatch(answer, /Files:/);
});

test('what did I ask lists the conversation', async () => {
  const { core } = setup({
    history: [
      { prompt: 'hello', answer: 'Hey.' },
      { prompt: 'build a login screen', answer: 'Built.' },
    ],
  });
  const answer = await core.respond('what did I ask you?');
  assert.match(answer, /hello/);
  assert.match(answer, /build a login screen/);
});

test('why after a build explains the action', async () => {
  const { core } = setup({ history: [BUILT] });
  const answer = await core.respond('why?');
  assert.match(answer, /Because you asked me to build/);
});

test('follow-up color change edits the last file', async () => {
  const { core, root } = setup({
    history: [BUILT],
    files: { 'generated/com/example/LoginScreen.kt': KOTLIN },
  });
  const answer = await core.respond('can you make it blue?');
  assert.match(answer, /Updated/);
  assert.match(answer, /set the color to blue/);
  assert.match(
    fs.readFileSync(
      path.join(root, 'generated/com/example/LoginScreen.kt'),
      'utf8',
    ),
    /Color\(0xFF2196F3\)/,
  );
  assert.equal(
    fs.existsSync(path.join(root, 'generated/com/example/Feature.kt')),
    false,
  );
});

test('follow-up title change edits the label', async () => {
  const { core, root } = setup({
    history: [BUILT],
    files: { 'generated/com/example/LoginScreen.kt': KOTLIN },
  });
  const answer = await core.respond('change the title to Welcome');
  assert.match(answer, /changed the label/);
  assert.match(
    fs.readFileSync(
      path.join(root, 'generated/com/example/LoginScreen.kt'),
      'utf8',
    ),
    /Text\("Welcome"/,
  );
});

test('correction asks about the named target', async () => {
  const { core } = setup({
    history: [BUILT],
    files: { 'generated/com/example/LoginScreen.kt': KOTLIN },
  });
  const answer = await core.respond('no I meant the button');
  assert.match(answer, /generated\/com\/example\/LoginScreen\.kt/);
  assert.match(answer, /What should change/);
  assert.doesNotMatch(answer, /Files:/);
});

test('follow-up question stays in context', async () => {
  const { core } = setup({
    history: [BUILT, { prompt: 'no I meant the button', answer: 'Got it.' }],
  });
  const answer = await core.respond('what about the button?');
  assert.match(answer, /In the context of/);
  assert.doesNotMatch(answer, /Files:/);
});

test('unknown question asks for context instead of dumping files', async () => {
  const { core } = setup({ history: [BUILT] });
  const answer = await core.respond('gibberish zzz');
  assert.match(answer, /not have enough local context/);
  assert.doesNotMatch(answer, /Files:/);
});

test('blind color change without a target does not create a file', async () => {
  const { core, root } = setup();
  const answer = await core.respond('can you make it blue?');
  assert.match(answer, /need the target/);
  assert.equal(fs.existsSync(path.join(root, 'generated')), false);
});

test('remembered facts survive the thread', async () => {
  const history = [];
  const { core } = setup();
  const first = await core.respond('my name is Sam');
  history.push({ prompt: 'my name is Sam', answer: first });
  const second = await core.respond('remember that I use tabs');
  history.push({ prompt: 'remember that I use tabs', answer: second });
  const remembered = await setup({ history }).core.respond(
    'what do you remember?',
  );
  assert.match(remembered, /I use tabs/);
  const greeting = await setup({ history }).core.respond('hello');
  assert.match(greeting, /Sam/);
});

test('thanks does not dump workspace context', async () => {
  const { core } = setup({ history: [BUILT] });
  const answer = await core.respond('thanks');
  assert.match(answer, /You're welcome/);
  assert.doesNotMatch(answer, /Files:/);
});

test('project question still gives a workspace overview', async () => {
  const { core } = setup({ files: { 'README.md': '# Demo\nA demo app.' } });
  const answer = await core.respond('what is this project?');
  assert.match(answer, /## Workspace/);
  assert.match(answer, /Files:/);
});
