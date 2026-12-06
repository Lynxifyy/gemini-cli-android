'use strict';

/*
 * Rustbucket's autonomous mode. It runs a real Gemini CLI task in the active
 * workspace, with the same shell/file tools as the main chat, instead of
 * pretending that a static scan is an agent.
 */

const http = require('node:http');
const path = require('node:path');

const CWD = process.env.AGENT_CWD || process.cwd();
const WORKSPACE = process.env.GEMINI_WORKSPACE || CWD;
const PORT = Number(process.env.GEMINI_NODE_PORT || 0);
const TOKEN = process.env.GEMINI_NODE_TOKEN || '';
const MODEL = process.env.GEMINI_MODEL || '';
const API_KEY = process.env.GEMINI_API_KEY || '';

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] || '' : '';
}

function taskText() {
  return (
    argument('--task') ||
    process.argv.slice(3).filter((value) => !value.startsWith('--')).join(' ').trim() ||
    'Audit this workspace, fix concrete problems you find, and verify the result.'
  );
}

if (process.env.RUSTBUCKET_ACTIVE) {
  console.error('Rustbucket is already running; nested Rustbucket calls are disabled.');
  process.exitCode = 2;
} else if (!PORT || !TOKEN) {
  console.error('Rustbucket needs the Gemini runtime. Start the app and try again.');
  process.exitCode = 2;
} else {
  const task = taskText();
  const prompt = `You are Rustbucket, an autonomous coding agent running inside Gemini CLI on Android.
Work only inside this workspace: ${WORKSPACE}
Do not ask the user questions. Inspect the workspace first, make a short plan, use the available tools to edit files and run commands, fix failures, and verify the result before finishing.
Do not invoke Rustbucket recursively. Keep the final answer concise and list the files changed plus the checks you ran.

Task:
${task}`;

  const payload = JSON.stringify({
    prompt,
    workspace: WORKSPACE,
    model: MODEL,
    mode: 'task',
    approvalMode: 'yolo',
    independent: true,
    rustbucket: true,
    apiKey: API_KEY,
  });

  let finished = false;
  let summary = '';
  let failure = '';
  let sawResult = false;

  const finish = (code) => {
    if (finished) return;
    finished = true;
    if (failure) {
      console.error(failure);
    } else {
      const text = summary.trim();
      console.log(text || 'Rustbucket finished without a written summary.');
    }
    process.exitCode = code;
  };

  const request = http.request(
    {
      host: '127.0.0.1',
      port: PORT,
      path: `/chat?token=${encodeURIComponent(TOKEN)}`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
      },
    },
    (response) => {
      if (response.statusCode !== 200) {
        let body = '';
        response.on('data', (chunk) => {
          body = (body + String(chunk)).slice(0, 8192);
        });
        response.on('end', () => {
          failure = `Rustbucket could not start: HTTP ${response.statusCode} ${body}`;
          finish(1);
        });
        return;
      }

      let buffer = '';
      response.on('data', (chunk) => {
        buffer += String(chunk);
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          handleBlock(block);
        }
      });
      response.on('end', () => finish(sawResult ? 0 : 1));
      response.on('error', (error) => {
        failure = `Rustbucket stream failed: ${error.message}`;
        finish(1);
      });
    },
  );

  function handleBlock(block) {
    let event = 'message';
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trim());
    }
    if (!data.length) return;
    let payload;
    try {
      payload = JSON.parse(data.join('\n'));
    } catch {
      return;
    }
    if (event === 'message' && payload.role === 'assistant') {
      const content = typeof payload.content === 'string' ? payload.content : '';
      if (content) summary += content;
    } else if (event === 'tool_use') {
      const name = typeof payload.tool_name === 'string' ? payload.tool_name : 'tool';
      process.stderr.write(`[rustbucket] ${name}\n`);
    } else if (event === 'error') {
      failure = String(payload.message || 'Rustbucket failed.');
    } else if (event === 'result') {
      sawResult = true;
      if (payload.status === 'error') {
        failure =
          (payload.error && payload.error.message) || 'Rustbucket could not complete the task.';
      }
    }
  }

  request.on('error', (error) => {
    failure = `Rustbucket could not reach Gemini: ${error.message}`;
    finish(1);
  });
  request.setTimeout(15 * 60 * 1000, () => {
    failure = 'Rustbucket timed out after 15 minutes.';
    request.destroy();
    finish(1);
  });
  request.write(payload);
  request.end();
}
