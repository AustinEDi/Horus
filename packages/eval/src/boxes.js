// Boxes are [x, y, w, h] in 0..1 (origin top-left), the same as scene-frame/1.

export function iou(a, b) {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]), y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

/** YOLO text ("class cx cy w h" per line) -> [{ label, box }]. Lines that cannot be read are counted in `bad`. */
export function parseYolo(text, classes) {
  const out = [];
  let bad = 0;
  for (const line of String(text ?? '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const p = t.split(/\s+/).map(Number);
    if (p.length < 5 || p.slice(0, 5).some((v) => !Number.isFinite(v)) || !classes[p[0]] || p[3] <= 0 || p[4] <= 0) { bad += 1; continue; }
    out.push({ label: classes[p[0]], box: [p[1] - p[3] / 2, p[2] - p[4] / 2, p[3], p[4]] });
  }
  return { items: out, bad };
}

/**
 * Pairs predictions with truth, best overlap first, same label only, overlap at least minIou.
 * Returns { matched: [{pred, truth, iou}], falsePositives: [pred], misses: [truth] }.
 */
export function matchBoxes(preds, truths, { minIou = 0.5 } = {}) {
  const cand = [];
  preds.forEach((p, i) => truths.forEach((t, j) => {
    if (p.label !== t.label) return;
    const v = iou(p.box, t.box);
    if (v >= minIou) cand.push({ i, j, v });
  }));
  cand.sort((a, b) => b.v - a.v);
  const usedP = new Set(), usedT = new Set(), matched = [];
  for (const c of cand) {
    if (usedP.has(c.i) || usedT.has(c.j)) continue;
    usedP.add(c.i); usedT.add(c.j);
    matched.push({ pred: preds[c.i], truth: truths[c.j], iou: c.v });
  }
  return {
    matched,
    falsePositives: preds.filter((_, i) => !usedP.has(i)),
    misses: truths.filter((_, j) => !usedT.has(j)),
  };
}
