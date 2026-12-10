// Generates the PWA icons as real PNGs: node apps/web/scripts/make-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "../public/icons");
mkdirSync(out, { recursive: true });

const BG = [7, 8, 12];
const A = [139, 123, 255];
const B = [94, 224, 193];
const INK = [11, 11, 18];

function crc32(buf) {
  let crc = ~0;
  for (const byte of buf) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, pixel) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 3x3 supersampling for smooth edges.
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const c = pixel((x + (sx + 0.5) / 3) / size, (y + (sy + 0.5) / 3) / size);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const o = y * stride + 1 + x * 4;
      raw[o] = Math.round(r / 9);
      raw[o + 1] = Math.round(g / 9);
      raw[o + 2] = Math.round(b / 9);
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const mix = (c1, c2, t) => c1.map((v, i) => v + (c2[i] - v) * t);

/** `scale` shrinks the artwork toward the centre (maskable icons need a safe zone). */
function artwork(scale, rounded) {
  return (u, v) => {
    const x = (u - 0.5) / scale + 0.5;
    const y = (v - 0.5) / scale + 0.5;
    if (rounded) {
      const r = 0.22;
      const cx = Math.min(Math.max(x, 0.06 + r), 0.94 - r);
      const cy = Math.min(Math.max(y, 0.06 + r), 0.94 - r);
      if (Math.hypot(x - cx, y - cy) > r) return BG;
    }
    const w = 0.045;
    const onGlyph =
      segDist(x, y, 0.32, 0.32, 0.66, 0.66) < w ||
      segDist(x, y, 0.66, 0.36, 0.66, 0.66) < w ||
      segDist(x, y, 0.36, 0.66, 0.66, 0.66) < w;
    return onGlyph ? INK : mix(A, B, (x + y) / 2);
  };
}

const files = [
  ["icon-192.png", 192, artwork(1, true)],
  ["icon-512.png", 512, artwork(1, true)],
  // Full-bleed gradient with the glyph inside the central safe zone.
  ["maskable-512.png", 512, artwork(0.62, false)],
  ["apple-touch-icon.png", 180, artwork(1, false)],
];
for (const [name, size, pixel] of files) writeFileSync(join(out, name), png(size, pixel));
