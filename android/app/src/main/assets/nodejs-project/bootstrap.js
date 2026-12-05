'use strict';

// nodejs-mobile's x86_64 libnode can throw "Index out of range" from
// fs.readFileSync when the file is larger than one read. Read the entry script
// and any later scripts through an explicit chunk loop instead.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const originalReadFileSync = fs.readFileSync;
const originalBufferToString = Buffer.prototype.toString;

// The x86_64 nodejs-mobile build throws on Buffer.toString for larger buffers.
// Decode those buffers in small slices instead.
Buffer.prototype.toString = function toString(encoding, start, end) {
  try {
    return originalBufferToString.call(this, encoding, start, end);
  } catch (error) {
    if (!error || error.code !== 'ERR_OUT_OF_RANGE' || this.length < 4096) {
      throw error;
    }
    const from = start || 0;
    const to = end === undefined ? this.length : end;
    console.error('[bootstrap] Buffer.toString fallback length', this.length);
    let text = '';
    for (let offset = from; offset < to; offset += 2048) {
      text += originalBufferToString.call(
        this.subarray(offset, Math.min(offset + 2048, to)),
        encoding,
      );
    }
    return text;
  }
};

function readChunks(file, options) {
  const encoding =
    typeof options === 'string' ? options : options && options.encoding;
  const fd = fs.openSync(file, 'r');
  const chunks = [];
  const buffer = Buffer.allocUnsafe(65536);
  let total = 0;
  try {
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (read <= 0) break;
      chunks.push(Buffer.from(buffer.subarray(0, read)));
      total += read;
    }
  } finally {
    fs.closeSync(fd);
  }
  const data = Buffer.concat(chunks, total);
  return encoding ? data.toString(encoding) : data;
}

fs.readFileSync = function readFileSync(file, options) {
  try {
    return originalReadFileSync.apply(fs, arguments);
  } catch (error) {
    if (error && error.code === 'ERR_OUT_OF_RANGE') {
      console.error('[bootstrap] fs.readFileSync fallback for', String(file));
      return readChunks(file, options);
    }
    throw error;
  }
};

const root = process.argv[1] || __dirname;
const entry = path.join(root, 'main.js');
const source = readChunks(entry, 'utf8');
const loaded = new Module(entry, module);
loaded.filename = entry;
loaded.paths = Module._nodeModulePaths(root);
loaded._compile(source, entry);
