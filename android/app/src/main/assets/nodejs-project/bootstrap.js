'use strict';

// nodejs-mobile's x86_64 libnode can throw "Index out of range" from
// fs.readFileSync when the file is larger than one read. Read the entry script
// and any later scripts through an explicit chunk loop instead.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const originalReadFileSync = fs.readFileSync;
const originalBufferToString = Buffer.prototype.toString;

function decodeUtf8(view, from, to) {
  const out = [];
  let index = from;
  while (index < to) {
    const first = view[index++];
    if (first < 0x80) {
      out.push(String.fromCharCode(first));
    } else if (first < 0xe0 && index < to) {
      const second = view[index++];
      out.push(String.fromCharCode(((first & 0x1f) << 6) | (second & 0x3f)));
    } else if (first < 0xf0 && index + 1 < to) {
      const second = view[index++];
      const third = view[index++];
      out.push(
        String.fromCharCode(
          ((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f),
        ),
      );
    } else if (first < 0xf8 && index + 2 < to) {
      const second = view[index++];
      const third = view[index++];
      const fourth = view[index++];
      out.push(
        String.fromCodePoint(
          ((first & 0x07) << 18) |
            ((second & 0x3f) << 12) |
            ((third & 0x3f) << 6) |
            (fourth & 0x3f),
        ),
      );
    } else {
      out.push('\uFFFD');
    }
  }
  return out.join('');
}

// The x86_64 nodejs-mobile build throws from the native UTF-8 slice on larger
// buffers. Decode UTF-8 in JavaScript instead.
Buffer.prototype.toString = function toString(encoding, start, end) {
  const label = encoding || 'utf8';
  if (/^utf-?8$/i.test(String(label))) {
    const from = start || 0;
    const to = end === undefined ? this.length : Math.min(end, this.length);
    return decodeUtf8(this, from, to);
  }
  return originalBufferToString.call(this, encoding, start, end);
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
