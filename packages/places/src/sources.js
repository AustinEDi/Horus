// Where places come from: Wikipedia's "pages near a point" and OpenStreetMap named buildings (via Overpass).
// Both are public, free and need no key. Using them sends the (rounded) position you are at, so it only happens
// when the person presses the button. `fetchFn` is injectable so tests never touch the network.

const WIKI = 'https://en.wikipedia.org/w/api.php';
const OVERPASS = 'https://overpass-api.de/api/interpreter';

/** About 11 m: enough to find the neighbourhood's places, not enough to say exactly where someone stands. */
export const roundCoord = (v) => Math.round(v * 1e4) / 1e4;

export function parseWikipedia(json) {
  return (json?.query?.geosearch ?? [])
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.title)
    .map((p) => ({ id: `wikipedia:${p.pageid}`, name: p.title, lat: p.lat, lon: p.lon, kind: 'landmark', source: 'wikipedia', wikipedia: p.title }));
}

export function parseOverpass(json) {
  return (json?.elements ?? [])
    .map((el) => {
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      const t = el.tags ?? {};
      if (!t.name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        id: `osm:${el.type}/${el.id}`, name: t.name, lat, lon,
        kind: t.amenity || t.tourism || t.historic || (t.building && t.building !== 'yes' ? t.building : 'building'),
        source: 'osm', wikipedia: t.wikipedia ?? null, wikidata: t.wikidata ?? null,
      };
    })
    .filter(Boolean);
}

export function overpassQuery(lat, lon, radiusM) {
  const a = `(around:${radiusM},${roundCoord(lat)},${roundCoord(lon)})`;
  return `[out:json][timeout:15];(nwr${a}["name"]["building"];nwr${a}["name"]["amenity"~"place_of_worship|townhall|library|school|hospital|theatre|museum|university|college|courthouse"];nwr${a}["name"]["tourism"];nwr${a}["name"]["historic"];);out center tags 80;`;
}

async function getJson(fetchFn, url, timeoutMs = 12000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function wikipediaNearby({ lat, lon, radiusM = 1000, limit = 30, fetchFn = globalThis.fetch }) {
  const q = new URLSearchParams({
    action: 'query', list: 'geosearch', gscoord: `${roundCoord(lat)}|${roundCoord(lon)}`,
    gsradius: String(Math.min(10000, Math.max(10, Math.round(radiusM)))), gslimit: String(limit), format: 'json', origin: '*',
  });
  return parseWikipedia(await getJson(fetchFn, `${WIKI}?${q}`));
}

export async function overpassNearby({ lat, lon, radiusM = 400, fetchFn = globalThis.fetch }) {
  const url = `${OVERPASS}?data=${encodeURIComponent(overpassQuery(lat, lon, Math.round(radiusM)))}`;
  return parseOverpass(await getJson(fetchFn, url, 20000));
}

/** Asks both, tolerating one being down. Returns { places, errors }. */
export async function nearbyPlaces({ lat, lon, radiusM = 600, fetchFn = globalThis.fetch }) {
  const errors = [];
  const [w, o] = await Promise.all([
    wikipediaNearby({ lat, lon, radiusM: Math.max(radiusM, 800), fetchFn }).catch((e) => { errors.push(`Wikipedia: ${e.message}`); return []; }),
    overpassNearby({ lat, lon, radiusM: Math.min(radiusM, 500), fetchFn }).catch((e) => { errors.push(`OpenStreetMap: ${e.message}`); return []; }),
  ]);
  return { places: mergePlaces([...w, ...o]), errors };
}

const key = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The same place from both sources counts once: same name, or very close together with one name inside the other. */
export function mergePlaces(list) {
  const out = [];
  for (const p of list) {
    const dup = out.find((q) => {
      const a = key(p.name), b = key(q.name);
      const close = Math.abs(p.lat - q.lat) < 0.0005 && Math.abs(p.lon - q.lon) < 0.0005;
      return a === b || (close && (a.includes(b) || b.includes(a)));
    });
    if (!dup) out.push({ ...p });
    else {
      dup.wikipedia = dup.wikipedia ?? p.wikipedia ?? null;
      dup.wikidata = dup.wikidata ?? p.wikidata ?? null;
      if (dup.source !== p.source) dup.source = 'wikipedia+osm';
      if (p.source === 'osm' && p.kind !== 'building') dup.kind = p.kind;
    }
  }
  return out;
}
