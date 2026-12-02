import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const src = path.resolve('public/logo.png');
const outDir = path.resolve('public');

async function writePng(size, name) {
  const buf = await sharp(src)
    .resize(size, size, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    })
    .png()
    .toBuffer();
  fs.writeFileSync(path.join(outDir, name), buf);
  console.log(`wrote ${name} (${buf.length} bytes)`);
  return buf;
}

function createIco(pngSized) {
  const count = pngSized.length;
  const headerSize = 6;
  const entrySize = 16;
  let offset = headerSize + entrySize * count;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const entries = [];
  const images = [];

  for (const { size, buffer } of pngSized) {
    const entry = Buffer.alloc(entrySize);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    images.push(buffer);
    offset += buffer.length;
  }

  return Buffer.concat([header, ...entries, ...images]);
}

const sizes = [
  [16, 'favicon-16x16.png'],
  [32, 'favicon-32x32.png'],
  [48, 'favicon-48x48.png'],
  [180, 'apple-touch-icon.png'],
  [192, 'android-chrome-192x192.png'],
  [512, 'android-chrome-512x512.png'],
];

const buffers = {};
for (const [size, name] of sizes) {
  buffers[size] = await writePng(size, name);
}

const ico = createIco([
  { size: 16, buffer: buffers[16] },
  { size: 32, buffer: buffers[32] },
  { size: 48, buffer: buffers[48] },
]);
fs.writeFileSync(path.join(outDir, 'favicon.ico'), ico);
console.log(`wrote favicon.ico (${ico.length} bytes)`);
