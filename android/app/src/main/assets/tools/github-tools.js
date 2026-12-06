'use strict';

/*
 * GitHub repository tools for the connected account.
 * Commands: status, repos, tree, branches, issues, prs, read, write, create-pr, search, push.
 */

const fs = require('node:fs');
const path = require('node:path');

const TOKEN = process.env.GITHUB_TOKEN || '';
const API = 'https://api.github.com';
const CWD = process.env.AGENT_CWD || process.cwd();

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

async function api(endpoint, options = {}) {
  if (!TOKEN) throw new Error('GitHub is not connected. Sign in from the setup wizard.');
  const response = await fetch(endpoint.startsWith('http') ? endpoint : API + endpoint, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${TOKEN}`,
      'User-Agent': 'GeminiCLI-Android',
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`GitHub ${response.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

function repoPath(file) {
  return file.split('/').map(encodeURIComponent).join('/');
}

async function defaultBranch(repo) {
  const info = await api(`/repos/${repo}`);
  return info.default_branch || 'main';
}

async function readCommand() {
  const repo = process.argv[3];
  const file = process.argv[4];
  if (!repo || !file) return fail('usage: github read OWNER/REPO PATH');
  const data = await api(`/repos/${repo}/contents/${repoPath(file)}`);
  const content = Buffer.from(data.content || '', 'base64').toString('utf8');
  process.stdout.write(content);
}

async function writeCommand() {
  const repo = process.argv[3];
  const file = process.argv[4];
  const message = process.argv[5] || `Update ${file} from Gemini CLI`;
  if (!repo || !file) return fail('usage: github write OWNER/REPO PATH [MESSAGE] < content');
  const content = fs.readFileSync(0, 'utf8');
  const branch = await defaultBranch(repo);
  let sha;
  try {
    const existing = await api(`/repos/${repo}/contents/${repoPath(file)}?ref=${branch}`);
    sha = existing.sha;
  } catch {
    /* new file */
  }
  await api(`/repos/${repo}/contents/${repoPath(file)}`, {
    method: 'PUT',
    body: JSON.stringify({
      message,
      content: Buffer.from(content).toString('base64'),
      branch,
      ...(sha ? { sha } : {}),
    }),
  });
  console.log(`committed ${file} to ${repo}@${branch}`);
}

async function treeCommand() {
  const repo = process.argv[3];
  if (!repo) return fail('usage: github tree OWNER/REPO');
  const branch = await defaultBranch(repo);
  const ref = await api(`/repos/${repo}/git/ref/heads/${branch}`);
  const tree = await api(`/repos/${repo}/git/trees/${ref.object.sha}?recursive=1`);
  for (const item of tree.tree || []) {
    console.log(`${item.type}\t${item.path}${item.size ? `\t${item.size}` : ''}`);
  }
}

async function statusCommand() {
  const user = await api('/user');
  console.log(`signed in as ${user.login} (${user.name || user.login})`);
  try {
    const installations = await api('/user/installations');
    console.log(`installations: ${installations.total_count || 0}`);
    for (const item of installations.installations || []) {
      console.log(`  ${item.account && item.account.login ? item.account.login : item.id}\t${item.id}`);
    }
  } catch (error) {
    console.log(`installations: unavailable (${error.message})`);
  }
}

async function branchesCommand() {
  const repo = process.argv[3];
  if (!repo) return fail('usage: github branches OWNER/REPO');
  const list = await api(`/repos/${repo}/branches?per_page=100`);
  for (const branch of list) console.log(`${branch.name}\t${branch.commit && branch.commit.sha ? branch.commit.sha.slice(0, 12) : ''}`);
}

async function issuesCommand() {
  const repo = process.argv[3];
  const state = process.argv[4] || 'open';
  if (!repo) return fail('usage: github issues OWNER/REPO [open|closed|all]');
  const list = await api(`/repos/${repo}/issues?state=${encodeURIComponent(state)}&per_page=50`);
  for (const issue of list) {
    if (issue.pull_request) continue;
    console.log(`#${issue.number}\t${issue.state}\t${issue.title}`);
  }
}

async function prsCommand() {
  const repo = process.argv[3];
  const state = process.argv[4] || 'open';
  if (!repo) return fail('usage: github prs OWNER/REPO [open|closed|all]');
  const list = await api(`/repos/${repo}/pulls?state=${encodeURIComponent(state)}&per_page=50`);
  for (const pr of list) {
    console.log(`#${pr.number}\t${pr.state}\t${pr.title}\t${pr.head && pr.head.ref ? pr.head.ref : ''} -> ${pr.base && pr.base.ref ? pr.base.ref : ''}`);
  }
}

async function createPrCommand() {
  const repo = process.argv[3];
  const head = process.argv[4];
  const base = process.argv[5];
  const title = process.argv[6];
  if (!repo || !head || !base || !title) {
    return fail('usage: github create-pr OWNER/REPO HEAD BASE TITLE < body');
  }
  const body = fs.readFileSync(0, 'utf8');
  const pr = await api(`/repos/${repo}/pulls`, {
    method: 'POST',
    body: JSON.stringify({ title, head, base, body }),
  });
  console.log(`${pr.html_url}`);
}

async function searchCommand() {
  const query = process.argv.slice(3).join(' ').trim();
  if (!query) return fail('usage: github search QUERY');
  const result = await api(`/search/repositories?q=${encodeURIComponent(query)}&per_page=20`);
  for (const repo of result.items || []) console.log(`${repo.full_name}\t${repo.stargazers_count}\t${repo.description || ''}`);
}

async function reposCommand() {
  const list = await api('/user/repos?per_page=100&sort=updated');
  for (const repo of list) {
    console.log(`${repo.full_name}\t${repo.private ? 'private' : 'public'}\t${repo.default_branch}`);
  }
}

async function pushCommand() {
  const repo = process.argv[3];
  const message = process.argv[4] || 'Update from Gemini CLI';
  if (!repo) return fail('usage: github push OWNER/REPO [MESSAGE]');
  const branch = await defaultBranch(repo);
  const ref = await api(`/repos/${repo}/git/ref/heads/${branch}`);
  const head = await api(`/repos/${repo}/git/commits/${ref.object.sha}`);
  const blobs = [];
  const skip = new Set(['.git', '.gemini', 'node_modules', 'build', '.gradle']);
  async function add(abs, rel) {
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(abs)) {
        if (skip.has(name)) continue;
        await add(path.join(abs, name), path.posix.join(rel, name));
      }
      return;
    }
    if (stat.size > 40 * 1024 * 1024) return;
    const blob = await api(`/repos/${repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({
        content: fs.readFileSync(abs).toString('base64'),
        encoding: 'base64',
      }),
    });
    blobs.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha });
  }
  for (const name of fs.readdirSync(CWD)) {
    if (skip.has(name)) continue;
    await add(path.join(CWD, name), name);
  }
  if (!blobs.length) return fail('no files to push');
  const tree = await api(`/repos/${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ base_tree: head.tree.sha, tree: blobs }),
  });
  const commit = await api(`/repos/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({ message, tree: tree.sha, parents: [ref.object.sha] }),
  });
  await api(`/repos/${repo}/git/refs/heads/${branch}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha }),
  });
  console.log(`pushed ${blobs.length} files to ${repo}@${branch}`);
}

async function main() {
  const command = process.argv[2] || 'help';
  if (command === 'status') return statusCommand();
  if (command === 'repos') return reposCommand();
  if (command === 'tree') return treeCommand();
  if (command === 'branches') return branchesCommand();
  if (command === 'issues') return issuesCommand();
  if (command === 'prs') return prsCommand();
  if (command === 'read') return readCommand();
  if (command === 'write') return writeCommand();
  if (command === 'create-pr') return createPrCommand();
  if (command === 'search') return searchCommand();
  if (command === 'push') return pushCommand();
  console.log('usage: github <status|repos|tree|branches|issues|prs|read|write|create-pr|search|push> ...');
}

main().catch((error) => fail(error.message || String(error)));
