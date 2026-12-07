#!/usr/bin/env node
'use strict';

/*
 * Compatibility entry point for the old `rustbucket assist` command.
 * Rustbucket is standalone now: this delegates to the native Rust binary and
 * never starts Gemini CLI or calls the app's /chat endpoint.
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const args = process.argv.slice(2);
if (args[0] === 'assist') args.shift();
const binary = path.join(
  process.env.GEMINI_TOOLS_BIN || __dirname,
  'rustbucket-native',
);
const result = spawnSync(binary, ['assist', ...args], {
  cwd: process.env.AGENT_CWD || process.cwd(),
  env: process.env,
  stdio: 'inherit',
});
if (result.error) {
  console.error(result.error.message);
  process.exitCode = 1;
} else {
  process.exitCode = result.status == null ? 1 : result.status;
}
