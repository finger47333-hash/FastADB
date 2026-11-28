const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const SIZE = 256;
const pixels = Buffer.alloc(SIZE * SIZE * 4);

function insideRoundedRect(x, y, left, top, right, bottom, radius) {
  const cx = Math.max(left + radius, Math.min(x + 0.5, right - radius));
  const cy = Math.max(top + radius, Math.min(y + 0.5, bottom - radius));
  const dx = x + 0.5 - cx;
  const dy = y + 0.5 - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function paintRoundedRect(left, top, right, bottom, radius, color) {
  for (let y = Math.max(0, top - radius); y < Math.min(SIZE, bottom + radius); y += 1) {
    for (let x = Math.max(0, left - radius); x < Math.min(SIZE, right + radius); x += 1) {
      if (!insideRoundedRect(x, y, left, top, right, bottom, radius)) continue;
      const offset = (y * SIZE + x) * 4;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = color[3];
    }
  }
}

function paintRect(left, top, right, bottom, color) {
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const offset = (y * SIZE + x) * 4;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = color[3];
    }
  }
}

function paintCircle(cx, cy, radius, color) {
  for (let y = cy - radius; y <= cy + radius; y += 1) {
    for (let x = cx - radius; x <= cx + radius; x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > radius ** 2) continue;
      const offset = (y * SIZE + x) * 4;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = color[3];
    }
  }
}

function paintLine(x1, y1, x2, y2, width, color) {
  const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
  for (let step = 0; step <= steps; step += 1) {
    const t = steps === 0 ? 0 : step / steps;
    paintCircle(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t), width / 2, color);
  }
}

paintRoundedRect(15, 15, 241, 241, 57, [12, 19, 35, 255]);
paintRoundedRect(65, 31, 190, 224, 28, [244, 248, 255, 255]);
paintRoundedRect(76, 53, 179, 195, 16, [21, 34, 56, 255]);
paintRect(104, 82, 152, 89, [97, 227, 208, 255]);
paintRect(104, 106, 143, 113, [97, 227, 208, 255]);
paintRect(104, 130, 152, 137, [97, 227, 208, 255]);
paintCircle(127, 209, 5, [125, 145, 173, 255]);
paintLine(188, 86, 208, 106, 8, [97, 227, 208, 255]);
paintLine(208, 106, 188, 126, 8, [97, 227, 208, 255]);

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function createPng() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const rows = [];
  for (let y = 0; y < SIZE; y += 1) {
    rows.push(Buffer.from([0]));
    rows.push(pixels.subarray(y * SIZE * 4, (y + 1) * SIZE * 4));
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function createIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry[0] = 0;
  entry[1] = 0;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

const outputPath = path.join(__dirname, "..", "assets", "fastadb.ico");
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, createIco(createPng()));
console.log(`Generated ${path.relative(process.cwd(), outputPath)}`);
