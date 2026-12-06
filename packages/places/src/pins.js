// Pins the person drops on places. Kept on the device only (localStorage) and exportable as GeoJSON.

const KEY = 'horus.pins';

export class PinStore {
  constructor(storage = null) {
    this.storage = storage;
    this.pins = [];
    this.counter = 0;
    try {
      const raw = storage?.getItem(KEY);
      if (raw) {
        const v = JSON.parse(raw);
        this.pins = Array.isArray(v.pins) ? v.pins : [];
        this.counter = Number.isInteger(v.counter) ? v.counter : this.pins.length;
      }
    } catch { /* unreadable storage: start empty */ }
  }

  #save() {
    try { this.storage?.setItem(KEY, JSON.stringify({ counter: this.counter, pins: this.pins })); } catch { /* storage can be blocked */ }
  }

  add(place, at = new Date()) {
    if (this.pins.some((p) => p.place_id === place.id)) return null;      // one pin per place
    this.counter += 1;
    const pin = { id: `pin_${this.counter}`, place_id: place.id, name: place.name, lat: place.lat, lon: place.lon, source: place.source, saved_at: at.toISOString() };
    this.pins.push(pin);
    this.#save();
    return pin;
  }

  remove(id) {
    const n = this.pins.length;
    this.pins = this.pins.filter((p) => p.id !== id);
    this.#save();
    return this.pins.length !== n;
  }

  clear() { this.pins = []; this.#save(); }
  list() { return this.pins.slice(); }

  toGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: this.pins.map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: { id: p.id, name: p.name, source: p.source, saved_at: p.saved_at },
      })),
    };
  }
}

/** A link that opens the spot in any map app on the phone. */
export function mapLink(place) {
  return `https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lon}#map=18/${place.lat}/${place.lon}`;
}
