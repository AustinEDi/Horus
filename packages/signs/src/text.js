// Turning raw OCR output into clean lines of text with boxes in the camera frame (0..1).

const printable = /[^\p{L}\p{N}\p{P}\p{S}\p{Zs}]/gu;

export function cleanText(t) {
  return String(t ?? '').replace(printable, ' ').replace(/\s+/g, ' ').trim();
}

/** OCR noise tends to be mostly symbols. Keep text that is at least half letters and digits and has some of each kind of substance. */
export function looksLikeText(t, minChars = 2) {
  const s = cleanText(t);
  if (s.length < minChars) return false;
  const alnum = [...s].filter((c) => /[\p{L}\p{N}]/u.test(c)).length;
  return alnum >= minChars && alnum / s.length >= 0.5;
}

/**
 * Lines from a Tesseract.js result, whatever shape it comes in: data.lines, data.blocks > paragraphs > lines,
 * or only data.words. Boxes are in pixels of the image that was read; confidence is 0..1.
 */
export function linesFromTesseract(data) {
  let lines = Array.isArray(data?.lines) && data.lines.length ? data.lines : null;
  if (!lines && Array.isArray(data?.blocks)) {
    lines = data.blocks.flatMap((b) => (b.paragraphs ?? []).flatMap((p) => p.lines ?? []));
  }
  if (!lines || !lines.length) lines = Array.isArray(data?.words) ? data.words : [];
  return lines
    .map((l) => {
      const b = l.bbox ?? {};
      const w = (b.x1 ?? 0) - (b.x0 ?? 0);
      const h = (b.y1 ?? 0) - (b.y0 ?? 0);
      return { text: cleanText(l.text), confidence: Math.max(0, Math.min(1, (l.confidence ?? 0) / 100)), box: { x: b.x0 ?? 0, y: b.y0 ?? 0, w, h } };
    })
    .filter((l) => l.box.w > 0 && l.box.h > 0);
}

export function filterLines(lines, { minConfidence = 0.6, minChars = 2 } = {}) {
  return lines.filter((l) => l.confidence >= minConfidence && looksLikeText(l.text, minChars));
}

/**
 * Pixel boxes inside the canvas that was read -> normalised boxes in the full camera frame.
 * crop: the part of the frame that was drawn on the canvas, in normalised units { x, y, w, h }.
 */
export function toFrameBoxes(lines, canvasW, canvasH, crop = { x: 0, y: 0, w: 1, h: 1 }) {
  return lines.map((l) => {
    const x = crop.x + (l.box.x / canvasW) * crop.w;
    const y = crop.y + (l.box.y / canvasH) * crop.h;
    const w = (l.box.w / canvasW) * crop.w;
    const h = (l.box.h / canvasH) * crop.h;
    const x0 = Math.max(0, Math.min(1, x)), y0 = Math.max(0, Math.min(1, y));
    const x1 = Math.max(0, Math.min(1, x + w)), y1 = Math.max(0, Math.min(1, y + h));
    return { ...l, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  }).filter((l) => l.box.w > 0 && l.box.h > 0);
}

/** Drops lines whose centre is inside any of the given boxes (people, vehicles: names, clothing, number plates). */
export function dropInside(lines, boxes, margin = 0.01) {
  return lines.filter((l) => {
    const cx = l.box.x + l.box.w / 2, cy = l.box.y + l.box.h / 2;
    return !boxes.some((b) => cx >= b.x - margin && cx <= b.x + b.w + margin && cy >= b.y - margin && cy <= b.y + b.h + margin);
  });
}

/** The same text read twice in the same place (for example by two overlapping zoom regions) counts once; the surer read stays. */
export function dedupeReads(reads) {
  const out = [];
  for (const r of reads) {
    const i = out.findIndex((o) => o.text.toLowerCase() === r.text.toLowerCase() && overlap(o.box, r.box) > 0.5);
    if (i === -1) out.push(r);
    else if (r.confidence > out[i].confidence) out[i] = r;
  }
  return out;
}

function overlap(a, b) {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  return inter / (a.w * a.h + b.w * b.h - inter);
}
