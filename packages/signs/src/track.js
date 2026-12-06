const norm = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

export function textSimilarity(a, b) {
  const x = norm(a), y = norm(b);
  const len = Math.max(x.length, y.length);
  return len ? 1 - levenshtein(x, y) / len : 0;
}

function iou(a, b) {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

/**
 * Keeps the signs that were read, with ids that never repeat ("sign_1"). A new read joins an existing sign when the
 * text is the same or nearly so (OCR slips by a letter now and then) and it sits in about the same place.
 * Signs not read again for maxAgeS seconds are forgotten.
 */
export class SignTracker {
  #signs = [];
  #next = 1;
  constructor({ maxAgeS = 30, minSimilarity = 0.7 } = {}) {
    this.maxAgeS = maxAgeS;
    this.minSimilarity = minSimilarity;
  }

  /** reads: [{ text, confidence, box: {x,y,w,h}, kind }] at time t (seconds). Returns the current signs. */
  update(reads, t) {
    const used = new Set();
    for (const r of reads) {
      let best = null;
      this.#signs.forEach((s, i) => {
        if (used.has(i)) return;
        const sim = textSimilarity(s.text, r.text);
        const near = iou(s.box, r.box) > 0.2;
        const same = sim >= 0.999 || (sim >= this.minSimilarity && near) || (norm(s.text) === norm(r.text));
        if (same && (!best || sim > best.sim)) best = { i, sim };
      });
      if (best) {
        used.add(best.i);
        const s = this.#signs[best.i];
        if (r.confidence > s.confidence) { s.text = r.text; s.kind = r.kind; }
        s.confidence = Math.max(r.confidence, s.confidence * 0.9);
        s.box = { ...r.box };
        s.seen_t = t;
        s.reads += 1;
      } else {
        this.#signs.push({ id: `sign_${this.#next}`, text: r.text, confidence: r.confidence, box: { ...r.box }, kind: r.kind, first_t: t, seen_t: t, reads: 1 });
        used.add(this.#signs.length - 1);
        this.#next += 1;
      }
    }
    this.#signs = this.#signs.filter((s) => t - s.seen_t <= this.maxAgeS);
    return this.list();
  }

  list() { return this.#signs.map((s) => ({ ...s, box: { ...s.box } })); }
  clear() { this.#signs = []; }
}
