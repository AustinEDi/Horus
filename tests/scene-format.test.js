import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSceneFrame, validateSceneFrame, validateBox, SCENE_SCHEMA } from '../packages/scene-format/src/index.js';

const tod = { state: 'night', confidence: 0.8, luma: 0.1, clock: 'night', indoor_dark_possible: false };
const good = () => buildSceneFrame({ t: 1.5, camera: { facing: 'environment', width: 1280, height: 720 }, timeOfDay: { ...tod } });

test('an empty frame is valid', () => {
  const f = good();
  assert.equal(f.schema, SCENE_SCHEMA);
  assert.deepEqual(validateSceneFrame(f), { ok: true, errors: [] });
});

test('defaults are safe when nothing is known', () => {
  const f = buildSceneFrame();
  assert.equal(f.camera.facing, 'unknown');
  assert.equal(f.place, null);
  assert.deepEqual(f.objects, []);
  assert.equal(validateSceneFrame(f).ok, true);
});

test('frames survive a JSON round trip', () => {
  const f = good();
  assert.deepEqual(JSON.parse(JSON.stringify(f)), f);
});

test('bad header fields are reported', () => {
  const f = good();
  f.schema = 'x'; f.camera.facing = 'sideways'; f.time_of_day.state = 'noon'; f.time_of_day.confidence = 2;
  const r = validateSceneFrame(f);
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 4);
});

test('boxes must be inside the frame and positive', () => {
  const e = [];
  validateBox([0.5, 0.5, 0.6, 0.2], 'b', e);
  validateBox([0.1, 0.1, 0, 0.2], 'b', e);
  validateBox([0.1, 0.1], 'b', e);
  validateBox([0.1, 0.1, 0.2, 0.2], 'b', e);
  assert.equal(e.length, 3);
});

test('objects need unique ids, labels and valid distance', () => {
  const f = good();
  f.objects = [
    { id: 'object_1', label: 'dog', box: [0.1, 0.1, 0.2, 0.2], distance_m: 6 },
    { id: 'object_1', label: '', box: [0.1, 0.1, 0.2, 0.2], distance_m: -2 },
  ];
  const r = validateSceneFrame(f);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((m) => m.includes('duplicate id')));
  assert.ok(r.errors.some((m) => m.includes('needs a label')));
  assert.ok(r.errors.some((m) => m.includes('distance_m')));
});

test('people may carry a face box that must also be valid', () => {
  const f = good();
  f.people = [{ id: 'person_1', box: [0.1, 0.1, 0.3, 0.6], face_box: [0.2, 0.12, 0.1, 0.1] }];
  assert.equal(validateSceneFrame(f).ok, true);
  f.people[0].face_box = [0.2, 0.9, 0.1, 0.3];
  assert.equal(validateSceneFrame(f).ok, false);
});

test('insets need a positive zoom', () => {
  const f = good();
  f.insets = [{ id: 'region_1', box: [0.1, 0.1, 0.2, 0.2], zoom: 3 }];
  assert.equal(validateSceneFrame(f).ok, true);
  f.insets[0].zoom = 0;
  assert.equal(validateSceneFrame(f).ok, false);
});

test('non-objects are rejected', () => {
  assert.equal(validateSceneFrame(null).ok, false);
  assert.equal(validateSceneFrame('x').ok, false);
});

test('boxToArray rounds and keeps boxes inside the frame', async () => {
  const { boxToArray } = await import('../packages/scene-format/src/index.js');
  assert.deepEqual(boxToArray({ x: -0.1, y: 0.2, w: 0.3, h: 0.9 }), [0, 0.2, 0.2, 0.8]);
  assert.deepEqual(boxToArray({ x: 0.123456, y: 0.5, w: 0.1, h: 0.1 }), [0.123, 0.5, 0.1, 0.1]);
  const tiny = boxToArray({ x: 1.2, y: 0.5, w: 0.1, h: 0.1 });
  assert.equal(validateSceneFrame({ ...good(), objects: [{ id: 'a', label: 'x', box: tiny }] }).ok, true);
});

test('categories and scores are checked', () => {
  const f = good();
  f.objects = [{ id: 'object_1', label: 'dog', category: 'animal', score: 0.8, box: [0.1, 0.1, 0.2, 0.2], distance_m: 5, distance_uncertainty_m: 2 }];
  assert.equal(validateSceneFrame(f).ok, true);
  f.objects[0].category = 'pet'; f.objects[0].score = 3; f.objects[0].distance_uncertainty_m = -1;
  assert.equal(validateSceneFrame(f).errors.length, 3);
});
