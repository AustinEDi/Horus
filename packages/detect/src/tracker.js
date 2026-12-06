import { assign } from './assign.js';

const DEFAULTS = Object.freeze({
  prefix: 'object',   // ids look like "object_1"
  include: null,      // only track these labels (null = all)
  ignore: [],         // never track these labels
  minScore: 0.4,
  minHits: 2,         // frames before a new track gets an id
  maxAgeS: 1.5,       // seconds a track can be hidden and keep its id
  maxCost: 0.9,
  smoothing: 0.6,     // weight of the new box (1 = no smoothing)
});

export function resolveTrackerOptions(o = {}) {
  const opts = { ...DEFAULTS, ...o };
  if (!opts.prefix) throw new RangeError('tracker.prefix is required');
  return opts;
}

const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Overlap of two { x, y, w, h } boxes (top-left origin), 0 to 1. */
export function boxIou(a, b) {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

/**
 * Persistent anonymous ids ("object_1", "person_2"), never reused. A detection joins the track with
 * the same label that fits best (overlap and distance to the predicted box).
 * detections: [{ label, score, box: { x, y, w, h } }] in 0..1 image space.
 */
export class DetectionTracker {
  #opts;
  #tracks = [];
  #next = 1;
  #lastT = null;

  constructor(options) {
    this.#opts = resolveTrackerOptions(options);
  }

  get options() { return this.#opts; }

  update(detections, t) {
    const o = this.#opts;
    const dt = this.#lastT === null ? 0 : Math.max(0, t - this.#lastT);
    this.#lastT = t;
    const dets = detections.filter((d) =>
      d.score >= o.minScore && !o.ignore.includes(d.label) && (!o.include || o.include.includes(d.label)));
    for (const tr of this.#tracks) tr.pred = { ...tr.box, x: tr.box.x + tr.vx * dt, y: tr.box.y + tr.vy * dt };

    const matched = new Set();
    const used = new Set();
    if (this.#tracks.length && dets.length) {
      const cost = this.#tracks.map((tr) =>
        dets.map((d) => {
          if (d.label !== tr.label) return 1;
          const iou = boxIou(tr.pred, d.box);
          const a = centre(tr.pred);
          const b = centre(d.box);
          const reach = Math.max(tr.pred.w, tr.pred.h, d.box.w, d.box.h);
          const near = Math.max(0, 1 - Math.hypot(a.x - b.x, a.y - b.y) / (reach * 1.5));
          return 1 - (0.6 * iou + 0.4 * near);
        }));
      for (const { row, col } of assign(cost)) {
        if (cost[row][col] > o.maxCost) continue;
        const tr = this.#tracks[row];
        const d = dets[col];
        const k = o.smoothing;
        const nb = {
          x: tr.box.x + (d.box.x - tr.box.x) * k, y: tr.box.y + (d.box.y - tr.box.y) * k,
          w: tr.box.w + (d.box.w - tr.box.w) * k, h: tr.box.h + (d.box.h - tr.box.h) * k,
        };
        if (dt > 0) {
          tr.vx = 0.5 * tr.vx + 0.5 * ((nb.x - tr.box.x) / dt);
          tr.vy = 0.5 * tr.vy + 0.5 * ((nb.y - tr.box.y) / dt);
        }
        tr.box = nb;
        tr.score = d.score;
        tr.hits += 1;
        tr.seen = t;
        tr.visible = true;
        matched.add(row);
        used.add(col);
      }
    }
    dets.forEach((d, i) => {
      if (used.has(i)) return;
      this.#tracks.push({ id: null, label: d.label, box: { ...d.box }, pred: { ...d.box }, vx: 0, vy: 0, score: d.score, hits: 1, seen: t, visible: true });
    });
    this.#tracks.forEach((tr, i) => {
      if (!matched.has(i) && tr.seen !== t) tr.visible = false;
    });

    const entered = [];
    const exited = [];
    for (const tr of this.#tracks) {
      if (tr.id === null && tr.hits >= o.minHits) {
        tr.id = `${o.prefix}_${this.#next}`;
        this.#next += 1;
        entered.push(tr.id);
      }
    }
    this.#tracks = this.#tracks.filter((tr) => {
      const alive = t - tr.seen <= o.maxAgeS;
      if (!alive && tr.id) exited.push(tr.id);
      return alive;
    });
    const n = (id) => Number(id.slice(o.prefix.length + 1));
    const items = this.#tracks
      .filter((tr) => tr.id && tr.visible)
      .map((tr) => ({ id: tr.id, label: tr.label, score: tr.score, box: { ...tr.box } }))
      .sort((a, b) => n(a.id) - n(b.id));
    return { items, entered, exited };
  }
}
