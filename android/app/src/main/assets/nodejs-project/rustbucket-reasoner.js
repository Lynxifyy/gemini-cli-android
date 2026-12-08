'use strict';

/*
 * Rustbucket Reasoning Core: the local second brain.
 *
 * It classifies intent, retrieves ground truth from the workspace index and
 * Tree-sitter AST, plans real edits, synthesizes complete code, and runs the
 * verification gate. It never calls Gemini.
 *
 * An optional OpenAI-compatible local model can be attached with
 * RUSTBUCKET_LOCAL_MODEL_URL. If it is absent, every path below still works.
 */

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const conversation = require('./rustbucket-conversation.js');

const STOP = new Set(
  'a an and are as at be but by can could do does for from has have how i if in into is it its just like me my no not of on or our so that the their them then there these they this to was we were what when where which who why will with would you your please help make build create add implement write fix bug issue feature app code file'.split(
    /\s+/,
  ),
);

const ARTIFACTS = [
  ['todo', /\b(todo|to-do|task list|checklist|shopping list)\b/i],
  ['calculator', /\b(calculator|calc)\b/i],
  ['login', /\b(login|sign in|sign-in|auth screen)\b/i],
  ['notes', /\b(notes?|note taking|notepad)\b/i],
  ['timer', /\b(timer|countdown|pomodoro)\b/i],
  ['counter', /\b(counter|clicker)\b/i],
  ['chat', /\b(chat|messenger|message screen)\b/i],
  ['settings', /\b(settings|preferences)\b/i],
];

function safeJson(value, fallback) {
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
}

function lower(value) {
  return String(value || '').toLowerCase();
}

const SYNONYMS = {
  auth: ['login', 'token', 'session', 'signin'],
  crash: ['exception', 'error', 'stacktrace', 'fatal'],
  bug: ['error', 'exception', 'regression', 'broken'],
  ui: ['screen', 'compose', 'view', 'layout'],
  api: ['endpoint', 'request', 'response', 'route'],
  db: ['database', 'query', 'sql', 'storage'],
  test: ['spec', 'assert', 'unittest', 'coverage'],
  build: ['gradle', 'compile', 'assemble', 'cargo'],
  perf: ['performance', 'latency', 'memory', 'profile'],
  security: ['secret', 'permission', 'injection', 'auth'],
};

function keywords(value) {
  const unique = [];
  const add = (word) => {
    if (!word || STOP.has(word) || unique.includes(word) || unique.length >= 10)
      return;
    unique.push(word);
  };
  for (const word of lower(value).match(/[a-z0-9_$]{3,}/g) || []) {
    add(word);
    for (const synonym of SYNONYMS[word] || []) add(synonym);
  }
  return unique.join(' ');
}

function pascal(value, fallback = 'Feature') {
  const name = String(value || '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return (name || fallback).slice(0, 64);
}

function camel(value, fallback = 'feature') {
  const name = pascal(value, pascal(fallback));
  return name.charAt(0).toLowerCase() + name.slice(1);
}

function snake(value, fallback = 'feature') {
  return (
    String(value || fallback)
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase()
      .slice(0, 64) || fallback
  );
}

function readIfFile(file) {
  try {
    return fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : '';
  } catch {
    return '';
  }
}

function normalizeTask(value) {
  return lower(value)
    .trim()
    .replace(
      /^(?:hi|hello|hey|yo|good (?:morning|afternoon|evening))(?:\s+there)?(?:[\s,!.]+|$)/,
      '',
    )
    .trim();
}

function classify(task, history = []) {
  const conversational = conversation.conversationKind(task, history);
  if (conversational) return conversational;
  const text = normalizeTask(task);
  if (!text) return { kind: 'identity' };
  if (
    /\b(?:fix|bug|error|crash|broken|fails?|failing|exception|doesn'?t work|does not work|regression)\b/.test(
      text,
    )
  )
    return { kind: 'fix' };
  if (/\b(?:review|audit|security|vulnerab|risk|smell|quality)\b/.test(text))
    return { kind: 'review' };
  if (
    /\b(?:plan|roadmap|steps|approach|strategy|design|how would|what would)\b/.test(
      text,
    )
  )
    return { kind: 'plan' };
  if (
    /\b(?:run\s+(?:the\s+)?(?:tests?|build|checks?)|(?:tests?|build|compile|lint)\s+(?:the\s+)?(?:project|app|repo|workspace|code)|(?:does|did)\s+(?:it|this)\s+(?:build|compile)|is\s+(?:the\s+)?(?:build|tests?|app)\s+(?:passing|green|working)|did\s+(?:the\s+)?(?:build|tests?)\s+(?:pass|fail)|verify|check\s+(?:the\s+)?(?:build|tests?|code)|lint)\b/.test(
      text,
    )
  )
    return { kind: 'verify' };
  if (/\b(?:search|find|locate|where is|where are|grep)\b/.test(text))
    return { kind: 'search' };
  if (
    /\b(?:explain|what is|what does|how does|describe|summar|architecture|overview|walk me|tell me about)\b/.test(
      text,
    )
  )
    return { kind: 'explain' };
  if (
    /\b(?:refactor|clean up|simplify|rename|extract|move|reorganize)\b/.test(
      text,
    )
  )
    return { kind: 'refactor' };
  if (
    /\b(?:create|generate|make|build|add|implement|write|scaffold|port|develop|new)\b/.test(
      text,
    )
  )
    return { kind: 'build' };
  return { kind: 'answer' };
}

function artifactFor(task) {
  for (const [name, pattern] of ARTIFACTS) {
    if (pattern.test(task)) return name;
  }
  return 'feature';
}

function requestedName(task, artifact) {
  const backtick = String(task).match(/`([A-Za-z_][A-Za-z0-9_]{1,48})`/);
  if (backtick) return backtick[1];
  const named = String(task).match(
    /\b(?:called|named)\s+([A-Za-z_][A-Za-z0-9_]{1,48})/i,
  );
  if (named) return named[1];
  const quoted = String(task).match(/["']([A-Za-z_][A-Za-z0-9_ ]{1,48})["']/);
  if (quoted) return pascal(quoted[1]);
  return pascal(artifact === 'feature' ? 'Feature' : artifact);
}

function existingTarget(task, workspace) {
  const matches = String(task).match(
    /[\w./-]+\.(?:kt|java|js|jsx|ts|tsx|rs|c|cc|cpp|h|hpp|cs|py|go|xml|gradle|kts|json|md|html|css)/g,
  );
  for (const candidate of matches || []) {
    const absolute = path.resolve(workspace, candidate);
    if (fs.existsSync(absolute) && fs.statSync(absolute).isFile())
      return candidate;
  }
  return '';
}

function kotlinTemplate(artifact, name) {
  const screen = `${name}Screen`;
  const imports = `package com.rustbucket.generated

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
`;
  const head = `${imports}
@Composable
fun ${screen}(modifier: Modifier = Modifier) {
`;
  if (artifact === 'todo') {
    return `${head}    val items = remember { mutableStateListOf<String>() }
    var draft by remember { mutableStateOf("") }
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                modifier = Modifier.weight(1f),
                label = { Text("New item") },
                singleLine = true,
            )
            Button(
                onClick = {
                    val value = draft.trim()
                    if (value.isNotEmpty()) {
                        items.add(value)
                        draft = ""
                    }
                },
                enabled = draft.isNotBlank(),
            ) { Text("Add") }
        }
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(items) { item ->
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(item)
                        Button(onClick = { items.remove(item) }) { Text("Done") }
                    }
                }
            }
        }
        Text(if (items.isEmpty()) "No items yet." else "\${items.size} item(s)")
    }
}
`;
  }
  if (artifact === 'calculator') {
    return `${head}    var display by remember { mutableStateOf("0") }
    var pending by remember { mutableStateOf<Double?>(null) }
    var operator by remember { mutableStateOf("") }
    fun apply(value: Double): String =
        when (operator) {
            "+" -> ((pending ?: 0.0) + value).toString()
            "-" -> ((pending ?: 0.0) - value).toString()
            "*" -> ((pending ?: 0.0) * value).toString()
            "/" -> if (value == 0.0) "Error" else ((pending ?: 0.0) / value).toString()
            else -> value.toString()
        }
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        Text(display, style = MaterialTheme.typography.displayMedium)
        listOf("7", "8", "9", "4", "5", "6", "1", "2", "3", "0").chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { digit ->
                    Button(onClick = {
                        display = if (display == "0") digit else display + digit
                    }) { Text(digit) }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("+", "-", "*", "/").forEach { op ->
                Button(onClick = {
                    pending = display.toDoubleOrNull()
                    operator = op
                    display = "0"
                }) { Text(op) }
            }
            Button(onClick = {
                val value = display.toDoubleOrNull() ?: 0.0
                display = apply(value)
                pending = null
                operator = ""
            }) { Text("=") }
        }
    }
}
`;
  }
  if (artifact === 'login') {
    return `${head}    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    val valid = email.contains("@") && password.length >= 8
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        OutlinedTextField(
            value = email,
            onValueChange = { email = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Email") },
            singleLine = true,
        )
        OutlinedTextField(
            value = password,
            onValueChange = { password = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Password") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
        )
        Button(
            onClick = { message = if (valid) "Signed in as \$email" else "Enter a valid email and 8+ characters." },
            enabled = valid,
        ) { Text("Sign in") }
        if (message.isNotEmpty()) Text(message)
    }
}
`;
  }
  if (artifact === 'notes') {
    return `${head}    val notes = remember { mutableStateListOf("First note") }
    var draft by remember { mutableStateOf("") }
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        OutlinedTextField(
            value = draft,
            onValueChange = { draft = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Note") },
        )
        Button(
            onClick = {
                if (draft.isNotBlank()) {
                    notes.add(draft.trim())
                    draft = ""
                }
            },
            enabled = draft.isNotBlank(),
        ) { Text("Save note") }
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(notes) { note ->
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(note, modifier = Modifier.weight(1f))
                        Button(onClick = { notes.remove(note) }) { Text("Delete") }
                    }
                }
            }
        }
    }
}
`;
  }
  if (artifact === 'timer') {
    return `${head}    var remaining by remember { mutableStateOf(25 * 60) }
    var running by remember { mutableStateOf(false) }
    androidx.compose.runtime.LaunchedEffect(running, remaining) {
        if (running && remaining > 0) {
            kotlinx.coroutines.delay(1000)
            remaining -= 1
        }
        if (remaining == 0) running = false
    }
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        Text("%02d:%02d".format(remaining / 60, remaining % 60), style = MaterialTheme.typography.displayLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { running = !running }) { Text(if (running) "Pause" else "Start") }
            Button(onClick = { running = false; remaining = 25 * 60 }) { Text("Reset") }
        }
    }
}
`;
  }
  if (artifact === 'counter') {
    return `${head}    var count by remember { mutableStateOf(0) }
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        Text("\$count", style = MaterialTheme.typography.displayLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { count -= 1 }) { Text("-1") }
            Button(onClick = { count += 1 }) { Text("+1") }
            Button(onClick = { count = 0 }) { Text("Reset") }
        }
    }
}
`;
  }
  if (artifact === 'chat') {
    return `${head}    val messages = remember { mutableStateListOf("Welcome to ${name}.") }
    var draft by remember { mutableStateOf("") }
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(messages) { message ->
                Card(Modifier.fillMaxWidth()) { Text(message, Modifier.padding(12.dp)) }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                modifier = Modifier.weight(1f),
                label = { Text("Message") },
                singleLine = true,
            )
            Button(
                onClick = {
                    if (draft.isNotBlank()) {
                        messages.add(draft.trim())
                        draft = ""
                    }
                },
                enabled = draft.isNotBlank(),
            ) { Text("Send") }
        }
    }
}
`;
  }
  return `${head}    var selected by remember { mutableStateOf(0) }
    val entries = remember { mutableStateListOf("Overview", "Details", "Settings") }
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${name}", style = MaterialTheme.typography.headlineMedium)
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(entries.size) { index ->
                Card(Modifier.fillMaxWidth()) {
                    Button(onClick = { selected = index }, modifier = Modifier.fillMaxWidth()) {
                        Text(entries[index])
                    }
                }
            }
        }
        Text("Selected: \${entries[selected]}")
    }
}
`;
}

function javascriptTemplate(artifact, name) {
  if (artifact === 'todo') {
    return `export function create${name}Store(initial = []) {
  const items = [...initial];
  return {
    list: () => [...items],
    add(text) {
      const value = String(text || '').trim();
      if (!value) throw new Error('item text is required');
      const item = { id: crypto.randomUUID(), text: value, done: false };
      items.push(item);
      return item;
    },
    toggle(id) {
      const item = items.find((entry) => entry.id === id);
      if (!item) throw new Error('item not found: ' + id);
      item.done = !item.done;
      return item;
    },
    remove(id) {
      const index = items.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('item not found: ' + id);
      return items.splice(index, 1)[0];
    },
  };
}
`;
  }
  if (artifact === 'calculator') {
    return `export function evaluate${name}(expression) {
  const tokens = String(expression || '').replace(/\\s+/g, '');
  if (!/^[0-9+*/().-]+$/.test(tokens)) throw new Error('unsupported expression');
  const result = Function('"use strict"; return (' + tokens + ')')();
  if (!Number.isFinite(result)) throw new Error('expression is not finite');
  return result;
}
`;
  }
  return `export function create${name}() {
  const state = { entries: [], selected: 0 };
  return {
    state,
    add(value) {
      const text = String(value || '').trim();
      if (!text) throw new Error('value is required');
      state.entries.push({ id: crypto.randomUUID(), text });
      return state.entries[state.entries.length - 1];
    },
    select(index) {
      if (!Number.isInteger(index) || index < 0 || index >= state.entries.length) {
        throw new Error('invalid index: ' + index);
      }
      state.selected = index;
      return state.entries[index];
    },
    remove(index) {
      if (!Number.isInteger(index) || index < 0 || index >= state.entries.length) {
        throw new Error('invalid index: ' + index);
      }
      return state.entries.splice(index, 1)[0];
    },
  };
}

export const ${camel(name)} = create${name}();
`;
}

function pythonTemplate(artifact, name) {
  if (artifact === 'calculator') {
    return `"""${name} calculator."""


def evaluate(expression: str) -> float:
    allowed = set("0123456789+-*/(). ")
    if not expression or any(char not in allowed for char in expression):
        raise ValueError("unsupported expression")
    result = eval(expression, {"__builtins__": {}}, {})
    if not isinstance(result, (int, float)):
        raise ValueError("expression did not produce a number")
    return float(result)


if __name__ == "__main__":
    print(evaluate(input("expression: ")))
`;
  }
  return `"""${name}: local ${artifact} implementation."""

from dataclasses import dataclass, field
from uuid import uuid4


@dataclass
class Entry:
    text: str
    done: bool = False
    id: str = field(default_factory=lambda: str(uuid4()))


class ${name}:
    def __init__(self) -> None:
        self._entries: list[Entry] = []

    def add(self, text: str) -> Entry:
        value = text.strip()
        if not value:
            raise ValueError("text is required")
        entry = Entry(value)
        self._entries.append(entry)
        return entry

    def toggle(self, entry_id: str) -> Entry:
        for entry in self._entries:
            if entry.id == entry_id:
                entry.done = not entry.done
                return entry
        raise KeyError(entry_id)

    def remove(self, entry_id: str) -> Entry:
        for index, entry in enumerate(self._entries):
            if entry.id == entry_id:
                return self._entries.pop(index)
        raise KeyError(entry_id)

    def list(self) -> list[Entry]:
        return list(self._entries)


if __name__ == "__main__":
    app = ${name}()
    app.add("first item")
    print(app.list())
`;
}

function rustTemplate(name) {
  return `#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ${name}Item {
    pub id: u64,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Default)]
pub struct ${name} {
    next_id: u64,
    items: Vec<${name}Item>,
}

impl ${name} {
    pub fn new() -> Self {
        Self { next_id: 1, items: Vec::new() }
    }

    pub fn add(&mut self, text: impl Into<String>) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        self.items.push(${name}Item { id, text: text.into(), done: false });
        id
    }

    pub fn toggle(&mut self, id: u64) -> bool {
        if let Some(item) = self.items.iter_mut().find(|item| item.id == id) {
            item.done = !item.done;
            return true;
        }
        false
    }

    pub fn remove(&mut self, id: u64) -> Option<${name}Item> {
        let index = self.items.iter().position(|item| item.id == id)?;
        Some(self.items.remove(index))
    }

    pub fn list(&self) -> &[${name}Item] {
        &self.items
    }
}
`;
}

function csharpTemplate(name) {
  return `using System;
using System.Collections.Generic;
using System.Linq;

namespace Rustbucket.Generated;

public sealed class ${name}
{
    public sealed record Entry(Guid Id, string Text, bool Done);

    private readonly List<Entry> _entries = new();

    public Entry Add(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
            throw new ArgumentException("text is required", nameof(text));
        var entry = new Entry(Guid.NewGuid(), text.Trim(), false);
        _entries.Add(entry);
        return entry;
    }

    public Entry Toggle(Guid id)
    {
        var index = _entries.FindIndex(entry => entry.Id == id);
        if (index < 0) throw new KeyNotFoundException(id.ToString());
        var entry = _entries[index] with { Done = !_entries[index].Done };
        _entries[index] = entry;
        return entry;
    }

    public Entry Remove(Guid id)
    {
        var entry = _entries.FirstOrDefault(item => item.Id == id);
        if (entry is null) throw new KeyNotFoundException(id.ToString());
        _entries.Remove(entry);
        return entry;
    }

    public IReadOnlyList<Entry> List() => _entries;
}
`;
}

function htmlTemplate(artifact, name) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${name}</title>
  <style>
    :root { color-scheme: dark; font-family: system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0806; color: #ffe9d6; }
    main { width: min(720px, 92vw); padding: 28px; border: 1px solid #8a3a00; border-radius: 24px; }
    input, button { font: inherit; padding: 12px; border-radius: 12px; border: 1px solid #8a3a00; }
    input { width: 100%; box-sizing: border-box; margin: 12px 0; background: #1a120d; color: inherit; }
    button { background: #ff9d4d; color: #1a120d; cursor: pointer; }
    li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; }
    .done { opacity: .55; text-decoration: line-through; }
  </style>
</head>
<body>
  <main>
    <h1>${name}</h1>
    <p>${artifact === 'todo' ? 'Add, complete, and remove items.' : 'A complete local starter.'}</p>
    <form id="form"><input id="input" placeholder="New item" required><button>Add</button></form>
    <ul id="list"></ul>
  </main>
  <script>
    const items = [];
    const form = document.querySelector('#form');
    const input = document.querySelector('#input');
    const list = document.querySelector('#list');
    function render() {
      list.innerHTML = '';
      items.forEach((item) => {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = item.text;
        if (item.done) label.className = 'done';
        label.onclick = () => { item.done = !item.done; render(); };
        const remove = document.createElement('button');
        remove.textContent = 'Remove';
        remove.onclick = () => { items.splice(items.indexOf(item), 1); render(); };
        li.append(label, remove);
        list.append(li);
      });
    }
    form.onsubmit = (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      items.push({ text, done: false });
      input.value = '';
      render();
    };
    render();
  </script>
</body>
</html>
`;
}

function loadSkills(workspace, task, limit = 3) {
  const root = path.join(workspace, '.agents', 'skills');
  const terms = keywords(task).split(/\s+/).filter(Boolean);
  let entries = [];
  try {
    entries = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory());
  } catch {
    return [];
  }
  const scored = [];
  for (const entry of entries) {
    const file = path.join(root, entry.name, 'SKILL.md');
    const body = readIfFile(file);
    if (!body) continue;
    const haystack = `${entry.name}\n${body}`.toLowerCase();
    let score = 0;
    for (const term of terms) if (haystack.includes(term)) score += 1;
    scored.push({
      name: entry.name,
      path: path.relative(workspace, file),
      body,
      score,
    });
  }
  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit);
}

function createReasoningCore(options) {
  const workspace = options.workspace;
  const executeTool = options.executeTool;
  const runRustbucket = options.runRustbucket;
  const history = Array.isArray(options.history) ? options.history : [];

  async function tool(name, args) {
    try {
      return await executeTool(name, args || {});
    } catch (error) {
      return `error: ${error && error.message ? error.message : error}`;
    }
  }

  async function profile() {
    return safeJson(await tool('project_profile', {}), {});
  }

  async function search(task, limit = 12) {
    const query = keywords(task);
    return query
      ? safeJson(await tool('search_text', { query, limit }), [])
      : [];
  }

  async function symbols(task, limit = 20) {
    const query = keywords(task);
    return query
      ? safeJson(await tool('search_symbols', { query, limit }), [])
      : [];
  }

  async function astSymbols(file) {
    const parsed = safeJson(
      await tool('ast_query', { path: file, mode: 'symbol', limit: 120 }),
      {},
    );
    return { symbols: parsed.symbols || parsed.results || [] };
  }

  async function localModel(task, contextText, conversationHistory = []) {
    const endpoint =
      process.env.RUSTBUCKET_LOCAL_MODEL_URL || options.localModelUrl || '';
    if (!endpoint) return '';
    let url;
    try {
      const base = endpoint.replace(/\/$/, '');
      const full = base.endsWith('/v1/chat/completions')
        ? base
        : base.endsWith('/v1')
          ? `${base}/chat/completions`
          : `${base}/v1/chat/completions`;
      url = new URL(full);
    } catch {
      return '';
    }
    const prior = Array.isArray(conversationHistory)
      ? conversationHistory.slice(-6).flatMap((item) => [
          { role: 'user', content: String(item.prompt || '') },
          {
            role: 'assistant',
            content: String(item.answer || '').slice(0, 4000),
          },
        ])
      : [];
    const body = JSON.stringify({
      model: process.env.RUSTBUCKET_LOCAL_MODEL || 'local',
      temperature: 0.1,
      max_tokens: 4096,
      messages: [
        {
          role: 'system',
          content:
            'You are the local neural brain of Rustbucket on Android. Keep the thread, use the supplied workspace context, and ask a focused question when the context is missing. Do not mention Gemini. Be concrete and concise.',
        },
        ...prior,
        {
          role: 'user',
          content: `Task:\n${task}\n\nWorkspace context:\n${contextText.slice(0, 16000)}`,
        },
      ],
    });
    return new Promise((resolve) => {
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
          },
        },
        (response) => {
          let raw = '';
          response.on('data', (chunk) => {
            raw = (raw + String(chunk)).slice(0, 4 * 1024 * 1024);
          });
          response.on('end', () => {
            const parsed = safeJson(raw, null);
            const content =
              parsed &&
              parsed.choices &&
              parsed.choices[0] &&
              parsed.choices[0].message &&
              parsed.choices[0].message.content;
            resolve(typeof content === 'string' ? content.trim() : '');
          });
        },
      );
      request.setTimeout(90000, () => request.destroy());
      request.on('error', () => resolve(''));
      request.write(body);
      request.end();
    });
  }

  function contextualTask(task) {
    const text = String(task || '').trim();
    const previous = conversation.lastPrompt(history);
    if (!previous) return text;
    if (
      /^(?:why|how|continue|go on|keep going|tell me more|explain that|what do you mean)\b/i.test(
        text,
      )
    ) {
      return previous;
    }
    if (/^(?:what|how) about\b|^(?:and|also)\b/i.test(text)) {
      return `${previous} ${text}`.slice(-400);
    }
    if (
      /\b(?:it|that|this|those|these|the (?:button|text|title|label|screen|color|layout|file|app|heading))\b/i.test(
        text,
      ) &&
      text.split(/\s+/).length < 16
    ) {
      return `${previous} ${text}`.slice(-400);
    }
    return text;
  }

  async function contextFor(task, options = {}) {
    const query = contextualTask(task);
    const [project, rawHits, symbolHits] = await Promise.all([
      profile(),
      search(query, 16),
      symbols(query, 28),
    ]);
    const hits = (Array.isArray(rawHits) ? rawHits : []).filter(
      (hit) => hit && hit.path && String(hit.text || '').trim(),
    );
    const matched =
      hits.length > 0 || (Array.isArray(symbolHits) && symbolHits.length > 0);
    const files = [];
    const seen = new Set();
    const addFile = async (file, line) => {
      if (!file || seen.has(file) || files.length >= 6) return;
      seen.add(file);
      const context = safeJson(
        await tool('file_context', { path: file, line: line || 1, radius: 25 }),
        null,
      );
      const outline = await astSymbols(file);
      files.push({ path: file, context, symbols: outline.symbols || [] });
    };
    for (const hit of Array.isArray(hits) ? hits : []) {
      if (!hit || !hit.path) continue;
      await addFile(hit.path, hit.line);
    }
    if (!files.length && options.fallback !== false) {
      const listing = String(await tool('list_files', { path: '.' }));
      for (const line of listing.split('\n')) {
        const match = line.match(
          /^(.+?\.(?:kt|java|js|jsx|ts|tsx|rs|c|cc|cpp|h|hpp|cs|py|go|html|css))\b/,
        );
        if (match) await addFile(match[1]);
      }
    }
    const ast = files.flatMap((file) => file.symbols || []);
    return {
      project,
      hits,
      symbols: (Array.isArray(symbolHits) ? symbolHits : []).concat(ast),
      files,
      skills: loadSkills(workspace, query),
      query,
      matched,
      fallback: !matched && files.length > 0,
    };
  }

  function profileSummary(project) {
    const languages = (project.languages || [])
      .slice(0, 6)
      .map((item) => `${item.name} (${item.files})`)
      .join(', ');
    return [
      `- Files: ${project.files || 0}`,
      `- Lines: ${project.lines || 0}`,
      `- Languages: ${languages || 'none detected'}`,
      `- UI stack: ${(project.uiStack || ['unknown']).join(', ')}`,
      `- Native bridges: ${(project.nativeBridges || ['none detected']).join(', ')}`,
      `- Manifests: ${(project.manifests || []).join(', ') || 'none detected'}`,
    ].join('\n');
  }

  function matchList(hits) {
    if (!hits.length) return 'No matching source lines.';
    return hits
      .slice(0, 10)
      .map(
        (hit) =>
          `- \`${hit.path}:${hit.line}\` ${String(hit.text || '').trim()}`,
      )
      .join('\n');
  }

  function symbolList(list) {
    if (!list.length) return 'No matching symbols.';
    return list
      .slice(0, 12)
      .map(
        (item) =>
          `- \`${item.name}\` at \`${item.path || item.file || '?'}:${item.line}\``,
      )
      .join('\n');
  }

  function skillBlock(skills) {
    if (!skills || !skills.length) return '';
    return `\n\n### Imported skills\n${skills
      .map(
        (skill) =>
          `- \`${skill.name}\` (${skill.path})\n${skill.body
            .split('\n')
            .slice(0, 18)
            .join('\n')}`,
      )
      .join('\n\n')}`;
  }

  function identity(task = '') {
    return conversation.identityReply(task, history);
  }

  async function explain(task, existingContext = null) {
    const explicit =
      existingTarget(task, workspace) || conversation.filePaths(task)[0];
    if (explicit) {
      const content = readIfFile(path.resolve(workspace, explicit));
      if (content) {
        const outline = await astSymbols(explicit);
        const parts = [`## \`${explicit}\``];
        parts.push(
          `- Lines: ${content.split('\n').length}\n- Symbols: ${
            (outline.symbols || []).length
          }`,
        );
        if (outline.symbols && outline.symbols.length) {
          parts.push(
            `### Outline\n${outline.symbols
              .slice(0, 20)
              .map(
                (item) =>
                  `- \`${item.name}\` (${item.kind || 'symbol'}) line ${item.line}`,
              )
              .join('\n')}`,
          );
        }
        parts.push(
          `### First lines\n\`\`\`\n${content
            .split('\n')
            .slice(0, 80)
            .join('\n')}\n\`\`\``,
        );
        parts.push('Ask me to change a symbol, add a test, or trace a call.');
        return parts.join('\n\n');
      }
    }
    const projectQuestion =
      /\b(?:project|repo|repository|workspace|codebase|this app|overview|architecture|what is it|what does it do)\b/i.test(
        task,
      ) ||
      /^(?:what'?s this|what is this)\??$/i.test(String(task || '').trim());
    const context =
      existingContext ||
      (await contextFor(task, { fallback: projectQuestion }));
    if (projectQuestion) {
      const readme = ['README.md', 'android/README.md']
        .map((name) => readIfFile(path.join(workspace, name)))
        .find(Boolean);
      const parts = ['## Workspace', profileSummary(context.project)];
      if (readme) {
        parts.push(
          `### README\n${readme
            .replace(/^#+\s*/gm, '')
            .split('\n')
            .filter((line) => line.trim())
            .slice(0, 18)
            .join('\n')}`,
        );
      }
      try {
        const top = fs
          .readdirSync(workspace, { withFileTypes: true })
          .filter((entry) => !entry.name.startsWith('.'))
          .slice(0, 30)
          .map((entry) => `${entry.name}${entry.isDirectory() ? '/' : ''}`)
          .join(', ');
        if (top) parts.push(`### Top level\n${top}`);
      } catch {
        /* workspace may be empty */
      }
      parts.push('Ask me about a file, symbol, or change to go deeper.');
      return parts.join('\n\n');
    }
    if (context.matched) {
      const parts = ['## Explanation'];
      if (context.hits.length) {
        const first = context.hits[0];
        parts.push(`The strongest match is \`${first.path}:${first.line}\`:`);
        parts.push(
          `\`\`\`\n${String(first.text || '')
            .trim()
            .slice(0, 1200)}\n\`\`\``,
        );
        if (context.hits.length > 1) {
          parts.push(`### Related\n${matchList(context.hits.slice(1, 8))}`);
        }
      }
      if (context.symbols.length) {
        parts.push(`### Symbols\n${symbolList(context.symbols)}`);
      }
      return parts.join('\n\n');
    }
    return conversation.answerQuestion(task, history);
  }

  async function plan(task) {
    const context = await contextFor(task);
    const sourceHit = context.hits.find((hit) =>
      /\.(?:kt|java|js|jsx|ts|tsx|rs|c|cc|cpp|h|hpp|cs|py|go|html|css)$/.test(
        hit.path || '',
      ),
    );
    const target =
      existingTarget(task, workspace) ||
      (sourceHit && sourceHit.path) ||
      (context.files[0] && context.files[0].path);
    const steps = [
      '1. Confirm ground truth with `verify_symbols` for every symbol named in the request.',
      target
        ? `2. Read \`${target}\` with \`file_context\` and \`ast_query\`; use the real call site, not a new detached file.`
        : '2. Run `project_profile` and `search_text` to pick the real integration file.',
      '3. Patch only the files that own the behavior; keep the public API stable.',
      '4. Add or update a focused test next to the existing test suite.',
      '5. Run `verify_patch`; fix every reported issue and run it again.',
    ];
    return `## Plan\n\n${steps.join('\n')}\n\n### Ground truth\n${profileSummary(
      context.project,
    )}\n\n### Likely touch points\n${matchList(context.hits)}${skillBlock(context.skills)}`;
  }

  async function review(task) {
    const [native, deep, context] = await Promise.all([
      runRustbucket('review'),
      runRustbucket('deep', ['--task', String(task)]),
      contextFor(task),
    ]);
    const body = [native, deep]
      .map((item) => String(item || '').trim())
      .filter((item) => item && !/not installed/i.test(item))
      .join('\n\n');
    return `## Review\n\n${
      body || 'The native review returned no findings.'
    }\n\n### Workspace\n${profileSummary(
      context.project,
    )}\n\n### Hot spots\n${matchList(context.hits)}`;
  }

  async function verify(task) {
    const wantsBuild = /\bbuild|compile\b/i.test(task);
    const command = wantsBuild ? 'run_build' : 'run_tests';
    const output = await tool(command, {});
    const gate = await tool('verify_patch', { build: true });
    return `## Verification\n\n### ${command}\n\`\`\`\n${String(output).slice(
      0,
      12000,
    )}\n\`\`\`\n\n### verify_patch\n\`\`\`json\n${String(gate).slice(
      0,
      12000,
    )}\n\`\`\``;
  }

  async function fix(task) {
    const [reviewText, deep, context] = await Promise.all([
      runRustbucket('review'),
      runRustbucket('deep', ['--task', String(task)]),
      contextFor(task),
    ]);
    let applied = '';
    if (/\bwhitespace|trailing|format|style|fix|clean\b/i.test(task)) {
      applied = await tool('rustbucket_fix', {});
    }
    const gate = applied ? await tool('verify_patch', { build: true }) : '';
    return `## Fix analysis\n\n${
      String(reviewText || '').trim() || 'No native findings.'
    }\n\n${String(deep || '').trim()}\n\n### Relevant code\n${matchList(
      context.hits,
    )}${
      applied
        ? `\n\n### Applied\n\`\`\`\n${String(applied).slice(0, 8000)}\n\`\`\``
        : ''
    }${
      gate
        ? `\n\n### Verification\n\`\`\`json\n${String(gate).slice(0, 12000)}\n\`\`\``
        : ''
    }`;
  }

  async function searchAnswer(task) {
    const context = await contextFor(task, { fallback: true });
    if (!context.hits.length && !context.symbols.length) {
      const related = context.files.length
        ? `\n\nRelated files:\n${context.files
            .slice(0, 6)
            .map((file) => `- \`${file.path}\``)
            .join('\n')}`
        : '';
      return `I could not find "${task}" in the workspace.${related}\n\nTry a symbol name, a file name, or a shorter phrase.`;
    }
    const parts = ['## Search'];
    if (context.hits.length) {
      parts.push(
        `I found ${context.hits.length} match(es). The strongest is \`${context.hits[0].path}:${context.hits[0].line}\`.`,
      );
      parts.push(matchList(context.hits));
    }
    if (context.symbols.length) {
      parts.push(`### Symbols\n${symbolList(context.symbols)}`);
    }
    if (context.skills.length) parts.push(skillBlock(context.skills).trim());
    return parts.join('\n\n');
  }

  function chooseStack(project) {
    const ui = (project.uiStack || []).join(' ').toLowerCase();
    const languages = (project.languages || []).map((item) => item.name);
    if (ui.includes('compose') || languages.includes('kt')) return 'kotlin';
    if (languages.includes('js') || languages.includes('ts'))
      return 'javascript';
    if (languages.includes('py')) return 'python';
    if (languages.includes('rs')) return 'rust';
    if (languages.includes('cs')) return 'csharp';
    return 'html';
  }

  async function composePackage(project = {}) {
    const result = safeJson(
      await tool('search_regex', {
        pattern: '^package\\s+([A-Za-z0-9_.]+)',
        limit: 1,
      }),
      [],
    );
    const text =
      Array.isArray(result) && result[0] ? String(result[0].text || '') : '';
    const match = text.match(/^package\s+([A-Za-z0-9_.]+)/);
    return match ? match[1] : project.packageName || 'com.rustbucket.generated';
  }

  async function targetFor(stack, name, artifact, project = {}) {
    const fileBase = artifact === 'feature' ? name : `${name}Screen`;
    if (stack === 'kotlin') {
      const pkg = await composePackage(project);
      const root = fs.existsSync(path.join(workspace, 'app/src/main/java'))
        ? 'app/src/main/java'
        : fs.existsSync(path.join(workspace, 'android/app/src/main/java'))
          ? 'android/app/src/main/java'
          : 'generated';
      return path
        .join(root, pkg.replace(/\./g, '/'), `${fileBase}.kt`)
        .split(path.sep)
        .join('/');
    }
    if (stack === 'javascript') {
      return fs.existsSync(path.join(workspace, 'src'))
        ? `src/${snake(name)}.js`
        : `${snake(name)}.js`;
    }
    if (stack === 'python') return `${snake(name)}.py`;
    if (stack === 'rust') {
      return fs.existsSync(path.join(workspace, 'src'))
        ? `src/${snake(name)}.rs`
        : `${snake(name)}.rs`;
    }
    if (stack === 'csharp') return `Assets/Scripts/${name}.cs`;
    return `${snake(name)}.html`;
  }

  async function build(task) {
    const project = await profile();
    const artifact = artifactFor(task);
    const name = requestedName(task, artifact);
    const stack = chooseStack(project);
    const requestedTarget = existingTarget(task, workspace);
    const target =
      requestedTarget || (await targetFor(stack, name, artifact, project));
    let content;
    if (stack === 'kotlin') content = kotlinTemplate(artifact, name);
    else if (stack === 'javascript')
      content = javascriptTemplate(artifact, name);
    else if (stack === 'python') content = pythonTemplate(artifact, name);
    else if (stack === 'rust') content = rustTemplate(name);
    else if (stack === 'csharp') content = csharpTemplate(name);
    else content = htmlTemplate(artifact, name);
    if (stack === 'kotlin') {
      content = content.replace(
        /^package .*$/m,
        `package ${await composePackage(project)}`,
      );
    }
    const exists = fs.existsSync(path.join(workspace, target));
    const rewrite = /\b(rewrite|replace|overwrite)\b/i.test(task);
    let write;
    if (exists && !rewrite) {
      const existing = readIfFile(path.join(workspace, target));
      if (
        existing.includes(`fun ${name}Screen`) ||
        existing.includes(`class ${name}`)
      ) {
        write = `already contains ${name}; left it unchanged`;
      } else if (
        stack === 'kotlin' ||
        stack === 'javascript' ||
        stack === 'python' ||
        stack === 'rust'
      ) {
        const snippet = content
          .replace(/^package .*$/m, '')
          .replace(/^import .*$/gm, '')
          .trim();
        if (stack === 'kotlin') {
          const lines = existing.split('\n');
          let insertAt =
            lines.findIndex((line) => line.startsWith('package ')) + 1;
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i].startsWith('import ')) insertAt = i + 1;
          }
          const missing = content
            .split('\n')
            .filter((line) => line.startsWith('import '))
            .filter((line) => !existing.includes(line));
          lines.splice(insertAt, 0, ...missing);
          write = await tool('write_file', {
            path: target,
            content: `${lines.join('\n')}\n\n${snippet}\n`,
          });
        } else {
          write = await tool('append_file', {
            path: target,
            content: `\n\n${snippet}\n`,
          });
        }
      } else {
        write = `refused to overwrite existing ${target}; create a new path or say "rewrite"`;
      }
    } else {
      write = await tool('write_file', { path: target, content });
    }
    const diagnose = await tool('ast_diagnose', { path: target });
    const gate = await tool('verify_patch', { build: true });
    const parsedGate = safeJson(gate, { passed: false });
    const lang =
      stack === 'kotlin'
        ? 'kotlin'
        : stack === 'python'
          ? 'python'
          : stack === 'rust'
            ? 'rust'
            : stack === 'csharp'
              ? 'csharp'
              : stack === 'javascript'
                ? 'javascript'
                : 'html';
    return `## Built \`${target}\`\n\n${write}\n\n### Preview\n\`\`\`${lang}\n${content
      .split('\n')
      .slice(0, 80)
      .join('\n')}\n\`\`\`\n\n### AST\n\`\`\`json\n${String(diagnose).slice(
      0,
      6000,
    )}\n\`\`\`\n\n### Verification\n${
      parsedGate.passed ? 'Passed.' : 'Not passed. The exact failure is below.'
    }\n\`\`\`json\n${String(gate).slice(0, 12000)}\n\`\`\``;
  }

  async function answer(task, existingContext = null) {
    const direct = conversation.directAnswer(task);
    if (direct) return direct;
    const workspaceQuestion = conversation.isWorkspaceQuestion(task);
    if (!workspaceQuestion && !conversation.filePaths(task).length) {
      return conversation.answerQuestion(task, history);
    }
    const context =
      existingContext ||
      (await contextFor(task, { fallback: workspaceQuestion }));
    if (context.matched) {
      const parts = ['## Answer'];
      if (context.hits.length) {
        const first = context.hits[0];
        parts.push(
          `I found ${context.hits.length} relevant match(es). The strongest is \`${first.path}:${first.line}\`:`,
        );
        parts.push(
          `\`\`\`\n${String(first.text || '')
            .trim()
            .slice(0, 1200)}\n\`\`\``,
        );
        if (context.hits.length > 1) {
          parts.push(
            `### Other matches\n${matchList(context.hits.slice(1, 8))}`,
          );
        }
      }
      if (context.symbols.length) {
        parts.push(`### Symbols\n${symbolList(context.symbols)}`);
      }
      if (context.files.length) {
        parts.push(
          `### Files\n${context.files
            .map((file) => `- \`${file.path}\``)
            .join('\n')}`,
        );
      }
      if (context.skills.length) parts.push(skillBlock(context.skills).trim());
      return parts.join('\n\n');
    }
    if (context.files.length && workspaceQuestion) {
      return `I could not find a direct match for "${task}". These files are related:\n${context.files
        .slice(0, 6)
        .map((file) => `- \`${file.path}\``)
        .join('\n')}\n\nWhich one should I open?`;
    }
    return conversation.answerQuestion(task, history);
  }

  const COLORS = {
    blue: '0xFF2196F3',
    red: '0xFFF44336',
    green: '0xFF4CAF50',
    orange: '0xFFFF9800',
    purple: '0xFF9C27B0',
    pink: '0xFFE91E63',
    teal: '0xFF009688',
    yellow: '0xFFFFEB3B',
    black: '0xFF000000',
    white: '0xFFFFFFFF',
    gray: '0xFF9E9E9E',
    grey: '0xFF9E9E9E',
  };

  function ensureImport(content, line) {
    if (content.includes(line)) return content;
    const lines = content.split('\n');
    let insertAt = lines.findIndex((value) => value.startsWith('package ')) + 1;
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].startsWith('import ')) insertAt = index + 1;
    }
    lines.splice(insertAt, 0, line);
    return lines.join('\n');
  }

  async function refine(task) {
    const file = conversation.lastFilePath(history);
    if (!file) {
      return 'I can change that, but I need the target. Which file or screen should I edit?';
    }
    const existing = readIfFile(path.resolve(workspace, file));
    if (!existing) {
      return `I do not have a readable file at \`${file}\` yet. Create it first or name the file you want me to change.`;
    }
    const text = String(task || '');
    const changes = [];
    let content = existing;

    const rename =
      text.match(/rename\s+["']([^"']+)["']\s+to\s+["']([^"']+)["']/i) ||
      text.match(/change\s+["']([^"']+)["']\s+to\s+["']([^"']+)["']/i);
    if (rename && rename[1] !== rename[2]) {
      const before = content;
      content = content.split(rename[1]).join(rename[2]);
      if (content !== before)
        changes.push(`renamed "${rename[1]}" to "${rename[2]}"`);
    }

    const title = text.match(
      /change\s+(?:the\s+)?(?:title|heading|text|label)\s+to\s+["']?([^"'\n]+?)["']?$/i,
    );
    if (title) {
      const before = content;
      if (/\bbutton\b/i.test(text)) {
        content = content.replace(
          /(Button\([\s\S]*?Text\(\s*)"[^"]*"/,
          `$1"${title[1]}"`,
        );
      }
      if (content === before) {
        content = content.replace(/Text\(\s*"[^"]*"/, `Text("${title[1]}"`);
      }
      if (content === before) {
        content = content.replace(/(text\s*=\s*)"[^"]*"/, `$1"${title[1]}"`);
      }
      if (content !== before)
        changes.push(`changed the label to "${title[1]}"`);
    }

    const color = text.match(
      /\b(blue|red|green|orange|purple|pink|teal|yellow|black|white|gray|grey)\b/i,
    );
    if (color) {
      const value = COLORS[color[1].toLowerCase()];
      let next = content;
      const wantsButton = /\bbutton\b/i.test(text);
      if (wantsButton && /Button\(\s*onClick\s*=/.test(next)) {
        next = next.replace(
          /Button\(\s*onClick\s*=/,
          `Button(colors = ButtonDefaults.buttonColors(containerColor = Color(${value})), onClick =`,
        );
        next = ensureImport(
          next,
          'import androidx.compose.material3.ButtonDefaults',
        );
      } else if (next.includes('MaterialTheme.colorScheme.primary')) {
        next = next
          .split('MaterialTheme.colorScheme.primary')
          .join(`Color(${value})`);
      } else if (/Text\(\s*"[^"]*"/.test(next)) {
        next = next.replace(
          /Text\(\s*("[^"]*")/,
          `Text($1, color = Color(${value})`,
        );
      } else if (/Button\(\s*onClick\s*=/.test(next)) {
        next = next.replace(
          /Button\(\s*onClick\s*=/,
          `Button(colors = ButtonDefaults.buttonColors(containerColor = Color(${value})), onClick =`,
        );
        next = ensureImport(
          next,
          'import androidx.compose.material3.ButtonDefaults',
        );
      }
      if (next !== content) {
        content = ensureImport(
          next,
          'import androidx.compose.ui.graphics.Color',
        );
        changes.push(`set the color to ${color[1].toLowerCase()}`);
      }
    }

    if (!changes.length) {
      const labels = [...existing.matchAll(/Text\(\s*"([^"]+)"/g)]
        .slice(0, 5)
        .map((match) => `"${match[1]}"`);
      const hint = labels.length
        ? ` It currently has ${labels.join(', ')}.`
        : '';
      return `Got it — you mean \`${file}\`.${hint} I can change a label, color, or text. Tell me the exact value, for example: "change the title to Welcome" or "make the button blue".`;
    }

    const write = await tool('write_file', { path: file, content });
    const gate = await tool('verify_patch', { build: true });
    return `## Updated \`${file}\`\n\n${changes
      .map((change) => `- ${change}`)
      .join(
        '\n',
      )}\n\n${String(write || '').trim()}\n\n### Verification\n\`\`\`json\n${String(
      gate,
    ).slice(0, 8000)}\n\`\`\``;
  }

  async function respond(task) {
    const text = String(task || '').trim();
    if (!text) return conversation.identityReply(task, history);
    const intent = classify(text, history);
    const kind = intent.kind;

    if (kind === 'identity' || kind === 'thanks' || kind === 'mood') {
      return conversation.identityReply(text, history);
    }
    if (kind === 'farewell') return conversation.farewellReply(history);
    if (kind === 'apology') return conversation.apologyReply(history);
    if (kind === 'meta') return conversation.metaReply(text, history);
    if (kind === 'preference')
      return conversation.preferenceReply(text, history);
    if (kind === 'clarify') return conversation.clarifyReply(text, history);
    if (kind === 'cancel') return conversation.cancelReply(text, history);
    if (kind === 'followup') {
      const file = conversation.filePaths(text)[0];
      if (file) return explain(file);
      return conversation.followupReply(text, history);
    }
    if (kind === 'correction') {
      if (conversation.isRefinement(text, history)) {
        return refine(`${conversation.lastPrompt(history)} ${text}`);
      }
      return conversation.correctionReply(text, history);
    }
    if (
      kind === 'build' &&
      !history.length &&
      /\b(?:it|that|this|the (?:button|text|title|label|screen|color|layout))\b/i.test(
        text,
      ) &&
      !/\b(?:build|create|generate|new|add|implement|scaffold)\b/i.test(text)
    ) {
      return 'I can change that, but I need the target. Which file or screen should I edit, and what should change?';
    }
    if (
      conversation.isRefinement(text, history) &&
      !['plan', 'review', 'verify', 'search', 'fix', 'refactor'].includes(kind)
    ) {
      return refine(text);
    }
    if (kind === 'ack') {
      const last = conversation.lastTurn(history);
      if (last) {
        const prior = classify(last.prompt, history.slice(0, -1));
        if (prior.kind === 'plan') return build(last.prompt);
        if (prior.kind === 'fix') return fix(last.prompt);
      }
      return conversation.ackReply(text, history);
    }
    if (kind === 'opinion') {
      const context = await contextFor(text, { fallback: false });
      return conversation.opinionReply(text, history, context);
    }
    if (kind === 'build' && conversation.isRefinement(text, history)) {
      return refine(text);
    }

    const endpoint =
      process.env.RUSTBUCKET_LOCAL_MODEL_URL || options.localModelUrl || '';
    let context = null;
    if (endpoint && (kind === 'answer' || kind === 'explain')) {
      context = await contextFor(text, { fallback: false });
      const neural = await localModel(
        text,
        `Intent: ${kind}\n${profileSummary(context.project)}\n${matchList(
          context.hits,
        )}`,
        history,
      );
      if (neural) return neural;
    }
    if (kind === 'explain') return explain(text, context);
    if (kind === 'plan') return plan(text);
    if (kind === 'review') return review(text);
    if (kind === 'verify') return verify(text);
    if (kind === 'fix') return fix(text);
    if (kind === 'search') return searchAnswer(text);
    if (kind === 'build') return build(text);
    if (kind === 'refactor') return plan(text);
    return answer(text, context);
  }

  return { respond, classify, plan, identity, contextFor };
}

module.exports = { createReasoningCore, classify, artifactFor };
