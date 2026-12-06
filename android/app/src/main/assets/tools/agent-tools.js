'use strict';

/*
 * Small agent-facing tools that bridge the Gemini CLI to the Android UI.
 * AGENT_CWD is the shell directory; GEMINI_WORKSPACE is the active workspace.
 */

const fs = require('node:fs');
const path = require('node:path');

const CWD = process.env.AGENT_CWD || process.cwd();
const WORKSPACE = process.env.GEMINI_WORKSPACE || CWD;
const META = path.join(WORKSPACE, '.gemini');
const TASKS = path.join(META, 'tasks.json');
const QUESTION = path.join(META, 'question.json');
const ANSWER = path.join(META, 'answer.json');
const ARTIFACT_MARKER = '__GEMINI_ARTIFACT__';
const ARTIFACTS = path.join(META, 'artifacts.jsonl');
const IMAGE_EXT = /^(png|jpe?g|gif|webp|bmp|svg)$/i;

function ensureMeta() {
  fs.mkdirSync(META, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureMeta();
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] || fallback : fallback;
}

function has(name) {
  return process.argv.includes(name);
}

function taskCommand() {
  const command = process.argv[3] || 'list';
  if (command === 'clear') {
    try {
      fs.unlinkSync(TASKS);
    } catch {
      /* already gone */
    }
    console.log('task list cleared');
    return;
  }
  if (command === 'list') {
    const root = readJson(TASKS, { tasks: [] });
    console.log(JSON.stringify(root, null, 2));
    return;
  }
  const name = arg('--name');
  if (!name) {
    console.error('usage: tasklist set --name NAME [--description TEXT] [--progress 0-100] [--status running|done]');
    process.exitCode = 2;
    return;
  }
  const id = arg('--id', name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'task');
  const root = readJson(TASKS, { tasks: [] });
  const tasks = Array.isArray(root.tasks) ? root.tasks : [];
  const progress = Math.max(0, Math.min(100, Number(arg('--progress', '0')) || 0));
  const item = {
    id,
    name,
    description: arg('--description', ''),
    progress,
    status: arg('--status', progress >= 100 ? 'done' : 'running'),
  };
  const at = tasks.findIndex((task) => task.id === id);
  if (at >= 0) tasks[at] = item;
  else tasks.push(item);
  writeJson(TASKS, { tasks });
  console.log(`${name}: ${progress}% ${item.status}`);
}

async function askCommand() {
  const question = arg('--question');
  const answers = arg('--answers', 'Yes|No')
    .split('|')
    .map((value) => value.trim())
    .filter(Boolean);
  if (!question || !answers.length) {
    console.error('usage: ask_question --question TEXT --answers "Yes|No"');
    process.exitCode = 2;
    return;
  }
  const id = arg('--id', String(Date.now()));
  writeJson(QUESTION, { id, question, answers, createdAt: Date.now() });
  try {
    fs.unlinkSync(ANSWER);
  } catch {
    /* no stale answer */
  }
  const timeout = Math.max(5, Number(arg('--timeout', '600')) || 600);
  const deadline = Date.now() + timeout * 1000;
  while (Date.now() < deadline) {
    const reply = readJson(ANSWER, null);
    if (reply && reply.id === id && typeof reply.answer === 'string') {
      console.log(reply.answer);
      try {
        fs.unlinkSync(QUESTION);
        fs.unlinkSync(ANSWER);
      } catch {
        /* UI or another poll removed them */
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  try {
    fs.unlinkSync(QUESTION);
  } catch {
    /* already gone */
  }
  console.error('ask_question timed out waiting for the user');
  process.exitCode = 2;
}

function gameCommand() {
  const topic = (process.argv[3] || 'minecraft').toLowerCase();
  if (topic !== 'minecraft') {
    console.log(`No bundled research playbook for ${topic}. Use web_search and inspect the user's files.`);
    return;
  }
  console.log(`# Minecraft deep research protocol

You are the Minecraft research agent for this Android workspace. Do HEAVY research before changing anything.
Use web_search and web_fetch for current Java/Bedrock behavior, then inspect the local project with
ast_query, diagnose_code and shell commands. Do not guess version numbers, registry names or paths.

Research checklist:
1. Identify the target edition (Java/Bedrock), version, loader (Fabric/Forge/NeoForge/Paper) and pack format.
2. For resource packs: pack.mcmeta pack_format, assets/<namespace> layout, models, textures, blockstates,
   sounds.json, lang keys, font providers and item model definitions.
3. For datapacks: pack.mcmeta, data/<namespace>/function, tags, advancements, recipes, loot tables,
   predicates, item modifiers and dimension folders.
4. For mods/plugins: build.gradle or pom.xml, loader API version, mixins, entrypoints, registries,
   networking, client/server split and the exact run/build commands.
5. For commands: syntax by version, selectors, NBT/SNBT, scoreboards, predicates and execute chains.
6. For worlds: level.dat, region format, data version, gamerules, datapack order and seed behavior.
7. For performance: entity cramming, chunk ticking, light updates, render distance, simulation distance,
   profiler (/debug start, spark), and Android memory limits.
8. Verify every generated JSON with a parser, every function with a real command where possible,
   and every pack by zipping the exact folder layout the game expects.

Deliverable:
- A short findings table with source links.
- The exact files you created or changed.
- A zip/resource-pack artifact when the task asks for one, created with the bundled zip tool.
- The commands used to verify it, with real output.`);
}

function insideWorkspace(relative) {
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function artifact(target, absolute, forcedKind) {
  const workspaceRelative = path.relative(WORKSPACE, absolute);
  if (!insideWorkspace(workspaceRelative)) {
    console.error('refusing to show a file outside the workspace');
    process.exitCode = 2;
    return false;
  }
  const relative = workspaceRelative.split(path.sep).join('/');
  let stat;
  try {
    stat = fs.statSync(absolute);
  } catch {
    console.error(`${target} does not exist`);
    process.exitCode = 2;
    return false;
  }
  if (!stat.isFile()) {
    console.error(`${target} is not a file`);
    process.exitCode = 2;
    return false;
  }
  const extension = path.extname(absolute).slice(1);
  const kind = forcedKind || (IMAGE_EXT.test(extension) ? 'image' : 'file');
  const record = {
    kind,
    path: relative,
    name: relative,
    size: stat.size,
  };
  console.log(`${ARTIFACT_MARKER}${JSON.stringify(record)}`);
  ensureMeta();
  try {
    fs.appendFileSync(ARTIFACTS, `${JSON.stringify(record)}\n`);
  } catch (error) {
    console.error(`could not record artifact: ${error.message}`);
  }
  return true;
}

function showCommand(kind) {
  const target = process.argv[3];
  if (!target) {
    console.error(`usage: ${kind === 'image' ? 'show_image' : 'show_file'} PATH`);
    process.exitCode = 2;
    return;
  }
  const absolute = path.resolve(CWD, target);
  if (!insideWorkspace(path.relative(WORKSPACE, absolute))) {
    console.error('refusing to show a file outside the workspace');
    process.exitCode = 2;
    return;
  }
  artifact(target, absolute, kind);
}

function createFileCommand() {
  const target = process.argv[3];
  if (!target) {
    console.error('usage: create_file PATH [--content TEXT]');
    process.exitCode = 2;
    return;
  }
  const absolute = path.resolve(CWD, target);
  if (!insideWorkspace(path.relative(WORKSPACE, absolute))) {
    console.error('refusing to write outside the workspace');
    process.exitCode = 2;
    return;
  }
  const content = has('--content')
    ? arg('--content')
    : fs.readFileSync(0, 'utf8');
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  console.log(`created ${path.relative(WORKSPACE, absolute)} (${Buffer.byteLength(content)} bytes)`);
  artifact(target, absolute);
}

async function main() {
  const command = process.argv[2] || '';
  if (command === 'tasklist') return taskCommand();
  if (command === 'ask') return askCommand();
  if (command === 'game') return gameCommand();
  if (command === 'create') return createFileCommand();
  if (command === 'showfile' || command === 'show_file') return showCommand('file');
  if (command === 'showimage' || command === 'show_image') return showCommand('image');
  console.error('usage: agent-tools <tasklist|ask|game|create|show_file|show_image> ...');
  process.exitCode = 2;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
