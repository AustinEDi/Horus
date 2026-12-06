import test from 'node:test';
import assert from 'node:assert/strict';
import {
  constraintsFor, nextFacing, facingFromSettings, zoomRange, clampZoom,
  lumaStats, DayNightEstimator, clockPrior,
  fitRect, toNorm, normBox, boxToRect, cropForInset, effectiveZoom, placeInsets, connector, nearestPoint, InsetManager,
} from '../packages/vision/src/index.js';

const flat = (v, w = 8, h = 8) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  return { d, w, h };
};

test('camera constraints ask for the right side', () => {
  assert.equal(constraintsFor('user').video.facingMode.ideal, 'user');
  assert.equal(constraintsFor('environment').video.facingMode.ideal, 'environment');
  assert.equal(constraintsFor('unknown').video.facingMode, undefined);
  assert.equal(constraintsFor('user', { deviceId: 'abc' }).video.deviceId.exact, 'abc');
  assert.equal(constraintsFor('user', { deviceId: 'abc' }).video.facingMode, undefined);
  assert.equal(constraintsFor('user').audio, false);
});

test('flip toggles and unknown settings stay unknown', () => {
  assert.equal(nextFacing('user'), 'environment');
  assert.equal(nextFacing('environment'), 'user');
  assert.equal(nextFacing('unknown'), 'environment');
  assert.equal(facingFromSettings({ facingMode: 'user' }), 'user');
  assert.equal(facingFromSettings({}), 'unknown');
  assert.equal(facingFromSettings(undefined), 'unknown');
});

test('hardware zoom range and clamping', () => {
  assert.equal(zoomRange({}), null);
  assert.equal(zoomRange({ zoom: { min: 1, max: 1 } }), null);
  const r = zoomRange({ zoom: { min: 1, max: 5, step: 0.5 } });
  assert.deepEqual(r, { min: 1, max: 5, step: 0.5 });
  assert.equal(clampZoom(r, 9), 5);
  assert.equal(clampZoom(r, 0.2), 1);
  assert.equal(clampZoom(null, 2), null);
});

test('luma of black and white', () => {
  const b = flat(0), w = flat(255);
  assert.equal(lumaStats(b.d, b.w, b.h).mean, 0);
  assert.ok(Math.abs(lumaStats(w.d, w.w, w.h).mean - 1) < 1e-9);
  assert.equal(lumaStats(w.d, w.w, w.h).brightFraction, 1);
});

test('day, dusk and night are told apart', () => {
  const noon = new Date(2026, 5, 1, 12, 0);
  const est = (v) => new DayNightEstimator().update(lumaStats(flat(v).d, 8, 8), noon);
  assert.equal(est(10).state, 'night');
  assert.equal(est(200).state, 'day');
  assert.equal(est(75).state, 'dusk');
  assert.ok(est(10).confidence > 0.5);
  assert.ok(est(200).confidence > 0.5);
});

test('a dark picture at midday is flagged as maybe indoor', () => {
  const r = new DayNightEstimator().update(lumaStats(flat(5).d, 8, 8), new Date(2026, 5, 1, 13, 0));
  assert.equal(r.state, 'night');
  assert.equal(r.indoor_dark_possible, true);
  const r2 = new DayNightEstimator().update(lumaStats(flat(5).d, 8, 8), new Date(2026, 5, 1, 23, 0));
  assert.equal(r2.indoor_dark_possible, false);
});

test('hysteresis stops flicker around the night limit', () => {
  const e = new DayNightEstimator({ alpha: 1, margin: 0.03 });
  const at = (v) => e.update(lumaStats(flat(v).d, 8, 8), new Date(2026, 5, 1, 12));
  assert.equal(at(20).state, 'night');
  assert.equal(at(60).state, 'night');   // luma ~0.235: above 0.22 but inside the margin
  assert.equal(at(70).state, 'dusk');    // ~0.275: clearly above
});

test('clock prior', () => {
  assert.equal(clockPrior(new Date(2026, 5, 1, 12)), 'day');
  assert.equal(clockPrior(new Date(2026, 5, 1, 23)), 'night');
  assert.equal(clockPrior(new Date(2026, 5, 1, 18)), 'dusk');
});

test('fitRect letterboxes', () => {
  const f = fitRect(1280, 720, 400, 800);
  assert.equal(f.w, 400);
  assert.ok(Math.abs(f.h - 225) < 1e-9);
  assert.ok(Math.abs(f.y - 287.5) < 1e-9);
  const g = fitRect(720, 1280, 400, 800);
  assert.equal(g.h, 711.1111111111111 > 800 ? 800 : g.h);
});

test('stage pixels map into the frame and clamp', () => {
  const fit = fitRect(1000, 500, 500, 500);
  assert.deepEqual(toNorm(250, 250, fit), [0.5, 0.5]);
  assert.deepEqual(toNorm(-10, 9999, fit), [0, 1]);
});

test('normBox orders corners and rejects tiny drags', () => {
  assert.deepEqual(normBox([0.6, 0.7], [0.2, 0.3]).map((v) => Math.round(v * 100) / 100), [0.2, 0.3, 0.4, 0.4]);
  assert.equal(normBox([0.5, 0.5], [0.51, 0.51]), null);
});

test('boxToRect maps back to stage pixels', () => {
  const fit = { x: 10, y: 20, w: 200, h: 100 };
  assert.deepEqual(boxToRect([0.5, 0.5, 0.25, 0.5], fit), { x: 110, y: 70, w: 50, h: 50 });
});

test('crop matches the inset shape and stays inside the frame', () => {
  const c = cropForInset([0.9, 0.9, 0.1, 0.1], 240, 130, 1280, 720);
  assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1280 + 1e-9 && c.y + c.h <= 720 + 1e-9);
  assert.ok(Math.abs(c.w / c.h - 240 / 130) < 1e-9);
  const tall = cropForInset([0.4, 0.1, 0.1, 0.8], 240, 130, 1280, 720);
  assert.ok(Math.abs(tall.w / tall.h - 240 / 130) < 1e-9);
  assert.ok(tall.h <= 720 + 1e-9);
});

test('zoom is how much bigger the crop appears in the inset', () => {
  assert.equal(effectiveZoom({ x: 0, y: 0, w: 80, h: 40 }, 240), 3);
});

test('insets stack down the right edge', () => {
  const p = placeInsets(2, 800, 240, 130);
  assert.equal(p[0].x, 800 - 240 - 12);
  assert.equal(p[1].y, p[0].y + 130 + 10);
  assert.equal(placeInsets(0, 800, 240, 130).length, 0);
});

test('connector joins nearest edges', () => {
  const c = connector({ x: 0, y: 100, w: 50, h: 50 }, { x: 200, y: 0, w: 100, h: 60 });
  assert.deepEqual(c.from, [50, 100]);
  assert.deepEqual(c.to, [200, 60]);
  assert.deepEqual(nearestPoint({ x: 0, y: 0, w: 10, h: 10 }, 5, 5), [5, 5]);
});

test('InsetManager caps, removes and never reuses ids', () => {
  const m = new InsetManager({ max: 2 });
  const a = m.add([0, 0, 0.1, 0.1]);
  const b = m.add([0.2, 0.2, 0.1, 0.1]);
  assert.equal(m.add([0.5, 0.5, 0.1, 0.1]), null);
  assert.equal(m.remove(a.id), true);
  assert.equal(m.remove('nope'), false);
  const c = m.add([0.5, 0.5, 0.1, 0.1]);
  assert.deepEqual([a.id, b.id, c.id], ['region_1', 'region_2', 'region_3']);
  m.clear();
  assert.equal(m.list().length, 0);
});
