import test from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineM, bearingDeg, angleDiff, smoothAngle, cameraPose, horizontalFovDeg, screenX,
  parseWikipedia, parseOverpass, overpassQuery, roundCoord, mergePlaces, nearbyPlaces, wikipediaNearby,
  rankPlaces, PinStore, mapLink,
} from '../packages/places/src/index.js';
import { buildSceneFrame, validateSceneFrame } from '../packages/scene-format/src/index.js';

const near = (a, b, e = 0.6) => Math.abs(a - b) <= e;

test('distance and bearing between known points', () => {
  // 0.001 degrees of latitude is about 111 m, due north
  const d = haversineM(-26.0, 28.0, -25.999, 28.0);
  assert.ok(near(d, 111.2, 0.5), `d=${d}`);
  assert.ok(near(bearingDeg(-26.0, 28.0, -25.999, 28.0), 0, 0.01));
  assert.ok(near(bearingDeg(-26.0, 28.0, -26.0, 28.001), 90, 0.01));
  assert.ok(near(bearingDeg(-26.0, 28.0, -26.001, 28.0), 180, 0.01));
  assert.ok(near(bearingDeg(-26.0, 28.0, -26.0, 27.999), 270, 0.01));
  assert.equal(haversineM(1, 1, 1, 1), 0);
});

test('angle differences wrap', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(10, 350), -20);
  assert.equal(angleDiff(0, 180), -180);
  assert.equal(angleDiff(90, 90), 0);
});

test('compass smoothing goes the short way round', () => {
  assert.equal(smoothAngle(null, 40), 40);
  const s = smoothAngle(350, 10, 0.5);
  assert.ok(near(s, 0, 0.01) || near(s, 360, 0.01));
});

test('rear camera heading and pitch from the phone orientation', () => {
  // phone upright (beta 90) with its top towards north: the back camera looks north, level
  const north = cameraPose({ alpha: 0, beta: 90, gamma: 0 }, 'environment');
  assert.ok(near(north.heading, 0, 0.01) && near(north.pitch, 0, 0.01));
  // turn the phone a quarter turn clockwise seen from above: alpha measures counter-clockwise, so alpha 270 faces east
  const east = cameraPose({ alpha: 270, beta: 90, gamma: 0 }, 'environment');
  assert.ok(near(east.heading, 90, 0.01), `east ${east.heading}`);
  const west = cameraPose({ alpha: 90, beta: 90, gamma: 0 }, 'environment');
  assert.ok(near(west.heading, 270, 0.01));
  // the front camera looks the opposite way
  const front = cameraPose({ alpha: 0, beta: 90, gamma: 0 }, 'user');
  assert.ok(near(front.heading, 180, 0.01));
  // tilted up 20 degrees (top of phone leaning back)
  const up = cameraPose({ alpha: 0, beta: 110, gamma: 0 }, 'environment');
  assert.ok(near(up.pitch, 20, 0.01));
});

test('flat on a table there is no heading', () => {
  assert.equal(cameraPose({ alpha: 30, beta: 0, gamma: 0 }, 'environment').heading, null);
});

test('field of view across the picture', () => {
  // a 1280 x 720 picture with 70 degrees along the long side is about 70 degrees across; a portrait one is narrower
  assert.ok(near(horizontalFovDeg(1280, 720, 70), 70, 0.01));
  const portrait = horizontalFovDeg(720, 1280, 70);
  assert.ok(portrait < 45 && portrait > 35, `portrait ${portrait}`);
  assert.ok(near(screenX(0, 1280, 720, 70), 0.5, 1e-9));
  assert.ok(screenX(10, 1280, 720, 70) > 0.5);
  assert.ok(screenX(-10, 1280, 720, 70) < 0.5);
  assert.ok(near(screenX(35, 1280, 720, 70), 1, 1e-6));
});

test('Wikipedia and OpenStreetMap answers are read', () => {
  const w = parseWikipedia({ query: { geosearch: [{ pageid: 7, title: 'St Mary Church', lat: -26.1, lon: 28.1, dist: 120 }, { pageid: 8, title: 'x', lat: null, lon: 1 }] } });
  assert.deepEqual(w.map((p) => [p.id, p.name, p.source]), [['wikipedia:7', 'St Mary Church', 'wikipedia']]);
  const o = parseOverpass({ elements: [
    { type: 'way', id: 5, center: { lat: -26.1, lon: 28.1 }, tags: { name: 'Grace Chapel', amenity: 'place_of_worship', wikidata: 'Q1' } },
    { type: 'node', id: 6, lat: -26.2, lon: 28.2, tags: { building: 'yes' } },
    { type: 'node', id: 9, lat: -26.2, lon: 28.2, tags: { name: 'Corner Shop', building: 'retail' } },
  ] });
  assert.deepEqual(o.map((p) => [p.id, p.kind]), [['osm:way/5', 'place_of_worship'], ['osm:node/9', 'retail']]);
  assert.deepEqual(parseWikipedia(null), []);
  assert.deepEqual(parseOverpass({}), []);
});

test('positions are rounded before leaving the device', () => {
  assert.equal(roundCoord(-26.123456789), -26.1235);
  const q = overpassQuery(-26.123456789, 28.987654321, 300);
  assert.ok(q.includes('-26.1235,28.9877'));
  assert.ok(!q.includes('123456'));
});

test('the same place from both sources is merged', () => {
  const m = mergePlaces([
    { id: 'wikipedia:1', name: 'St Mary Church', lat: -26.1, lon: 28.1, kind: 'landmark', source: 'wikipedia', wikipedia: 'St Mary Church' },
    { id: 'osm:way/2', name: 'St Mary Church', lat: -26.10001, lon: 28.10001, kind: 'place_of_worship', source: 'osm', wikipedia: null },
    { id: 'osm:way/3', name: 'Corner Shop', lat: -26.2, lon: 28.2, kind: 'retail', source: 'osm' },
  ]);
  assert.equal(m.length, 2);
  assert.equal(m[0].source, 'wikipedia+osm');
  assert.equal(m[0].kind, 'place_of_worship');
});

test('lookups use the injected fetch, send rounded positions, and survive one source failing', async () => {
  const seen = [];
  const fetchFn = async (url) => {
    seen.push(url);
    if (url.includes('wikipedia')) return { ok: true, json: async () => ({ query: { geosearch: [{ pageid: 1, title: 'Old Library', lat: -26.1, lon: 28.1 }] } }) };
    return { ok: false, status: 504, json: async () => ({}) };
  };
  const r = await nearbyPlaces({ lat: -26.123456, lon: 28.123456, radiusM: 600, fetchFn });
  assert.equal(r.places.length, 1);
  assert.equal(r.errors.length, 1);
  assert.ok(r.errors[0].startsWith('OpenStreetMap'));
  assert.ok(seen.some((u) => u.includes('gscoord=-26.1235%7C28.1235')));
  assert.ok(seen.every((u) => !u.includes('123456')));
  await assert.rejects(wikipediaNearby({ lat: 0, lon: 0, fetchFn: async () => ({ ok: false, status: 500 }) }), /500/);
});

const here = { lat: -26.0, lon: 28.0 };
const place = (name, dLat, dLon, extra = {}) => ({ id: name, name, lat: here.lat + dLat, lon: here.lon + dLon, source: 'osm', ...extra });

test('places ahead are in view, places behind are not', () => {
  const ranked = rankPlaces(
    [place('North Church', 0.0015, 0), place('South Mall', -0.0015, 0), place('East Hall', 0, 0.0015)],
    here, { headingDeg: 0, hfovDeg: 60 });
  assert.equal(ranked[0].name, 'North Church');
  assert.equal(ranked[0].in_view, true);
  assert.ok(near(ranked[0].x, 0.5, 0.01));
  assert.equal(ranked.filter((p) => p.in_view).length, 1);
  assert.equal(ranked[1].x, null);
  assert.equal(ranked.length, 3);
});

test('turning to face east puts the east place in view and to the right of centre when slightly off', () => {
  const ranked = rankPlaces([place('East Hall', 0.0003, 0.0015)], here, { headingDeg: 90, hfovDeg: 60 });
  assert.equal(ranked[0].in_view, true);
  assert.ok(ranked[0].off_centre_deg < 0);          // the hall is a little north of east: anticlockwise, to the left
  assert.ok(ranked[0].x < 0.5);
});

test('with no compass nothing is claimed to be in view', () => {
  const ranked = rankPlaces([place('North Church', 0.0015, 0)], here, { headingDeg: null });
  assert.equal(ranked[0].in_view, false);
  assert.equal(ranked[0].confidence, 0);
  assert.equal(ranked[0].off_centre_deg, null);
});

test('far places are dropped and nearer centred places score higher', () => {
  const ranked = rankPlaces([place('Far', 0.02, 0), place('Near', 0.001, 0), place('Nearish off to the side', 0.001, 0.0005)], here, { headingDeg: 0, hfovDeg: 60, maxDistM: 1000 });
  assert.equal(ranked.some((p) => p.name === 'Far'), false);
  assert.equal(ranked[0].name, 'Near');
  assert.ok(ranked[0].confidence > ranked[1].confidence);
  assert.ok(ranked[0].confidence <= 0.8);
});

test('pins are kept once per place, can be removed, and export as GeoJSON', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const s = new PinStore(storage);
  const p = { id: 'wikipedia:1', name: 'Old Library', lat: -26.1, lon: 28.1, source: 'wikipedia' };
  assert.equal(s.add(p, new Date('2026-12-06T10:00:00Z')).id, 'pin_1');
  assert.equal(s.add(p), null);
  const again = new PinStore(storage);
  assert.equal(again.list().length, 1);
  assert.deepEqual(again.toGeoJSON().features[0].geometry.coordinates, [28.1, -26.1]);
  assert.equal(again.remove('pin_1'), true);
  assert.equal(again.add({ ...p, id: 'x:2', name: 'Other' }).id, 'pin_2');
  assert.ok(mapLink(p).includes('mlat=-26.1'));
});

test('a store with unusable storage still works', () => {
  const s = new PinStore({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
  assert.equal(s.add({ id: 'a', name: 'A', lat: 1, lon: 2, source: 'osm' }).id, 'pin_1');
});

test('place and camera direction fit in a scene frame', () => {
  const f = buildSceneFrame({ camera: { facing: 'environment', width: 1280, height: 720, heading_deg: 312, pitch_deg: 4 }, timeOfDay: { state: 'night', confidence: 0.9, luma: 0.1 } });
  f.place = { name: 'Old Library', lat: -26.1, lon: 28.1, source: 'wikipedia', distance_m: 140, bearing_deg: 312, confidence: 0.7 };
  assert.equal(f.camera.heading_deg, 312);
  assert.equal(validateSceneFrame(f).ok, true);
  f.place.confidence = 3; f.place.lat = 200; f.place.source = 'psychic'; f.camera.heading_deg = 'north';
  assert.equal(validateSceneFrame(f).errors.length, 4);
});
