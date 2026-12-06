import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COCO_LABELS, categoryOf, assign, boxIou, DetectionTracker,
  REAL_SIZES, focalPx, estimateDistance, calibrateFov, formatDistance, smoothDistance, createSyntheticDetector,
} from '../packages/detect/src/index.js';

const det = (label, x, y = 0.4, w = 0.1, h = 0.2, score = 0.9) => ({ label, score, box: { x, y, w, h } });

test('80 classes and the categories', () => {
  assert.equal(COCO_LABELS.length, 80);
  assert.equal(categoryOf('dog'), 'animal');
  assert.equal(categoryOf('horse'), 'animal');
  assert.equal(categoryOf('person'), 'person');
  assert.equal(categoryOf('truck'), 'vehicle');
  assert.equal(categoryOf('stop sign'), 'street');
  assert.equal(categoryOf('cup'), 'object');
});

test('assign finds the cheapest pairing', () => {
  const r = assign([[4, 1], [2, 8]]).sort((a, b) => a.row - b.row);
  assert.deepEqual(r, [{ row: 0, col: 1 }, { row: 1, col: 0 }]);
  assert.deepEqual(assign([]), []);
  assert.equal(assign([[1, 2, 3]]).length, 1);
});

test('boxIou', () => {
  assert.equal(boxIou({ x: 0, y: 0, w: 1, h: 1 }, { x: 2, y: 2, w: 1, h: 1 }), 0);
  assert.equal(boxIou({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 1, h: 1 }), 1);
});

test('tracker gives an id after two sightings and keeps it while the thing moves', () => {
  const tr = new DetectionTracker({ prefix: 'object' });
  assert.equal(tr.update([det('dog', 0.1)], 0).items.length, 0);
  const r1 = tr.update([det('dog', 0.11)], 0.1);
  assert.equal(r1.items[0].id, 'object_1');
  assert.deepEqual(r1.entered, ['object_1']);
  const r2 = tr.update([det('dog', 0.13)], 0.2);
  assert.equal(r2.items[0].id, 'object_1');
});

test('two things of one kind keep separate ids even when the order flips', () => {
  const tr = new DetectionTracker({ prefix: 'object' });
  for (let i = 0; i < 3; i++) tr.update([det('cup', 0.1), det('cup', 0.7)], i * 0.1);
  const r = tr.update([det('cup', 0.71), det('cup', 0.11)], 0.4);
  const byX = Object.fromEntries(r.items.map((o) => [o.box.x < 0.5 ? 'left' : 'right', o.id]));
  assert.deepEqual(byX, { left: 'object_1', right: 'object_2' });
});

test('ids are never reused after a thing leaves', () => {
  const tr = new DetectionTracker({ prefix: 'object', maxAgeS: 0.5 });
  tr.update([det('cup', 0.1)], 0); tr.update([det('cup', 0.1)], 0.1);
  const gone = tr.update([], 1.0);
  assert.deepEqual(gone.exited, ['object_1']);
  tr.update([det('cup', 0.5)], 1.1);
  assert.equal(tr.update([det('cup', 0.5)], 1.2).items[0].id, 'object_2');
});

test('include and ignore split people from objects', () => {
  const objects = new DetectionTracker({ prefix: 'object', ignore: ['person'] });
  const people = new DetectionTracker({ prefix: 'person', include: ['person'] });
  const frame = [det('person', 0.1), det('dog', 0.6)];
  for (let i = 0; i < 2; i++) { objects.update(frame, i * 0.1); people.update(frame, i * 0.1); }
  const o = objects.update(frame, 0.2).items;
  const p = people.update(frame, 0.2).items;
  assert.deepEqual(o.map((x) => `${x.id}:${x.label}`), ['object_1:dog']);
  assert.deepEqual(p.map((x) => `${x.id}:${x.label}`), ['person_1:person']);
});

test('low scores are ignored', () => {
  const tr = new DetectionTracker({ minScore: 0.5 });
  tr.update([det('cup', 0.1, 0.4, 0.1, 0.2, 0.3)], 0);
  assert.equal(tr.update([det('cup', 0.1, 0.4, 0.1, 0.2, 0.3)], 0.1).items.length, 0);
});

test('a person 1.7 m tall fills the picture height at the right distance', () => {
  // 1080 high picture, 70 degrees along the long side: f = 1920/2/tan(35deg) = 1371 px
  const f = focalPx(1920, 1080);
  assert.ok(Math.abs(f - 1371) < 2);
  // person 10 m away is 1.7*1371/10 = 233 px tall
  const e = estimateDistance({ label: 'person', box: { x: 0.4, y: 0.3, w: 0.05, h: 233 / 1080 }, vw: 1920, vh: 1080 });
  assert.ok(Math.abs(e.distance_m - 10) <= 1, `got ${e.distance_m}`);
  assert.equal(e.min_only, false);
  assert.equal(e.basis, 'size');
  assert.ok(e.distance_uncertainty_m > 1 && e.distance_uncertainty_m < 4);
});

test('nearer means bigger means shorter distance', () => {
  const at = (h) => estimateDistance({ label: 'car', box: { x: 0.3, y: 0.3, w: 0.3, h }, vw: 1280, vh: 720 }).distance_m;
  assert.ok(at(0.4) < at(0.2));
});

test('unknown things and tiny boxes give no estimate', () => {
  assert.equal(estimateDistance({ label: 'potted plant', box: { x: 0, y: 0, w: 0.1, h: 0.1 }, vw: 1280, vh: 720 }), null);
  assert.equal(estimateDistance({ label: 'person', box: { x: 0.2, y: 0.2, w: 0.001, h: 0.001 }, vw: 1280, vh: 720 }), null);
});

test('a person cut off by the picture edge is a minimum, with less confidence', () => {
  const full = estimateDistance({ label: 'person', box: { x: 0.4, y: 0.1, w: 0.1, h: 0.6 }, vw: 1280, vh: 720 });
  const cut = estimateDistance({ label: 'person', box: { x: 0.4, y: 0.4, w: 0.1, h: 0.6 }, vw: 1280, vh: 720 });
  assert.equal(cut.min_only, true);
  assert.ok(cut.confidence < full.confidence);
  assert.ok(formatDistance(cut).startsWith('≥'));
});

test('wide things are sized by width', () => {
  assert.equal(REAL_SIZES.couch.dim, 'w');
  const e = estimateDistance({ label: 'couch', box: { x: 0.1, y: 0.4, w: 0.5, h: 0.05 }, vw: 1280, vh: 720 });
  assert.ok(e.distance_m > 0);
});

test('calibration makes the estimate match a known distance', () => {
  const box = { x: 0.4, y: 0.2, w: 0.1, h: 0.4 };
  const fov = calibrateFov({ label: 'person', box, knownDistanceM: 4, vw: 1280, vh: 720 });
  const e = estimateDistance({ label: 'person', box, vw: 1280, vh: 720, fovDeg: fov });
  assert.ok(Math.abs(e.distance_m - 4) < 0.2, `got ${e.distance_m} with fov ${fov}`);
  assert.equal(calibrateFov({ label: 'potted plant', box, knownDistanceM: 4, vw: 1280, vh: 720 }), null);
  assert.equal(calibrateFov({ label: 'person', box, knownDistanceM: 0, vw: 1280, vh: 720 }), null);
});

test('distance text', () => {
  assert.equal(formatDistance({ distance_m: 3.4, min_only: false }), '~3.4 m');
  assert.equal(formatDistance({ distance_m: 14, min_only: false }), '~14 m');
  assert.equal(formatDistance({ distance_m: 45, min_only: false }), '>30 m');
  assert.equal(formatDistance(null), '');
});

test('smoothing moves part of the way', () => {
  assert.equal(smoothDistance(null, 5), 5);
  const s = smoothDistance(4, 8, 0.5);
  assert.ok(s > 4 && s < 8);
  assert.ok(Math.abs(s - Math.sqrt(32)) < 1e-9);
});

test('synthetic detector gives plausible boxes and a person', () => {
  const d = createSyntheticDetector();
  for (const t of [0, 1500, 4000, 9000]) {
    const out = d.detect(null, t);
    assert.ok(out.some((o) => o.label === 'person'));
    for (const o of out) {
      assert.ok(o.box.x >= 0 && o.box.y >= 0 && o.box.x + o.box.w <= 1.0001 && o.box.y + o.box.h <= 1.0001, `${o.label} at ${t}`);
    }
  }
});
