// Geometry for the large camera view and the zoom insets. Everything here is pure maths.
// Boxes are normalised [x, y, w, h] in 0..1 of the camera frame; rects are pixels {x, y, w, h}.

// Where the video lands inside the stage (letterboxed, like object-fit: contain).
export function fitRect(vw, vh, sw, sh) {
  if (!vw || !vh || !sw || !sh) return { x: 0, y: 0, w: sw || 0, h: sh || 0, scale: 1 };
  const scale = Math.min(sw / vw, sh / vh);
  const w = vw * scale, h = vh * scale;
  return { x: (sw - w) / 2, y: (sh - h) / 2, w, h, scale };
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Stage pixels -> normalised point in the frame (clamped).
export function toNorm(px, py, fit) {
  return [clamp01((px - fit.x) / fit.w), clamp01((py - fit.y) / fit.h)];
}

// Two dragged corners -> normalised box. Returns null if it is too small to be deliberate.
export function normBox(a, b, minSize = 0.03) {
  const x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]);
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
  const w = x1 - x0, h = y1 - y0;
  if (w < minSize || h < minSize) return null;
  return [x0, y0, w, h];
}

export function boxToRect(box, fit) {
  return { x: fit.x + box[0] * fit.w, y: fit.y + box[1] * fit.h, w: box[2] * fit.w, h: box[3] * fit.h };
}

// Grow the box to the inset's shape (so the crop is not stretched), centred on the box, kept inside the frame.
export function cropForInset(box, insetW, insetH, vw, vh) {
  const aspect = insetW / insetH;
  let w = box[2] * vw, h = box[3] * vh;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  w = Math.min(w, vw); h = Math.min(h, vh);
  if (w / h > aspect) w = h * aspect; else h = w / aspect;
  const cx = (box[0] + box[2] / 2) * vw, cy = (box[1] + box[3] / 2) * vh;
  const x = Math.min(vw - w, Math.max(0, cx - w / 2));
  const y = Math.min(vh - h, Math.max(0, cy - h / 2));
  return { x, y, w, h };
}

// How much bigger the picture is in the inset than in the camera view (in the same units).
export function effectiveZoom(crop, insetW) {
  return crop.w > 0 ? insetW / crop.w : 1;
}

// Insets stack down the right edge, below the status row.
export function placeInsets(count, stageW, insetW, insetH, { margin = 12, top = 52, gap = 10 } = {}) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({ x: stageW - insetW - margin, y: top + i * (insetH + gap), w: insetW, h: insetH });
  }
  return out;
}

export function nearestPoint(rect, px, py) {
  return [Math.min(rect.x + rect.w, Math.max(rect.x, px)), Math.min(rect.y + rect.h, Math.max(rect.y, py))];
}

// Straight connector between the region box and its inset, from the nearest edge points.
export function connector(boxRect, insetRect) {
  const bc = [boxRect.x + boxRect.w / 2, boxRect.y + boxRect.h / 2];
  const ic = [insetRect.x + insetRect.w / 2, insetRect.y + insetRect.h / 2];
  return { from: nearestPoint(boxRect, ic[0], ic[1]), to: nearestPoint(insetRect, bc[0], bc[1]) };
}

// Keeps zoom regions and their insets. Ids are never reused.
export class InsetManager {
  constructor({ max = 3 } = {}) {
    this.max = max;
    this.items = [];
    this.counter = 0;
  }

  add(box) {
    if (this.items.length >= this.max) return null;
    this.counter += 1;
    const item = { id: `region_${this.counter}`, box };
    this.items.push(item);
    return item;
  }

  remove(id) {
    const n = this.items.length;
    this.items = this.items.filter((i) => i.id !== id);
    return this.items.length !== n;
  }

  clear() { this.items = []; }
  list() { return this.items.slice(); }
}
