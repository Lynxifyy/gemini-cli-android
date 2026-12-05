const JSZip = require(process.env.GEMINI_JSZIP);
const fs = require('node:fs');
const path = require('node:path');

const args = (process.env.ZIP_ARGS || '').split(/\s+/).filter(Boolean);
const cwd = process.env.ZIP_CWD || process.cwd();
let output = null;
let recursive = false;
const inputs = [];
for (const arg of args) {
  if (arg === '-r' || arg === '-R') recursive = true;
  else if (arg === '-q') continue;
  else if (arg.startsWith('-')) continue;
  else if (!output) output = arg;
  else inputs.push(arg);
}
if (!output || !inputs.length) {
  console.error('usage: zip [-r] archive.zip files...');
  process.exit(2);
}
const zip = new JSZip();
function add(abs, rel) {
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(abs)) {
      add(path.join(abs, name), path.join(rel, name));
    }
  } else {
    zip.file(rel.split(path.sep).join('/'), fs.readFileSync(abs));
  }
}
for (const input of inputs) {
  const abs = path.resolve(cwd, input);
  const rel = path.relative(cwd, abs) || path.basename(abs);
  add(abs, rel);
}
zip.generateAsync({ type: 'nodebuffer' }).then((buffer) => {
  fs.writeFileSync(path.resolve(cwd, output), buffer);
  console.log(`created ${output} (${buffer.length} bytes)`);
}).catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
