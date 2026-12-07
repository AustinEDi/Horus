// Privacy for saved pictures. Faces are pixelated before an image is ever kept, and vehicle number plates are covered
// by default too. Regions are normalised {x, y, w, h} in 0..1 of the picture.

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const VEHICLES = new Set(['car', 'truck', 'bus', 'motorcycle']);

function pad(b, f) {
  const x0 = clamp01(b.x - b.w * f), y0 = clamp01(b.y - b.h * f);
  const x1 = clamp01(b.x + b.w * (1 + f)), y1 = clamp01(b.y + b.h * (1 + f));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
const fromArr = (a) => ({ x: a[0], y: a[1], w: a[2], h: a[3] });

/**
 * What to cover in a picture, given the scene frame saved with it.
 * - a person with a found face: the face, padded a quarter on each side
 * - a person with no face found (no face model, turned away, too small): the head area, the top fifth of the body
 * - a vehicle: a band across the lower middle, where plates are
 * policy: { faces: true, plates: true }. Returns [{ kind: 'face' | 'head' | 'plate', x, y, w, h }].
 */
export function redactionRegions(frame, { faces = true, plates = true } = {}) {
  const out = [];
  if (faces) {
    for (const p of frame.people ?? []) {
      if (p.face_box) out.push({ kind: 'face', ...pad(fromArr(p.face_box), 0.25) });
      else {
        const b = fromArr(p.box);
        out.push({ kind: 'head', ...pad({ x: b.x + b.w * 0.15, y: b.y, w: b.w * 0.7, h: b.h * 0.2 }, 0.1) });
      }
    }
  }
  if (plates) {
    for (const o of frame.objects ?? []) {
      if (!VEHICLES.has(o.label)) continue;
      const b = fromArr(o.box);
      out.push({ kind: 'plate', x: b.x + b.w * 0.15, y: b.y + b.h * 0.6, w: b.w * 0.7, h: b.h * 0.4 });
    }
  }
  return out.filter((r) => r.w > 0 && r.h > 0);
}

/**
 * Pixelates a region of RGBA pixel data in place: each block becomes its average colour. Blocks are about a sixth of
 * the region's shorter side, so nothing in it stays recognisable. rect is in pixels.
 */
export function pixelateRect(data, width, height, rect, blocks = 6) {
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.w)), y1 = Math.min(height, Math.ceil(rect.y + rect.h));
  if (x1 <= x0 || y1 <= y0) return;
  const size = Math.max(4, Math.floor(Math.min(x1 - x0, y1 - y0) / blocks));
  for (let by = y0; by < y1; by += size) {
    for (let bx = x0; bx < x1; bx += size) {
      const ex = Math.min(bx + size, x1), ey = Math.min(by + size, y1);
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
        const i = (y * width + x) * 4;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
      }
      r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
        const i = (y * width + x) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b;
      }
    }
  }
}

/** Applies every region to a picture. */
export function redactImageData(imageData, regions) {
  const { data, width, height } = imageData;
  for (const r of regions) pixelateRect(data, width, height, { x: r.x * width, y: r.y * height, w: r.w * width, h: r.h * height });
  return regions.length;
}
