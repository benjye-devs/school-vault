/**
 * Generate the ClassVault icon set without any native image dependency.
 *
 * The mark is a gold graduation cap inside a navy rounded square, with a thin
 * inner ring that echoes a vault door. Shapes are rasterised with 4x4
 * supersampling and written as PNG/ICO by a tiny built-in encoder.
 *
 * Usage: node scripts/generate-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const NAVY = [22, 35, 61, 255];
const NAVY_EDGE = [15, 24, 43, 255];
const GOLD = [224, 182, 74, 255];
const GOLD_DARK = [186, 139, 42, 255];
const GOLD_LIGHT = [245, 213, 132, 255];

/* -------------------------------------------------------------------------- */
/* Geometry                                                                    */
/* -------------------------------------------------------------------------- */

function inRoundedRect(x, y, x0, y0, x1, y1, radius) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const r = Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2);
  const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : x;
  const cy = y < y0 + r ? y0 + r : y > y1 - r ? y1 - r : y;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function inCircle(x, y, cx, cy, radius) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function inPolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    const intersects =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToSegmentSquared(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  let t = lengthSquared === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return (px - x) * (px - x) + (py - y) * (py - y);
}

/* -------------------------------------------------------------------------- */
/* Artwork                                                                     */
/* -------------------------------------------------------------------------- */

function blend(base, colour, alpha = 1) {
  return [
    Math.round(colour[0] * alpha + base[0] * (1 - alpha)),
    Math.round(colour[1] * alpha + base[1] * (1 - alpha)),
    Math.round(colour[2] * alpha + base[2] * (1 - alpha)),
    Math.round(colour[3] * alpha + base[3] * (1 - alpha)),
  ];
}

/**
 * @param {number} u horizontal position, 0..1
 * @param {number} v vertical position, 0..1
 * @param {{ fullBleed?: boolean, scale?: number }} options
 */
function sample(u, v, options) {
  const fullBleed = options.fullBleed ?? false;
  const scale = options.scale ?? 1;

  if (!fullBleed && !inRoundedRect(u, v, 0, 0, 1, 1, 0.225)) {
    return [0, 0, 0, 0];
  }

  let colour = NAVY;

  // A hairline vault-door ring inset from the edge.
  const ringInset = fullBleed ? 0.095 : 0.075;
  const ringStroke = fullBleed ? 0.014 : 0.012;
  const ringRadius = fullBleed ? 0.16 : 0.17;
  const ringOuter = inRoundedRect(
    u,
    v,
    ringInset,
    ringInset,
    1 - ringInset,
    1 - ringInset,
    ringRadius,
  );
  const ringInner = inRoundedRect(
    u,
    v,
    ringInset + ringStroke,
    ringInset + ringStroke,
    1 - ringInset - ringStroke,
    1 - ringInset - ringStroke,
    ringRadius - ringStroke,
  );
  if (ringOuter && !ringInner) colour = blend(colour, GOLD, 0.32);

  // Map the mark into the safe area for maskable/apple icons.
  const su = 0.5 + (u - 0.5) / scale;
  const sv = 0.5 + (v - 0.5) / scale;

  // Mortarboard top.
  if (
    inPolygon(su, sv, [
      [0.5, 0.205],
      [0.835, 0.35],
      [0.5, 0.5],
      [0.165, 0.35],
    ])
  ) {
    colour = GOLD;
  }

  // The cap's crown.
  if (inRoundedRect(su, sv, 0.355, 0.435, 0.645, 0.625, 0.03)) {
    colour = GOLD_DARK;
  }

  // Centre button.
  if (inCircle(su, sv, 0.5, 0.35, 0.036)) colour = NAVY_EDGE;

  // Tassel cord and knot.
  if (distanceToSegmentSquared(su, sv, 0.835, 0.35, 0.835, 0.545) <= 0.012 * 0.012) {
    colour = GOLD;
  }
  if (inCircle(su, sv, 0.835, 0.565, 0.03)) colour = GOLD_LIGHT;

  return colour;
}

/** Rasterise the icon to straight (non-premultiplied) RGBA bytes. */
function render(size, options = {}) {
  const samples = 4;
  const rgba = Buffer.alloc(size * size * 4);
  const denominator = samples * samples;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const colour = sample(
            (x + (sx + 0.5) / samples) / size,
            (y + (sy + 0.5) / samples) / size,
            options,
          );
          const alpha = colour[3];
          r += colour[0] * alpha;
          g += colour[1] * alpha;
          b += colour[2] * alpha;
          a += alpha;
        }
      }

      const offset = (y * size + x) * 4;
      if (a === 0) {
        rgba[offset] = 0;
        rgba[offset + 1] = 0;
        rgba[offset + 2] = 0;
        rgba[offset + 3] = 0;
      } else {
        rgba[offset] = Math.round(r / a);
        rgba[offset + 1] = Math.round(g / a);
        rgba[offset + 2] = Math.round(b / a);
        rgba[offset + 3] = Math.round(a / denominator);
      }
    }
  }

  return rgba;
}

/* -------------------------------------------------------------------------- */
/* PNG + ICO encoding                                                          */
/* -------------------------------------------------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuffer, data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, checksum]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlacing

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  let offset = 6 + images.length * 16;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });

  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

function png(size, options) {
  return encodePng(size, render(size, options));
}

/* -------------------------------------------------------------------------- */
/* Outputs                                                                     */
/* -------------------------------------------------------------------------- */

function write(relativePath, bytes) {
  const target = path.join(ROOT, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, bytes);
  console.log(`wrote ${relativePath} (${bytes.length} bytes)`);
}

write('public/icon-192x192.png', png(192));
write('public/icon-512x512.png', png(512));
write('public/icon-maskable-512x512.png', png(512, { fullBleed: true, scale: 0.72 }));

// iOS applies its own mask, so this one is full-bleed.
write('src/app/apple-icon.png', png(180, { fullBleed: true, scale: 0.82 }));

const faviconSizes = [16, 32, 48];
write(
  'src/app/favicon.ico',
  encodeIco(faviconSizes.map((size) => ({ size, png: png(size) }))),
);
