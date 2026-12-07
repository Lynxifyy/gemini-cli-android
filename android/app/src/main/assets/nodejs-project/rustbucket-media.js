'use strict';

/*
 * Small, dependency-free media generator for Rustbucket.
 *
 * Images are real PNGs. Video uses ffmpeg when the device has it; otherwise
 * the same frames become an animated GIF so a visual result always exists.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00110', '00110'],
  ',': ['00000', '00000', '00000', '00000', '00110', '00110', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ':': ['00000', '00110', '00110', '00000', '00110', '00110', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const value of buffer) c = CRC_TABLE[(c ^ value) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const body = Buffer.concat([name, data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function color(value, fallback) {
  const text = String(value || fallback || '#ff7a1a');
  const match = /^#?([0-9a-f]{6})$/i.exec(text);
  const hex = match ? match[1] : 'ff7a1a';
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function mix(a, b, amount) {
  const t = Math.max(0, Math.min(1, amount));
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function drawText(pixels, width, height, text, scale, tint) {
  const chars = String(text || '')
    .toUpperCase()
    .slice(0, 120)
    .split('');
  const cell = 6 * scale;
  const total = chars.length * cell;
  let x = Math.max(8, Math.floor((width - total) / 2));
  const y = Math.max(8, Math.floor((height - 7 * scale) / 2));
  for (const char of chars) {
    const glyph = FONT[char] || FONT['?'];
    for (let row = 0; row < glyph.length; row++) {
      for (let col = 0; col < glyph[row].length; col++) {
        if (glyph[row][col] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = x + col * scale + dx;
            const py = y + row * scale + dy;
            if (px < 0 || py < 0 || px >= width || py >= height) continue;
            const index = (py * width + px) * 4;
            pixels[index] = tint[0];
            pixels[index + 1] = tint[1];
            pixels[index + 2] = tint[2];
            pixels[index + 3] = 255;
          }
        }
      }
    }
    x += cell;
  }
}

function frame(width, height, options = {}) {
  const pixels = Buffer.alloc(width * height * 4);
  const a = color(options.color1, '#120b08');
  const b = color(options.color2, '#ff7a1a');
  const accent = color(options.accent, '#ffd166');
  const style = String(options.style || 'gradient').toLowerCase();
  const phase = Number(options.phase) || 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);
      let amount = nx;
      if (style === 'rings')
        amount =
          (Math.sin(Math.hypot(nx - 0.5, ny - 0.5) * 28 + phase) + 1) / 2;
      else if (style === 'checker')
        amount = (Math.floor(nx * 12) + Math.floor(ny * 12)) % 2;
      else if (style === 'bars') amount = Math.sin(nx * 18 + phase) * 0.5 + 0.5;
      else if (style === 'plasma')
        amount =
          (Math.sin(nx * 12 + phase) + Math.sin(ny * 10 - phase) + 2) / 4;
      else amount = (nx + ny) / 2;
      const c = mix(a, b, amount);
      const index = (y * width + x) * 4;
      pixels[index] = c[0];
      pixels[index + 1] = c[1];
      pixels[index + 2] = c[2];
      pixels[index + 3] = 255;
    }
  }
  if (options.text)
    drawText(
      pixels,
      width,
      height,
      options.text,
      Math.max(1, Math.floor(width / 180)),
      accent,
    );
  return pixels;
}

function gifPalette() {
  const palette = Buffer.alloc(768);
  for (let i = 0; i < 256; i++) {
    palette[i * 3] = ((i >> 5) & 7) * 36;
    palette[i * 3 + 1] = ((i >> 2) & 7) * 36;
    palette[i * 3 + 2] = (i & 3) * 85;
  }
  return palette;
}

function gifIndex(rgba) {
  const out = Buffer.alloc(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
    out[j] =
      ((rgba[i] >> 5) << 5) | ((rgba[i + 1] >> 5) << 2) | (rgba[i + 2] >> 6);
  }
  return out;
}

function lzw(indices) {
  const min = 8;
  const clear = 1 << min;
  const end = clear + 1;
  let size = min + 1;
  let next = end + 1;
  let dict = new Map();
  for (let i = 0; i < clear; i++) dict.set(String(i), i);
  const out = [];
  let bits = 0;
  let current = 0;
  const emit = (code) => {
    current |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(current & 255);
      current >>= 8;
      bits -= 8;
    }
  };
  emit(clear);
  let prefix = String(indices[0] || 0);
  for (let i = 1; i < indices.length; i++) {
    const nextKey = `${prefix},${indices[i]}`;
    if (dict.has(nextKey)) {
      prefix = nextKey;
      continue;
    }
    emit(dict.get(prefix));
    if (next < 4096) {
      dict.set(nextKey, next++);
      if (next === 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map();
      for (let value = 0; value < clear; value++)
        dict.set(String(value), value);
      size = min + 1;
      next = end + 1;
    }
    prefix = String(indices[i]);
  }
  emit(dict.get(prefix) || 0);
  emit(end);
  if (bits) out.push(current & 255);
  return Buffer.from(out);
}

function encodeGif(width, height, frames, delay = 8) {
  const parts = [Buffer.from('GIF89a', 'ascii')];
  const lsd = Buffer.alloc(7);
  lsd.writeUInt16LE(width, 0);
  lsd.writeUInt16LE(height, 2);
  lsd[4] = 0xf7;
  parts.push(lsd, gifPalette());
  parts.push(
    Buffer.from([
      0x21,
      0xff,
      0x0b,
      ...Buffer.from('NETSCAPE2.0', 'ascii'),
      0x03,
      0x01,
      0x00,
      0x00,
      0x00,
    ]),
  );
  for (const pixels of frames) {
    const gce = Buffer.from([
      0x21,
      0xf9,
      0x04,
      0x00,
      delay & 255,
      (delay >> 8) & 255,
      0x00,
      0x00,
    ]);
    const descriptor = Buffer.alloc(10);
    descriptor[0] = 0x2c;
    descriptor.writeUInt16LE(width, 5);
    descriptor.writeUInt16LE(height, 7);
    descriptor[9] = 0x00;
    const data = lzw(gifIndex(pixels));
    const blocks = [];
    for (let i = 0; i < data.length; i += 255) {
      const part = data.subarray(i, i + 255);
      blocks.push(Buffer.from([part.length]), part);
    }
    blocks.push(Buffer.from([0]));
    parts.push(gce, descriptor, Buffer.from([0x08]), ...blocks);
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

function fourcc(value) {
  return Buffer.from(String(value).padEnd(4, ' ').slice(0, 4), 'ascii');
}

function aviChunk(id, data) {
  const padding = data.length % 2;
  const out = Buffer.alloc(8 + data.length + padding);
  fourcc(id).copy(out, 0);
  out.writeUInt32LE(data.length, 4);
  data.copy(out, 8);
  return out;
}

function aviFrame(rgba, width, height) {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const sourceY = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const source = (sourceY * width + x) * 4;
      const target = y * stride + x * 3;
      out[target] = rgba[source + 2];
      out[target + 1] = rgba[source + 1];
      out[target + 2] = rgba[source];
    }
  }
  return out;
}

function encodeAvi(width, height, frames, fps) {
  const frameSize = Math.ceil((width * 3) / 4) * 4 * height;
  const avih = Buffer.alloc(56);
  avih.writeUInt32LE(Math.round(1e6 / fps), 0);
  avih.writeUInt32LE(frameSize * fps, 4);
  avih.writeUInt32LE(0, 8);
  avih.writeUInt32LE(0, 12);
  avih.writeUInt32LE(frames.length, 16);
  avih.writeUInt32LE(0, 20);
  avih.writeUInt32LE(1, 24);
  avih.writeUInt32LE(frameSize, 28);
  avih.writeUInt32LE(width, 32);
  avih.writeUInt32LE(height, 36);
  const strh = Buffer.alloc(56);
  fourcc('vids').copy(strh, 0);
  fourcc('DIB ').copy(strh, 4);
  strh.writeUInt32LE(0, 8);
  strh.writeUInt32LE(1, 12);
  strh.writeUInt32LE(fps, 16);
  strh.writeUInt32LE(0, 20);
  strh.writeUInt32LE(frames.length, 24);
  strh.writeUInt32LE(frameSize, 28);
  strh.writeUInt32LE(0, 32);
  strh.writeUInt32LE(0, 36);
  strh.writeInt16LE(0, 40);
  strh.writeInt16LE(0, 42);
  strh.writeInt16LE(width, 44);
  strh.writeInt16LE(height, 46);
  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0);
  strf.writeInt32LE(width, 4);
  strf.writeInt32LE(height, 8);
  strf.writeUInt16LE(1, 12);
  strf.writeUInt16LE(24, 14);
  strf.writeUInt32LE(0, 16);
  strf.writeUInt32LE(frameSize, 20);
  const strl = Buffer.concat([
    fourcc('LIST'),
    Buffer.alloc(4),
    fourcc('strl'),
    aviChunk('strh', strh),
    aviChunk('strf', strf),
  ]);
  strl.writeUInt32LE(strl.length - 8, 4);
  const hdrlPayload = Buffer.concat([aviChunk('avih', avih), strl]);
  const hdrl = Buffer.concat([
    fourcc('LIST'),
    Buffer.alloc(4),
    fourcc('hdrl'),
    hdrlPayload,
  ]);
  hdrl.writeUInt32LE(hdrl.length - 8, 4);
  const moviPayload = Buffer.concat(
    frames.map((pixels) => aviChunk('00db', aviFrame(pixels, width, height))),
  );
  const movi = Buffer.concat([
    fourcc('LIST'),
    Buffer.alloc(4),
    fourcc('movi'),
    moviPayload,
  ]);
  movi.writeUInt32LE(movi.length - 8, 4);
  const body = Buffer.concat([fourcc('AVI '), hdrl, movi]);
  const riff = Buffer.concat([fourcc('RIFF'), Buffer.alloc(4), body]);
  riff.writeUInt32LE(riff.length - 8, 4);
  return riff;
}

function createImage(ctx, args) {
  const width = Math.max(16, Math.min(2048, Number(args.width) || 1024));
  const height = Math.max(16, Math.min(2048, Number(args.height) || 1024));
  const target = String(args.path || 'images/rustbucket.png');
  const file = ctx.inside(target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const pixels = frame(width, height, {
    color1: args.color1,
    color2: args.color2,
    accent: args.accent,
    style: args.style,
    text: args.text || args.prompt,
  });
  if (file.toLowerCase().endsWith('.svg')) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="g" x1="0" x2="1"><stop stop-color="${args.color1 || '#120b08'}"/><stop offset="1" stop-color="${args.color2 || '#ff7a1a'}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="50%" fill="${args.accent || '#ffd166'}" font-family="monospace" font-size="${Math.max(18, width / 12)}" text-anchor="middle">${String(args.text || args.prompt || 'Rustbucket').replace(/[<>&]/g, '')}</text></svg>`;
    fs.writeFileSync(file, svg);
  } else {
    fs.writeFileSync(file, encodePng(width, height, pixels));
  }
  ctx.recordArtifact(file);
  return `created image ${path.relative(ctx.workspace, file)} (${width}x${height})`;
}

function createChart(ctx, args) {
  const values = (Array.isArray(args.values) ? args.values : [1, 2, 3])
    .map(Number)
    .filter((value) => Number.isFinite(value));
  const width = Math.max(240, Math.min(2048, Number(args.width) || 960));
  const height = Math.max(180, Math.min(2048, Number(args.height) || 540));
  const target = String(args.path || 'images/chart.png');
  const file = ctx.inside(target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const pixels = frame(width, height, {
    color1: '#0d1117',
    color2: '#161b22',
    style: 'gradient',
  });
  const max = Math.max(1, ...values.map(Math.abs));
  const left = 40;
  const bottom = height - 36;
  const gap = 12;
  const barWidth = Math.max(
    4,
    (width - left - 24 - gap * Math.max(0, values.length - 1)) /
      Math.max(1, values.length),
  );
  const tint = color(args.accent, '#ff7a1a');
  values.forEach((value, i) => {
    const bar = Math.max(
      1,
      Math.round((Math.abs(value) / max) * (height - 100)),
    );
    const x = Math.round(left + i * (barWidth + gap));
    for (let y = bottom - bar; y < bottom; y++) {
      for (let dx = 0; dx < barWidth; dx++) {
        const index = (y * width + x + dx) * 4;
        pixels[index] = tint[0];
        pixels[index + 1] = tint[1];
        pixels[index + 2] = tint[2];
        pixels[index + 3] = 255;
      }
    }
  });
  drawText(
    pixels,
    width,
    height,
    String(args.title || 'RUSTBUCKET CHART'),
    3,
    [255, 255, 255],
  );
  fs.writeFileSync(file, encodePng(width, height, pixels));
  ctx.recordArtifact(file);
  return `created chart ${path.relative(ctx.workspace, file)} (${values.length} bars)`;
}

async function createVideo(ctx, args) {
  const seconds = Math.max(1, Math.min(30, Number(args.seconds) || 3));
  const fps = Math.max(1, Math.min(24, Number(args.fps) || 8));
  let width = Math.max(64, Math.min(1280, Number(args.width) || 320));
  let height = Math.max(64, Math.min(1280, Number(args.height) || 180));
  const total = Math.max(2, Math.min(240, Math.round(seconds * fps)));
  const budget = 24_000_000;
  if (width * height * total > budget) {
    const scale = Math.sqrt(budget / (width * height * total));
    width = Math.max(64, Math.floor(width * scale));
    height = Math.max(64, Math.floor(height * scale));
  }
  const frames = [];
  for (let i = 0; i < total; i++) {
    frames.push(
      frame(width, height, {
        color1: args.color1,
        color2: args.color2,
        accent: args.accent,
        style: args.style,
        text: args.text || args.prompt,
        phase: (i / total) * Math.PI * 2,
      }),
    );
  }
  let target = String(args.path || 'videos/rustbucket.mp4');
  if (!/\.(mp4|webm|gif)$/i.test(target)) target += '.mp4';
  const ffmpeg = await ctx.runShell('command -v ffmpeg');
  const available = ffmpeg.code === 0 && String(ffmpeg.stdout || '').trim();
  if (available && !target.toLowerCase().endsWith('.gif')) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rustbucket-video-'));
    try {
      for (let i = 0; i < frames.length; i++) {
        fs.writeFileSync(
          path.join(dir, `frame-${String(i).padStart(3, '0')}.png`),
          encodePng(width, height, frames[i]),
        );
      }
      const file = ctx.inside(target);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const codec = file.toLowerCase().endsWith('.webm')
        ? '-c:v libvpx-vp9 -b:v 0 -crf 32'
        : '-c:v libx264 -pix_fmt yuv420p -movflags +faststart';
      const result = await ctx.runShell(
        `ffmpeg -y -framerate ${fps} -i ${JSON.stringify(path.join(dir, 'frame-%03d.png'))} ${codec} ${JSON.stringify(file)}`,
      );
      if (result.code === 0) {
        ctx.recordArtifact(file);
        return `created video ${path.relative(ctx.workspace, file)} (${seconds}s, ${fps}fps, ${width}x${height})`;
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  const gif = target.replace(/\.(mp4|webm|avi)$/i, '.gif');
  const gifFile = ctx.inside(gif);
  fs.mkdirSync(path.dirname(gifFile), { recursive: true });
  fs.writeFileSync(
    gifFile,
    encodeGif(width, height, frames, Math.max(2, Math.round(100 / fps))),
  );
  ctx.recordArtifact(gifFile);
  if (target.toLowerCase().endsWith('.gif')) {
    return `wrote animated GIF ${path.relative(ctx.workspace, gifFile)} (${seconds}s, ${fps}fps)`;
  }
  const avi = target.replace(/\.(mp4|webm)$/i, '.avi');
  const aviFile = ctx.inside(avi);
  fs.mkdirSync(path.dirname(aviFile), { recursive: true });
  fs.writeFileSync(aviFile, encodeAvi(width, height, frames, fps));
  ctx.recordArtifact(aviFile);
  return `ffmpeg is unavailable or failed; wrote uncompressed AVI ${path.relative(ctx.workspace, aviFile)} and animated GIF preview ${path.relative(ctx.workspace, gifFile)} (${seconds}s, ${fps}fps). Install a working ffmpeg for MP4/WebM output.`;
}

function createToolkit(ctx) {
  const tools = [];
  const handlers = new Map();
  const add = (name, description, properties = {}, required = []) => {
    tools.push({
      name,
      description,
      parameters: { type: 'OBJECT', properties, required },
    });
  };
  const handle = (name, fn) => handlers.set(name, fn);
  add(
    'create_image',
    'Create a real PNG or SVG image from a prompt/style. Use this for pictures, diagrams, icons, and visual mockups.',
    {
      path: { type: 'STRING' },
      prompt: { type: 'STRING' },
      text: { type: 'STRING' },
      width: { type: 'NUMBER' },
      height: { type: 'NUMBER' },
      style: {
        type: 'STRING',
        enum: ['gradient', 'rings', 'checker', 'bars', 'plasma'],
      },
      color1: { type: 'STRING' },
      color2: { type: 'STRING' },
      accent: { type: 'STRING' },
    },
    ['path'],
  );
  handle('create_image', (args) => createImage(ctx, args));
  add(
    'create_chart',
    'Create a PNG bar chart from numeric values.',
    {
      path: { type: 'STRING' },
      values: { type: 'ARRAY', items: { type: 'NUMBER' } },
      title: { type: 'STRING' },
      accent: { type: 'STRING' },
      width: { type: 'NUMBER' },
      height: { type: 'NUMBER' },
    },
    ['path', 'values'],
  );
  handle('create_chart', (args) => createChart(ctx, args));
  add(
    'create_video',
    'Create an MP4/WebM when ffmpeg is available, otherwise an uncompressed AVI plus an animated GIF preview. Use for animations, demos, and motion graphics.',
    {
      path: { type: 'STRING' },
      prompt: { type: 'STRING' },
      text: { type: 'STRING' },
      seconds: { type: 'NUMBER' },
      fps: { type: 'NUMBER' },
      width: { type: 'NUMBER' },
      height: { type: 'NUMBER' },
      style: {
        type: 'STRING',
        enum: ['gradient', 'rings', 'checker', 'bars', 'plasma'],
      },
      color1: { type: 'STRING' },
      color2: { type: 'STRING' },
      accent: { type: 'STRING' },
    },
    ['path'],
  );
  handle('create_video', (args) => createVideo(ctx, args));
  return {
    tools,
    has: (name) => handlers.has(name),
    execute: async (name, args) => {
      const handler = handlers.get(name);
      if (!handler) throw new Error(`unknown media tool: ${name}`);
      return handler(args && typeof args === 'object' ? args : {});
    },
  };
}

module.exports = { createToolkit, encodePng, encodeGif, encodeAvi, frame };
