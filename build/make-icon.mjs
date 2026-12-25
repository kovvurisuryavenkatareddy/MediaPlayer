// Draws build/icon.png with no dependencies. Run: node build/make-icon.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const N = 512;
const box = (x, y, cx, cy, hw, hh, r) => {
  const dx = Math.abs(x - cx) - hw + r, dy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
const segment = (x, y, ax, ay, bx, by) => {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};
const tri = [[190, 130], [190, 320], [354, 225]];
const triangle = (x, y) => {
  let inside = true, d = Infinity;
  tri.forEach(([ax, ay], i) => {
    const [bx, by] = tri[(i + 1) % 3];
    d = Math.min(d, segment(x, y, ax, ay, bx, by));
    if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0) inside = false;
  });
  return (inside ? -d : d) - 14;
};
const amber = [255, 176, 58];
const layers = [
  [(x, y) => box(x, y, 256, 256, 240, 240, 104), [27, 30, 34]],
  [triangle, amber],
  [(x, y) => box(x, y, 256, 400, 149, 13, 13), [74, 80, 88]],
  [(x, y) => box(x, y, 185, 400, 78, 13, 13), amber],
  [(x, y) => Math.hypot(x - 250, y - 400) - 27, [255, 255, 255]],
];
const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  let c = [0, 0, 0], alpha = 0;
  for (const [shape, colour] of layers) {
    const a = Math.max(0, Math.min(1, 0.5 - shape(x + 0.5, y + 0.5)));
    if (alpha === 0) c = colour; else c = c.map((v, i) => v + (colour[i] - v) * a);
    alpha = Math.max(alpha, a);
  }
  raw.set([...c.map(Math.round), Math.round(alpha * 255)], y * (N * 4 + 1) + 1 + x * 4);
}
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const head = Buffer.alloc(13);
head.writeUInt32BE(N, 0); head.writeUInt32BE(N, 4); head.set([8, 6, 0, 0, 0], 8);
writeFileSync(join(import.meta.dirname, 'icon.png'), Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
