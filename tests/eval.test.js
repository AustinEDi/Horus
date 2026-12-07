import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { iou, parseYolo, matchBoxes, scoreDetections, scoreDistances, scoreText, formatReport } from '../packages/eval/src/index.js';
import { evaluateFolders } from '../tools/eval.mjs';

test('overlap of boxes', () => {
  assert.equal(iou([0, 0, 0.5, 0.5], [0, 0, 0.5, 0.5]), 1);
  assert.equal(iou([0, 0, 0.2, 0.2], [0.5, 0.5, 0.2, 0.2]), 0);
  assert.ok(Math.abs(iou([0, 0, 0.4, 0.4], [0.2, 0, 0.4, 0.4]) - 1 / 3) < 1e-9);
});

test('YOLO lines are read, bad ones counted', () => {
  const r = parseYolo('0 0.5 0.5 0.2 0.4\n\n7 0.5 0.5 0.1 0.1\nx y\n1 0.5 0.5 0 0.2', ['person', 'dog']);
  assert.equal(r.items.length, 1);
  assert.equal(r.bad, 3);
  assert.deepEqual(r.items[0].box.map((v) => Math.round(v * 100) / 100), [0.4, 0.3, 0.2, 0.4]);
});

test('matching is one to one, same label, best overlap first', () => {
  const t = [{ label: 'dog', box: [0.1, 0.1, 0.3, 0.3] }];
  const p = [{ label: 'dog', box: [0.12, 0.1, 0.3, 0.3] }, { label: 'dog', box: [0.1, 0.1, 0.3, 0.3] }, { label: 'cat', box: [0.1, 0.1, 0.3, 0.3] }];
  const m = matchBoxes(p, t);
  assert.equal(m.matched.length, 1);
  assert.ok(Math.abs(m.matched[0].iou - 1) < 1e-9);
  assert.equal(m.falsePositives.length, 2);
  assert.equal(m.misses.length, 0);
});

test('precision, recall and F1 per class and overall', () => {
  const box = [0.1, 0.1, 0.3, 0.3];
  const s = scoreDetections([
    { preds: [{ label: 'dog', box }, { label: 'cat', box: [0.6, 0.6, 0.2, 0.2] }], truths: [{ label: 'dog', box }] },
    { preds: [], truths: [{ label: 'dog', box }] },
  ]);
  assert.deepEqual([s.classes.dog.tp, s.classes.dog.fp, s.classes.dog.fn], [1, 0, 1]);
  assert.equal(s.classes.dog.precision, 1);
  assert.equal(s.classes.dog.recall, 0.5);
  assert.equal(s.classes.cat.precision, 0);
  assert.equal(s.overall.tp, 1);
  assert.equal(s.overall.fp, 1);
  assert.equal(s.overall.fn, 1);
  assert.equal(s.overall.f1, 0.5);
});

test('nothing predicted and nothing true gives no score, not a fake 100 percent', () => {
  const s = scoreDetections([{ preds: [], truths: [] }]);
  assert.equal(s.overall.precision, null);
  assert.equal(s.overall.f1, null);
});

test('distance error summary', () => {
  const d = scoreDistances([{ pred: 4, truth: 5 }, { pred: 3, truth: 3 }, { pred: 6, truth: 5 }, { pred: 2, truth: 0 }]);
  assert.equal(d.n, 3);
  assert.equal(d.median_abs_error_m, 1);
  assert.equal(d.within_20_pct, 1);
  assert.equal(scoreDistances([]).n, 0);
  const near = scoreDistances([{ pred: 2, truth: 4 }, { pred: 3, truth: 4 }]);
  assert.ok(near.bias_pct < 0);
});

test('sign text: exact rate and character error rate, ignoring case and spacing', () => {
  const t = scoreText([{ pred: 'stop', truth: 'STOP' }, { pred: 'ST0P', truth: 'STOP' }, { pred: 'NO  PARKING', truth: 'NO PARKING' }]);
  assert.equal(t.n, 3);
  assert.equal(t.exact_match, 0.667);
  assert.equal(t.char_error_rate, 0.056);
});

test('the report names the weak spots', () => {
  const s = scoreDetections([{ preds: [{ label: 'dog', box: [0, 0, 0.5, 0.5] }], truths: [{ label: 'dog', box: [0, 0, 0.5, 0.5] }] }]);
  const out = formatReport({ detection: s, distance: scoreDistances([{ pred: 4, truth: 5 }]), text: scoreText([{ pred: 'A', truth: 'A' }]) });
  assert.match(out, /dog/);
  assert.match(out, /too near by 20%/);
  assert.match(out, /read exactly/);
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'horus-eval-'));
  const pred = join(root, 'ds'), truth = join(root, 'fixed');
  for (const d of ['labels', 'frames']) mkdirSync(join(pred, d), { recursive: true });
  mkdirSync(truth);
  writeFileSync(join(pred, 'labels', 'classes.txt'), 'dog\nperson\nsign_text');
  writeFileSync(join(pred, 'labels', '000001.txt'), '0 0.3 0.3 0.2 0.2\n1 0.7 0.5 0.2 0.5\n');
  writeFileSync(join(pred, 'labels', '000002.txt'), '2 0.5 0.5 0.2 0.1\n');
  writeFileSync(join(truth, '000001.txt'), '0 0.3 0.3 0.2 0.2\n');          // the person box was wrong: deleted
  writeFileSync(join(truth, '000002.txt'), '2 0.5 0.5 0.2 0.1\n');
  writeFileSync(join(pred, 'frames', '000001.json'), JSON.stringify({ objects: [{ id: 'object_1', label: 'dog', box: [0.2, 0.2, 0.2, 0.2], distance_m: 4 }], people: [{ id: 'person_1', box: [0.6, 0.25, 0.2, 0.5], distance_m: 3 }], signs: [] }));
  writeFileSync(join(pred, 'frames', '000002.json'), JSON.stringify({ objects: [], people: [], signs: [{ id: 'sign_1', text: 'ST0P', box: [0.4, 0.45, 0.2, 0.1] }] }));
  writeFileSync(join(root, 'd.csv'), 'file,id,metres\n000001,object_1,5\n000001,person_1,3\n000009,x,1\n');
  writeFileSync(join(root, 's.csv'), 'file,id,text\n000002,sign_1,STOP\n');
  return { root, pred, truth };
}

test('folders are compared: boxes, distances and signs, with warnings for what could not be used', () => {
  const { root, pred, truth } = fixture();
  const r = evaluateFolders({ pred, truth, distances: join(root, 'd.csv'), signs: join(root, 's.csv') });
  assert.equal(r.detection.images, 2);
  assert.equal(r.detection.classes.person.fp, 1);
  assert.equal(r.detection.overall.tp, 2);
  assert.equal(r.distance.n, 2);
  assert.equal(r.text.n, 1);
  assert.equal(r.text.exact_match, 0);
  assert.ok(r.warnings.some((w) => w.includes('000009')));
});

test('the command line prints a report and fails clearly on bad input', () => {
  const { root, pred, truth } = fixture();
  const out = execFileSync('node', ['tools/eval.mjs', '--pred', pred, '--truth', truth, '--json', join(root, 'o.json')], { encoding: 'utf8' });
  assert.match(out, /ALL/);
  assert.match(out, /Saved/);
  assert.throws(() => execFileSync('node', ['tools/eval.mjs', '--pred', pred], { encoding: 'utf8', stdio: 'pipe' }), /Need --pred/);
});
