import { haversineM, bearingDeg } from '../../places/src/geo.js';

// Optional cloud look-up for landmarks: ONE picture (faces and plates already pixelated) is sent to Google Cloud Vision's
// landmark detection with the person's own API key. Off by default, never automatic, capped per session.
export const VISION_URL = 'https://vision.googleapis.com/v1/images:annotate';
export const MAX_CALLS_PER_SESSION = 20;
export const MIN_GAP_MS = 3000;
const KEY_NAME = 'horus.cloudkey';

export function buildVisionRequest(base64Jpeg, maxResults = 3) {
  if (typeof base64Jpeg !== 'string' || !base64Jpeg) throw new Error('No picture to send');
  return { requests: [{ image: { content: base64Jpeg }, features: [{ type: 'LANDMARK_DETECTION', maxResults }] }] };
}

/** Vision answer -> [{ name, score, lat, lon, mid }] best first. Throws the API's own message if it reports an error. */
export function parseVisionResponse(json) {
  const r = json?.responses?.[0];
  if (!r) throw new Error('The service sent an answer Horus could not read');
  if (r.error) throw new Error(r.error.message || `The service reported error ${r.error.code ?? ''}`.trim());
  const out = [];
  for (const a of r.landmarkAnnotations ?? []) {
    if (typeof a?.description !== 'string' || !a.description.trim()) continue;
    const ll = a.locations?.[0]?.latLng;
    const ok = ll && Number.isFinite(ll.latitude) && Number.isFinite(ll.longitude) && Math.abs(ll.latitude) <= 90 && Math.abs(ll.longitude) <= 180;
    out.push({ name: a.description.trim(), score: Number.isFinite(a.score) ? Math.min(1, Math.max(0, a.score)) : 0, lat: ok ? ll.latitude : null, lon: ok ? ll.longitude : null, mid: a.mid ?? null });
  }
  return out.sort((x, y) => y.score - x.score);
}

export function explainHttpError(status) {
  if (status === 400) return 'The service refused the request (check the key is a Cloud Vision API key).';
  if (status === 401 || status === 403) return 'The key was refused. Check the Cloud Vision API is enabled for it and that billing is set up on that Google project.';
  if (status === 429) return 'Quota reached. Try again later.';
  if (status >= 500) return 'The service had a problem. Try again later.';
  return `The service answered with error ${status}.`;
}

/** A found landmark as a place Horus can pin or put in a frame. fix (optional) adds distance and bearing from the phone. */
export function toCloudPlace(r, fix = null, n = 1) {
  const slug = r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'landmark';
  const base = { id: `cloud:${slug}`, name: r.name, source: 'cloud', kind: 'landmark', confidence: Math.round(Math.min(0.9, r.score) * 100) / 100, n };
  if (r.lat === null || r.lon === null) return base;
  const out = { ...base, lat: r.lat, lon: r.lon };
  if (fix) {
    out.distance_m = Math.round(haversineM(fix.lat, fix.lon, r.lat, r.lon));
    out.bearing_deg = Math.round(bearingDeg(fix.lat, fix.lon, r.lat, r.lon));
  }
  return out;
}

export function createVisionLookup({ apiKey, fetchImpl = globalThis.fetch?.bind(globalThis), timeoutMs = 15000, now = () => Date.now() } = {}) {
  let calls = 0, last = -Infinity;
  return {
    name: 'google-cloud-vision',
    get calls() { return calls; },
    async lookup(base64Jpeg) {
      if (!apiKey) throw new Error('Add your Cloud Vision API key first');
      if (!fetchImpl) throw new Error('This browser cannot make the request');
      if (calls >= MAX_CALLS_PER_SESSION) throw new Error(`Limit of ${MAX_CALLS_PER_SESSION} look-ups per session reached. Reload the page to reset it.`);
      if (now() - last < MIN_GAP_MS) throw new Error('Wait a few seconds between look-ups');
      const body = JSON.stringify(buildVisionRequest(base64Jpeg));
      last = now(); calls += 1;
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
      try {
        const res = await fetchImpl(`${VISION_URL}?key=${encodeURIComponent(apiKey)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, ...(ctl ? { signal: ctl.signal } : {}) });
        if (!res.ok) throw new Error(explainHttpError(res.status));
        return parseVisionResponse(await res.json());
      } catch (e) {
        if (e?.name === 'AbortError') throw new Error('The service took too long to answer');
        throw e;
      } finally { if (timer) clearTimeout(timer); }
    },
  };
}

/** The person's own key, kept in this browser only. */
export class KeyStore {
  constructor(storage = null) { this.storage = storage; }
  get() { try { return this.storage?.getItem(KEY_NAME) || ''; } catch { return ''; } }
  set(v) { try { this.storage?.setItem(KEY_NAME, String(v).trim()); return true; } catch { return false; } }
  clear() { try { this.storage?.removeItem(KEY_NAME); } catch { /* blocked */ } }
}
