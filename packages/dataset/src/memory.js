// Scene memory: what Horus has seen lately, kept in memory only (never written anywhere) and forgotten on request.

export const MEMORY_SCHEMA = 'scene-memory/1';

const kinds = [['objects', 'object'], ['people', 'person'], ['signs', 'sign']];

export class SceneMemory {
  constructor({ maxItems = 300 } = {}) {
    this.maxItems = maxItems;
    this.items = new Map();
    this.places = new Map();
  }

  observe(frame) {
    const t = frame.t;
    for (const [key, kind] of kinds) {
      for (const e of frame[key] ?? []) {
        const old = this.items.get(e.id);
        const label = e.label ?? e.text ?? kind;
        this.items.set(e.id, {
          id: e.id, kind, label,
          first_t: old?.first_t ?? t, last_t: t, frames: (old?.frames ?? 0) + 1,
          last_box: e.box, last_distance_m: e.distance_m ?? old?.last_distance_m ?? null,
          best_score: Math.max(old?.best_score ?? 0, e.score ?? e.confidence ?? 0),
        });
      }
    }
    if (frame.place) {
      const old = this.places.get(frame.place.name);
      this.places.set(frame.place.name, { name: frame.place.name, first_t: old?.first_t ?? t, last_t: t, frames: (old?.frames ?? 0) + 1, distance_m: frame.place.distance_m });
    }
    if (this.items.size > this.maxItems) {
      const oldest = [...this.items.values()].sort((x, y) => x.last_t - y.last_t).slice(0, this.items.size - this.maxItems);
      for (const o of oldest) this.items.delete(o.id);
    }
  }

  /** Things last seen within windowS seconds of `now`, nearest first (those with no distance last). */
  recent(now, windowS = 10) {
    return [...this.items.values()]
      .filter((i) => now - i.last_t <= windowS)
      .sort((x, y) => (x.last_distance_m ?? Infinity) - (y.last_distance_m ?? Infinity));
  }

  /** Things that were seen but have not been for more than windowS seconds. */
  gone(now, windowS = 10) {
    return [...this.items.values()].filter((i) => now - i.last_t > windowS).sort((x, y) => y.last_t - x.last_t);
  }

  summary(now, windowS = 10) {
    const r = this.recent(now, windowS);
    const count = (k) => r.filter((i) => i.kind === k).length;
    return { in_view_now: r.length, objects: count('object'), people: count('person'), signs: count('sign'), seen_before: this.items.size - r.length, places: this.places.size };
  }

  toJSON() {
    return { schema: MEMORY_SCHEMA, items: [...this.items.values()], places: [...this.places.values()] };
  }

  clear() {
    this.items.clear();
    this.places.clear();
  }
}
