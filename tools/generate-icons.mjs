#!/usr/bin/env node
/**
 * 生成本地图标：锁 + 播放三角，深色背景。不使用任何商标素材。
 */
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web/icons");
mkdirSync(outDir, { recursive: true });

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    rgba.copy(raw, row + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks = [chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))];
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks]);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0, 0);
  return Buffer.concat([len, td, crc]);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mix(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t), lerp(c1[3], c2[3], t)];
}

function setPx(buf, size, x, y, color, alpha = 1) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const i = (y * size + x) * 4;
  const a = color[3] * alpha;
  const ia = 1 - a;
  buf[i] = Math.round(buf[i] * ia + color[0] * 255 * a);
  buf[i + 1] = Math.round(buf[i + 1] * ia + color[1] * 255 * a);
  buf[i + 2] = Math.round(buf[i + 2] * ia + color[2] * 255 * a);
  buf[i + 3] = Math.min(255, Math.round(buf[i + 3] * ia + 255 * a + buf[i + 3] * (1 - ia) * 0 /* keep */));
  // 使用标准 over：
  const srcA = a;
  const dstA = buf[i + 3] / 255;
  // 上面已经破坏了 alpha，改为直接覆盖更稳，在超采样阶段先透明初始化再画。
  void dstA;
  void srcA;
}

function createCanvas(size) {
  return { size, data: Buffer.alloc(size * size * 4) };
}

function over(buf, size, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
  const i = (y * size + x) * 4;
  const dr = buf[i] / 255;
  const dg = buf[i + 1] / 255;
  const db = buf[i + 2] / 255;
  const da = buf[i + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  buf[i] = Math.round(((r * a + dr * da * (1 - a)) / outA) * 255);
  buf[i + 1] = Math.round(((g * a + dg * da * (1 - a)) / outA) * 255);
  buf[i + 2] = Math.round(((b * a + db * da * (1 - a)) / outA) * 255);
  buf[i + 3] = Math.round(outA * 255);
}

function fillRect(c, x0, y0, x1, y1, color) {
  const minX = Math.max(0, Math.floor(x0));
  const minY = Math.max(0, Math.floor(y0));
  const maxX = Math.min(c.size - 1, Math.ceil(x1));
  const maxY = Math.min(c.size - 1, Math.ceil(y1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      over(c.data, c.size, x, y, color[0], color[1], color[2], color[3]);
    }
  }
}

function roundedRectCoverage(px, py, x, y, w, h, r) {
  const cx = Math.min(Math.max(px, x + r), x + w - r);
  const cy = Math.min(Math.max(py, y + r), y + h - r);
  // 若在中心矩形内
  if (px >= x + r && px <= x + w - r && py >= y && py <= y + h) return 1;
  if (py >= y + r && py <= y + h - r && px >= x && px <= x + w) return 1;
  const dx = px - cx;
  const dy = py - cy;
  const dist = Math.hypot(dx, dy);
  const aa = 0.65;
  if (dist <= r - aa) return 1;
  if (dist >= r + aa) return 0;
  return 1 - (dist - (r - aa)) / (2 * aa);
}

function fillRoundRect(c, x, y, w, h, r, color) {
  const minX = Math.max(0, Math.floor(x) - 1);
  const minY = Math.max(0, Math.floor(y) - 1);
  const maxX = Math.min(c.size - 1, Math.ceil(x + w) + 1);
  const maxY = Math.min(c.size - 1, Math.ceil(y + h) + 1);
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const cov = roundedRectCoverage(px + 0.5, py + 0.5, x, y, w, h, r);
      if (cov > 0) over(c.data, c.size, px, py, color[0], color[1], color[2], color[3] * cov);
    }
  }
}

function fillCircle(c, cx, cy, radius, color) {
  const minX = Math.max(0, Math.floor(cx - radius - 1));
  const minY = Math.max(0, Math.floor(cy - radius - 1));
  const maxX = Math.min(c.size - 1, Math.ceil(cx + radius + 1));
  const maxY = Math.min(c.size - 1, Math.ceil(cy + radius + 1));
  const aa = 0.65;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      let cov = 0;
      if (d <= radius - aa) cov = 1;
      else if (d < radius + aa) cov = 1 - (d - (radius - aa)) / (2 * aa);
      if (cov > 0) over(c.data, c.size, x, y, color[0], color[1], color[2], color[3] * cov);
    }
  }
}

function strokeArc(c, cx, cy, radius, width, start, end, color) {
  const outer = radius + width / 2;
  const inner = radius - width / 2;
  const minX = Math.max(0, Math.floor(cx - outer - 1));
  const minY = Math.max(0, Math.floor(cy - outer - 1));
  const maxX = Math.min(c.size - 1, Math.ceil(cx + outer + 1));
  const maxY = Math.min(c.size - 1, Math.ceil(cy + outer + 1));
  const aa = 0.7;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      let ang = Math.atan2(dy, dx);
      // atan2: -PI..PI, 我们用从 PI 到 0 的上半圆（左到右）
      if (ang < start || ang > end) continue;
      let cov = 0;
      if (d >= inner + aa && d <= outer - aa) cov = 1;
      else if (d > inner - aa && d < inner + aa) cov = (d - (inner - aa)) / (2 * aa);
      else if (d > outer - aa && d < outer + aa) cov = 1 - (d - (outer - aa)) / (2 * aa);
      if (cov > 0) over(c.data, c.size, x, y, color[0], color[1], color[2], color[3] * cov);
    }
  }
}

function fillPoly(c, points, color) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.max(0, Math.floor(Math.min(...xs)) - 1);
  const minY = Math.max(0, Math.floor(Math.min(...ys)) - 1);
  const maxX = Math.min(c.size - 1, Math.ceil(Math.max(...xs)) + 1);
  const maxY = Math.min(c.size - 1, Math.ceil(Math.max(...ys)) + 1);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const cov = windingCover(x + 0.5, y + 0.5, points);
      if (cov > 0) over(c.data, c.size, x, y, color[0], color[1], color[2], color[3] * Math.min(1, cov));
    }
  }
}

function windingCover(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  if (inside) return 1;
  // 边沿抗锯齿：到最近边的距离
  let dist = 9;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    dist = Math.min(dist, distToSeg(px, py, pts[j][0], pts[j][1], pts[i][0], pts[i][1]));
  }
  if (dist >= 0.7) return 0;
  return 1 - dist / 0.7;
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1, vy = y2 - y1;
  const wx = px - x1, wy = py - y1;
  const l2 = vx * vx + vy * vy || 1;
  let t = (wx * vx + wy * vy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function downsample(src, destSize) {
  const factor = src.size / destSize;
  const out = Buffer.alloc(destSize * destSize * 4);
  for (let y = 0; y < destSize; y++) {
    for (let x = 0; x < destSize; x++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      const x0 = Math.floor(x * factor);
      const y0 = Math.floor(y * factor);
      const x1 = Math.floor((x + 1) * factor);
      const y1 = Math.floor((y + 1) * factor);
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * src.size + sx) * 4;
          const aa = src.data[i + 3] / 255;
          r += (src.data[i] / 255) * aa;
          g += (src.data[i + 1] / 255) * aa;
          b += (src.data[i + 2] / 255) * aa;
          a += aa;
          n += 1;
        }
      }
      const j = (y * destSize + x) * 4;
      if (a > 0) {
        out[j] = Math.round((r / a) * 255);
        out[j + 1] = Math.round((g / a) * 255);
        out[j + 2] = Math.round((b / a) * 255);
        out[j + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return out;
}

function drawIcon(destSize) {
  const scale = 4;
  const s = destSize * scale;
  const c = createCanvas(s);
  const bg = [0.043, 0.047, 0.063, 1];
  const gold = [0.831, 0.69, 0.478, 1];
  const goldBright = [0.93, 0.84, 0.66, 1];
  const well = [0.055, 0.06, 0.078, 1];

  // 背景
  fillRect(c, 0, 0, s, s, bg);
  // 轻微中心光
  fillCircle(c, s * 0.5, s * 0.46, s * 0.42, [0.15, 0.13, 0.1, 0.28]);

  // 锁的几何（居中，为 maskable 留边）
  const cx = s * 0.5;
  const bodyW = s * 0.46;
  const bodyH = s * 0.34;
  const bodyX = cx - bodyW / 2;
  const bodyY = s * 0.46;
  const radius = bodyH * 0.22;
  const shackleR = bodyW * 0.28;
  const shackleCy = bodyY + 4;
  const strokeW = Math.max(s * 0.055, 8);

  strokeArc(c, cx, shackleCy, shackleR, strokeW, -Math.PI, 0, gold);
  // 锁梁两端垂直短柱
  const leftX = cx - shackleR;
  const rightX = cx + shackleR;
  fillRoundRect(c, leftX - strokeW / 2, shackleCy - 2, strokeW, bodyY + 8 - (shackleCy - 2), strokeW / 2, gold);
  fillRoundRect(c, rightX - strokeW / 2, shackleCy - 2, strokeW, bodyY + 8 - (shackleCy - 2), strokeW / 2, gold);

  fillRoundRect(c, bodyX, bodyY, bodyW, bodyH, radius, gold);
  // 内凹，放置播放键
  const inset = s * 0.028;
  fillRoundRect(
    c,
    bodyX + inset,
    bodyY + inset,
    bodyW - inset * 2,
    bodyH - inset * 2,
    Math.max(6, radius - 4),
    well
  );

  const triH = bodyH * 0.46;
  const triW = triH * 0.86;
  const tx = cx - triW * 0.28;
  const ty = bodyY + bodyH / 2;
  fillPoly(
    c,
    [
      [tx, ty - triH / 2],
      [tx, ty + triH / 2],
      [tx + triW, ty],
    ],
    goldBright
  );

  const rgba = downsample(c, destSize);
  return encodePng(destSize, destSize, rgba);
}

for (const size of [32, 180, 192, 512]) {
  const name =
    size === 32 ? "favicon-32.png" : size === 180 ? "icon-180.png" : size === 192 ? "icon-192.png" : "icon-512.png";
  const file = path.join(outDir, name);
  writeFileSync(file, drawIcon(size));
  console.log("wrote", file);
}

void setPx;
void mix;
