import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVisionRequest, parseVisionResponse, explainHttpError, toCloudPlace, createVisionLookup, KeyStore, createSyntheticLookup, MAX_CALLS_PER_SESSION } from '../packages/landmarks/src/index.js';
import { buildSceneFrame, validateSceneFrame } from '../packages/scene-format/src/index.js';

const answer = (annotations) => ({ responses: [{ landmarkAnnotations: annotations }] });
const ok = (json) => async () => ({ ok: true, status: 200, json: async () => json });

test('the request asks for landmarks only, with the picture inline', () => {
  const r = buildVisionRequest('QUJD', 2);
  assert.deepEqual(r.requests[0].features, [{ type: 'LANDMARK_DETECTION', maxResults: 2 }]);
  assert.equal(r.requests[0].image.content, 'QUJD');
  assert.throws(() => buildVisionRequest(''), /No picture/);
});

test('answers are read, ordered by score, and bad ones skipped', () => {
  const r = parseVisionResponse(answer([
    { description: 'Low', score: 0.2, locations: [{ latLng: { latitude: 1, longitude: 2 } }] },
    { description: ' High ', score: 0.9, locations: [{ latLng: { latitude: -26.1, longitude: 28.0 } }], mid: '/m/1' },
    { description: '', score: 0.99 },
    { description: 'NoPlace', score: 0.5 },
    { description: 'Off', score: 0.4, locations: [{ latLng: { latitude: 200, longitude: 0 } }] },
  ]));
  assert.deepEqual(r.map((x) => x.name), ['High', 'NoPlace', 'Off', 'Low']);
  assert.equal(r[0].lat, -26.1);
  assert.equal(r[1].lat, null);
  assert.equal(r[2].lat, null);
});

test('no landmark found is an empty list; an API error or odd answer throws', () => {
  assert.deepEqual(parseVisionResponse({ responses: [{}] }), []);
  assert.throws(() => parseVisionResponse({ responses: [{ error: { code: 7, message: 'API not enabled' } }] }), /API not enabled/);
  assert.throws(() => parseVisionResponse({}), /could not read/);
});

test('plain-language errors', () => {
  assert.match(explainHttpError(403), /enabled/);
  assert.match(explainHttpError(429), /Quota/);
  assert.match(explainHttpError(503), /problem/);
});

test('a found landmark becomes a pinnable place, with distance and bearing when the phone position is known', () => {
  const p = toCloudPlace({ name: 'Union Buildings', score: 0.97, lat: -25.7407, lon: 28.2118, mid: null }, { lat: -25.75, lon: 28.2 });
  assert.equal(p.source, 'cloud');
  assert.equal(p.id, 'cloud:union-buildings');
  assert.equal(p.confidence, 0.9);
  assert.ok(p.distance_m > 1000 && p.distance_m < 2500);
  assert.ok(p.bearing_deg >= 0 && p.bearing_deg < 360);
  assert.equal(toCloudPlace({ name: 'X', score: 0.5, lat: null, lon: null }).lat, undefined);
});

test('a cloud place fits in a scene frame', () => {
  const p = toCloudPlace({ name: 'Tower', score: 0.8, lat: -26, lon: 28 }, { lat: -26.01, lon: 28.01 });
  const f = buildSceneFrame({ camera: { facing: 'environment', width: 1, height: 1 }, place: { name: p.name, lat: p.lat, lon: p.lon, source: p.source, kind: p.kind, distance_m: p.distance_m, bearing_deg: p.bearing_deg, confidence: p.confidence } });
  assert.ok(validateSceneFrame(f).ok, validateSceneFrame(f).errors.join(';'));
});

test('look-up sends one POST with the key, and refuses without a key', async () => {
  const seen = [];
  const lk = createVisionLookup({ apiKey: 'K 1', fetchImpl: async (url, init) => { seen.push({ url, init }); return { ok: true, status: 200, json: async () => answer([{ description: 'A', score: 0.5 }]) }; } });
  const r = await lk.lookup('QUJD');
  assert.equal(r[0].name, 'A');
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /key=K%201$/);
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(JSON.parse(seen[0].init.body).requests[0].image.content, 'QUJD');
  await assert.rejects(() => createVisionLookup({ apiKey: '' }).lookup('x'), /API key/);
});

test('http errors become readable messages', async () => {
  const lk = createVisionLookup({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }) });
  await assert.rejects(() => lk.lookup('x'), /key was refused/);
});

test('calls are spaced out and capped per session', async () => {
  let t = 0;
  const lk = createVisionLookup({ apiKey: 'k', fetchImpl: ok(answer([])), now: () => t });
  await lk.lookup('x');
  await assert.rejects(() => lk.lookup('x'), /Wait a few seconds/);
  for (let i = 1; i < MAX_CALLS_PER_SESSION; i++) { t += 4000; await lk.lookup('x'); }
  t += 4000;
  await assert.rejects(() => lk.lookup('x'), /Limit of 20/);
  assert.equal(lk.calls, MAX_CALLS_PER_SESSION);
});

test('the key is kept in storage, and unusable storage does not crash', () => {
  const mem = new Map();
  const store = new KeyStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) });
  assert.equal(store.get(), '');
  store.set('  abc ');
  assert.equal(store.get(), 'abc');
  store.clear();
  assert.equal(store.get(), '');
  const bad = new KeyStore({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.equal(bad.get(), '');
  assert.equal(bad.set('x'), false);
  assert.equal(new KeyStore(null).get(), '');
});

test('the synthetic look-up answers without a network', async () => {
  const r = await createSyntheticLookup().lookup();
  assert.equal(r[0].name, 'Demo Tower');
});
