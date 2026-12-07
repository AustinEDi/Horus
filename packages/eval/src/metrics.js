import { matchBoxes } from './boxes.js';

const r3 = (v) => Math.round(v * 1000) / 1000;
const ratio = (a, b) => (b > 0 ? r3(a / b) : null);

/** images: [{ preds, truths }] -> per-class and overall precision, recall, F1, and the mean overlap of the matches. */
export function scoreDetections(images, { minIou = 0.5 } = {}) {
  const per = new Map();
  const get = (k) => { if (!per.has(k)) per.set(k, { tp: 0, fp: 0, fn: 0, iouSum: 0 }); return per.get(k); };
  for (const im of images) {
    const m = matchBoxes(im.preds, im.truths, { minIou });
    for (const x of m.matched) { const c = get(x.truth.label); c.tp += 1; c.iouSum += x.iou; }
    for (const x of m.falsePositives) get(x.label).fp += 1;
    for (const x of m.misses) get(x.label).fn += 1;
  }
  const finish = (c) => {
    const precision = ratio(c.tp, c.tp + c.fp), recall = ratio(c.tp, c.tp + c.fn);
    const f1 = precision !== null && recall !== null && precision + recall > 0 ? r3((2 * precision * recall) / (precision + recall)) : (c.tp + c.fp + c.fn === 0 ? null : 0);
    return { tp: c.tp, fp: c.fp, fn: c.fn, precision, recall, f1, mean_iou: c.tp ? r3(c.iouSum / c.tp) : null };
  };
  const classes = {};
  const total = { tp: 0, fp: 0, fn: 0, iouSum: 0 };
  for (const k of [...per.keys()].sort()) {
    const c = per.get(k);
    classes[k] = finish(c);
    for (const f of Object.keys(total)) total[f] += c[f];
  }
  return { images: images.length, min_iou: minIou, overall: finish(total), classes };
}

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** pairs: [{ pred, truth }] in metres -> how far off the distance estimates are. */
export function scoreDistances(pairs) {
  const ok = pairs.filter((p) => p.truth > 0 && Number.isFinite(p.pred));
  if (!ok.length) return { n: 0 };
  const abs = ok.map((p) => Math.abs(p.pred - p.truth));
  const rel = ok.map((p) => (p.pred - p.truth) / p.truth);
  return {
    n: ok.length,
    mean_abs_error_m: r3(abs.reduce((a, b) => a + b, 0) / ok.length),
    median_abs_error_m: r3(median(abs)),
    median_abs_error_pct: r3(median(rel.map(Math.abs)) * 100),
    bias_pct: r3(median(rel) * 100),               // above 0: usually too far; below 0: usually too near
    within_20_pct: r3(rel.filter((v) => Math.abs(v) <= 0.2).length / ok.length),
  };
}

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

const norm = (s) => String(s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();

/** pairs: [{ pred, truth }] text -> exact-match rate and character error rate (edits per true character). */
export function scoreText(pairs) {
  const ok = pairs.filter((p) => norm(p.truth));
  if (!ok.length) return { n: 0 };
  let edits = 0, chars = 0, exact = 0;
  for (const p of ok) {
    const a = norm(p.pred), b = norm(p.truth);
    edits += lev(a, b); chars += b.length; if (a === b) exact += 1;
  }
  return { n: ok.length, exact_match: r3(exact / ok.length), char_error_rate: r3(edits / chars) };
}
