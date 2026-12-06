import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanText, looksLikeText, dedupeReads, linesFromTesseract, filterLines, toFrameBoxes, dropInside,
  classifySign, SIGN_KINDS, SignTracker, levenshtein, textSimilarity, createSyntheticOcr,
} from '../packages/signs/src/index.js';
import { buildSceneFrame, validateSceneFrame } from '../packages/scene-format/src/index.js';

test('text is cleaned and noise is rejected', () => {
  assert.equal(cleanText('  NO \n  PARKING\u0007 '), 'NO PARKING');
  assert.equal(looksLikeText('STOP'), true);
  assert.equal(looksLikeText('#%@~'), false);
  assert.equal(looksLikeText('a'), false);
  assert.equal(looksLikeText('--a--'), false);
  assert.equal(looksLikeText('Exit 12'), true);
});

test('lines come out of any Tesseract result shape', () => {
  const line = (text, c, x0, y0, x1, y1) => ({ text, confidence: c, bbox: { x0, y0, x1, y1 } });
  const a = linesFromTesseract({ lines: [line('STOP', 96, 10, 20, 110, 70)] });
  assert.deepEqual(a[0], { text: 'STOP', confidence: 0.96, box: { x: 10, y: 20, w: 100, h: 50 } });
  const b = linesFromTesseract({ blocks: [{ paragraphs: [{ lines: [line('EXIT', 80, 0, 0, 50, 20)] }] }] });
  assert.equal(b[0].text, 'EXIT');
  const c = linesFromTesseract({ words: [line('HELLO', 70, 0, 0, 40, 10)] });
  assert.equal(c.length, 1);
  assert.deepEqual(linesFromTesseract({}), []);
  assert.deepEqual(linesFromTesseract(null), []);
  assert.deepEqual(linesFromTesseract({ lines: [line('X', 90, 5, 5, 5, 9)] }), []);   // zero width
});

test('low confidence and junk lines are filtered', () => {
  const l = (text, confidence) => ({ text, confidence, box: { x: 0, y: 0, w: 1, h: 1 } });
  const out = filterLines([l('STOP', 0.9), l('blurry', 0.3), l('#%@~', 0.95)]);
  assert.deepEqual(out.map((x) => x.text), ['STOP']);
});

test('boxes map from the canvas back into the full frame', () => {
  const lines = [{ text: 'A1', confidence: 1, box: { x: 50, y: 25, w: 100, h: 50 } }];
  const full = toFrameBoxes(lines, 200, 100);
  assert.deepEqual(full[0].box, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  const crop = toFrameBoxes(lines, 200, 100, { x: 0.5, y: 0.5, w: 0.4, h: 0.2 });
  assert.ok(Math.abs(crop[0].box.x - 0.6) < 1e-9);
  assert.ok(Math.abs(crop[0].box.y - 0.55) < 1e-9);
  assert.ok(Math.abs(crop[0].box.w - 0.2) < 1e-9);
  assert.ok(Math.abs(crop[0].box.h - 0.1) < 1e-9);
});

test('boxes that run off the picture are clipped, and ones fully outside vanish', () => {
  const l = (x) => ({ text: 'AB', confidence: 1, box: { x, y: 0, w: 50, h: 10 } });
  const out = toFrameBoxes([l(180), l(400)], 200, 100);
  assert.equal(out.length, 1);
  assert.ok(out[0].box.x + out[0].box.w <= 1 + 1e-9);
});

test('text on people and vehicles is dropped', () => {
  const lines = [
    { text: 'ABC 123', confidence: 1, box: { x: 0.42, y: 0.62, w: 0.06, h: 0.03 } },   // on the car
    { text: 'STOP', confidence: 1, box: { x: 0.8, y: 0.2, w: 0.08, h: 0.05 } },
  ];
  const kept = dropInside(lines, [{ x: 0.3, y: 0.5, w: 0.3, h: 0.25 }]);
  assert.deepEqual(kept.map((l) => l.text), ['STOP']);
  assert.equal(dropInside(lines, []).length, 2);
});

test('sign kinds', () => {
  assert.equal(classifySign('STOP'), 'stop');
  assert.equal(classifySign('Speed limit 60'), 'speed_limit');
  assert.equal(classifySign('60 km/h'), 'speed_limit');
  assert.equal(classifySign('NO PARKING'), 'prohibition');
  assert.equal(classifySign('No Entry'), 'prohibition');
  assert.equal(classifySign('DANGER HIGH VOLTAGE'), 'warning');
  assert.equal(classifySign('Exit'), 'direction');
  assert.equal(classifySign('Open'), 'info');
  assert.equal(classifySign('12'), 'number');
  assert.equal(classifySign('Mama Joy Bakery'), 'text');
  assert.ok(SIGN_KINDS.includes(classifySign('anything')));
});

test('string distance', () => {
  assert.equal(levenshtein('stop', 'st0p'), 1);
  assert.equal(levenshtein('', 'abc'), 3);
  assert.equal(textSimilarity('STOP', 'st0p'), 0.75);
  assert.equal(textSimilarity('', ''), 0);
});

const read = (text, x = 0.4, y = 0.3, confidence = 0.9) => ({ text, confidence, box: { x, y, w: 0.1, h: 0.05 }, kind: classifySign(text) });

test('signs keep their ids across reads, even with an OCR slip', () => {
  const tr = new SignTracker();
  assert.equal(tr.update([read('STOP')], 0)[0].id, 'sign_1');
  const again = tr.update([read('ST0P', 0.41, 0.31)], 2);
  assert.equal(again.length, 1);
  assert.equal(again[0].id, 'sign_1');
  assert.equal(again[0].reads, 2);
});

test('two different signs get two ids, and the same text elsewhere is still the same sign', () => {
  const tr = new SignTracker();
  tr.update([read('STOP'), read('NO PARKING', 0.1, 0.6)], 0);
  const r = tr.update([read('NO PARKING', 0.12, 0.6), read('STOP')], 1);
  assert.deepEqual(r.map((s) => s.id).sort(), ['sign_1', 'sign_2']);
});

test('old signs are forgotten and ids are not reused', () => {
  const tr = new SignTracker({ maxAgeS: 10 });
  tr.update([read('STOP')], 0);
  assert.equal(tr.update([], 20).length, 0);
  assert.equal(tr.update([read('STOP')], 21)[0].id, 'sign_2');
  tr.clear();
  assert.equal(tr.list().length, 0);
  assert.equal(tr.update([read('EXIT', 0.2, 0.2)], 22)[0].id, 'sign_3');
});

test('the better read of the text wins', () => {
  const tr = new SignTracker();
  tr.update([read('ST0P', 0.4, 0.3, 0.6)], 0);
  assert.equal(tr.update([read('STOP', 0.4, 0.3, 0.95)], 1)[0].text, 'STOP');
});

test('the synthetic reader gives lines the filters then clean up', async () => {
  const ocr = createSyntheticOcr();
  const lines = await ocr.read({ width: 400, height: 200 });
  const kept = filterLines(lines);
  assert.deepEqual(kept.map((l) => l.text), ['STOP', 'NO PARKING']);
});

test('sign entries validate', () => {
  const f = buildSceneFrame({ camera: { facing: 'user', width: 1, height: 1 }, timeOfDay: { state: 'day', confidence: 1, luma: 0.5 } });
  f.signs = [{ id: 'sign_1', text: 'STOP', kind: 'stop', score: 0.96, box: [0.4, 0.3, 0.1, 0.05], read_t: 12.3, distance_m: 6.8 }];
  assert.equal(validateSceneFrame(f).ok, true);
  f.signs[0].kind = 'banana'; f.signs[0].text = '';
  assert.equal(validateSceneFrame(f).errors.length, 2);
});

test('the same text read twice in one place counts once', () => {
  const r = (c, x = 0.4) => ({ text: 'STOP', confidence: c, box: { x, y: 0.3, w: 0.1, h: 0.05 } });
  const out = dedupeReads([r(0.8), r(0.95, 0.41), r(0.9, 0.8)]);
  assert.equal(out.length, 2);
  assert.equal(out[0].confidence, 0.95);
});

test('a slipped read does not change what kind of sign it is', () => {
  const tr = new SignTracker();
  tr.update([read('STOP', 0.4, 0.3, 0.96)], 0);
  const s = tr.update([read('ST0P', 0.4, 0.3, 0.9)], 1)[0];
  assert.equal(s.text, 'STOP');
  assert.equal(s.kind, 'stop');
});
