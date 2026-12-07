import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeZip, crc32, redactionRegions, pixelateRect, redactImageData, captionFromFrame, SceneMemory,
  annotationsOf, classList, toCoco, toYolo, toMetadataJsonl, privacySummary, toDatasetZip,
} from '../packages/dataset/src/index.js';
import { buildSceneFrame, validateSceneFrame } from '../packages/scene-format/src/index.js';

const frame = (extra = {}) => ({
  ...buildSceneFrame({ t: 5, camera: { facing: 'environment', width: 1280, height: 720 }, timeOfDay: { state: 'night', confidence: 0.9, luma: 0.1 } }),
  objects: [
    { id: 'object_1', label: 'dog', category: 'animal', score: 0.8, box: [0.1, 0.6, 0.15, 0.2], distance_m: 6 },
    { id: 'object_2', label: 'car', category: 'vehicle', score: 0.8, box: [0.6, 0.5, 0.3, 0.25], distance_m: 14 },
  ],
  people: [{ id: 'person_1', label: 'person', score: 0.9, box: [0.4, 0.2, 0.15, 0.6], face_box: [0.44, 0.22, 0.06, 0.1], posture: 'standing', expression: { cues: ['smiling'] }, distance_m: 3.4 }],
  signs: [{ id: 'sign_1', text: 'STOP', kind: 'stop', score: 0.9, box: [0.8, 0.1, 0.08, 0.1] }],
  ...extra,
});

test('faces are covered, and a person with no face found gets the head area covered', () => {
  const r = redactionRegions(frame());
  const face = r.find((x) => x.kind === 'face');
  assert.ok(face.x < 0.44 && face.x + face.w > 0.5);               // padded around the face box
  const noFace = frame({ people: [{ id: 'person_2', label: 'person', box: [0.1, 0.2, 0.2, 0.6] }] });
  const head = redactionRegions(noFace).find((x) => x.kind === 'head');
  assert.ok(head.y <= 0.2 && head.y + head.h > 0.3 && head.y + head.h < 0.45);
});

test('vehicles get a plate band, other things do not', () => {
  const plates = redactionRegions(frame()).filter((x) => x.kind === 'plate');
  assert.equal(plates.length, 1);
  assert.ok(plates[0].y >= 0.5 + 0.25 * 0.6 - 1e-9);
  assert.equal(redactionRegions(frame(), { faces: true, plates: false }).some((x) => x.kind === 'plate'), false);
  assert.equal(redactionRegions(frame(), { faces: false, plates: true }).some((x) => x.kind !== 'plate'), false);
  assert.deepEqual(redactionRegions(frame(), { faces: false, plates: false }), []);
});

test('regions stay inside the picture', () => {
  const edge = frame({ people: [{ id: 'p', label: 'person', box: [0.9, 0, 0.1, 0.5], face_box: [0.95, 0, 0.05, 0.08] }] });
  for (const r of redactionRegions(edge)) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9);
});

test('pixelating removes detail inside the region and leaves the rest', () => {
  const W = 40, H = 40;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; data[i] = (x + y) % 2 ? 255 : 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 255; }
  const outside = data[(5 * W + 5) * 4];
  pixelateRect(data, W, H, { x: 20, y: 20, w: 16, h: 16 });
  const vals = new Set();
  for (let y = 20; y < 36; y++) for (let x = 20; x < 36; x++) vals.add(data[(y * W + x) * 4]);
  assert.ok(vals.size <= 4, `distinct values left: ${vals.size}`);     // checkerboard flattened into a few blocks
  assert.equal(data[(5 * W + 5) * 4], outside);
  assert.equal(data[(20 * W + 20) * 4 + 3], 255);
});

test('pixelating a region that is off the picture does nothing and does not crash', () => {
  const data = new Uint8ClampedArray(10 * 10 * 4).fill(7);
  pixelateRect(data, 10, 10, { x: 50, y: 50, w: 5, h: 5 });
  assert.ok(data.every((v) => v === 7));
});

test('redactImageData applies all regions', () => {
  const img = { width: 20, height: 20, data: new Uint8ClampedArray(20 * 20 * 4) };
  for (let i = 0; i < img.data.length; i += 4) { img.data[i] = i % 8 ? 200 : 20; img.data[i + 3] = 255; }
  assert.equal(redactImageData(img, [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }]), 2);
});

test('captions state only what the frame holds', () => {
  const c = captionFromFrame(frame({ place: { name: 'Old Stone Church', lat: 1, lon: 2, distance_m: 167 } }));
  assert.ok(c.startsWith('It is night.'));
  assert.ok(c.includes('A person, standing, smiling, is ahead about 3.4 m away.'));
  assert.ok(c.includes('A dog is on the left about 6 m away.'));
  assert.ok(c.includes('A car is on the right about 14 m away.'));
  assert.ok(c.includes('A sign on the right reads "STOP".'));
  assert.ok(c.includes('facing Old Stone Church, about 167 m away'));
  assert.ok(!/man|woman|male|female|years|old/.test(c.replace('Old Stone Church', '')));
});

test('captions cope with an empty scene', () => {
  const f = buildSceneFrame({ camera: { facing: 'user', width: 1, height: 1 }, timeOfDay: { state: 'day', confidence: 1, luma: 0.6 } });
  assert.equal(captionFromFrame(f), 'It is daytime.');
});

test('memory tracks what is in view, what was seen before, and forgets on request', () => {
  const m = new SceneMemory();
  m.observe({ t: 0, objects: [{ id: 'object_1', label: 'dog', box: [0, 0, 0.1, 0.1], score: 0.8, distance_m: 6 }], people: [{ id: 'person_1', label: 'person', box: [0, 0, 0.1, 0.1], score: 0.9, distance_m: 3 }], signs: [] });
  m.observe({ t: 2, objects: [], people: [{ id: 'person_1', label: 'person', box: [0, 0, 0.1, 0.1], score: 0.7 }], signs: [{ id: 'sign_1', text: 'STOP', confidence: 0.9, box: [0, 0, 0.1, 0.1] }], place: { name: 'Old Stone Church', distance_m: 150 } });
  assert.deepEqual(m.recent(3, 2).map((i) => i.id), ['person_1', 'sign_1']);     // nearest first, no distance last
  assert.deepEqual(m.gone(3, 2).map((i) => i.id), ['object_1']);
  assert.equal(m.items.get('person_1').frames, 2);
  assert.equal(m.items.get('person_1').last_distance_m, 3);                        // kept from the earlier sighting
  assert.equal(m.items.get('person_1').best_score, 0.9);
  assert.deepEqual(m.summary(3, 2), { in_view_now: 2, objects: 0, people: 1, signs: 1, seen_before: 1, places: 1 });
  assert.equal(m.toJSON().schema, 'scene-memory/1');
  m.clear();
  assert.equal(m.summary(3, 2).in_view_now, 0);
});

test('memory stays small', () => {
  const m = new SceneMemory({ maxItems: 5 });
  for (let i = 0; i < 20; i++) m.observe({ t: i, objects: [{ id: `object_${i}`, label: 'cup', box: [0, 0, 0.1, 0.1], score: 0.5 }] });
  assert.equal(m.items.size, 5);
  assert.ok(m.items.has('object_19'));
});

const sample = (i, f = frame()) => ({ index: i, jpeg: new Uint8Array([0xff, 0xd8, i, 0xff, 0xd9]), width: 640, height: 360, frame: f });

test('annotations, classes and COCO boxes', () => {
  const s = [sample(0)];
  assert.deepEqual(annotationsOf(s[0].frame).map((a) => a.label), ['dog', 'car', 'person', 'sign_text']);
  assert.deepEqual(classList(s), ['car', 'dog', 'person', 'sign_text']);
  const c = toCoco(s);
  assert.equal(c.images[0].file_name, 'images/000001.jpg');
  assert.equal(c.annotations.length, 4);
  const dog = c.annotations.find((a) => a.horus_id === 'object_1');
  assert.deepEqual(dog.bbox, [64, 216, 96, 72]);
  assert.equal(dog.category_id, c.categories.find((x) => x.name === 'dog').id);
  assert.equal(c.categories.find((x) => x.name === 'dog').supercategory, 'animal');
  assert.equal(c.annotations.find((a) => a.horus_id === 'sign_1').text, 'STOP');
});

test('class ids are stable across exports', () => {
  const a = classList([sample(0)]);
  const b = classList([sample(0, frame({ objects: [] })), sample(1)]);
  assert.deepEqual(a, b);
});

test('YOLO labels are centred and normalised', () => {
  const y = toYolo([sample(0)]);
  assert.deepEqual(y.classes, ['car', 'dog', 'person', 'sign_text']);
  const dogLine = y.labels['labels/000001.txt'].split('\n')[0];
  assert.equal(dogLine, '1 0.175000 0.700000 0.150000 0.200000');
  assert.equal(toYolo([sample(0, frame({ objects: [], people: [], signs: [] }))]).labels['labels/000001.txt'], '');
});

test('metadata lines carry the caption and say it came from a template', () => {
  const lines = toMetadataJsonl([sample(0), sample(1)]).split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[1].file_name, 'images/000002.jpg');
  assert.equal(lines[0].caption_source, 'template');
  assert.ok(lines[0].text.startsWith('It is night.'));
});

test('privacy summary counts what was covered', () => {
  const blurred = frame({ privacy: { faces_blurred: true, plates_blurred: true } });
  const open = frame({ privacy: { faces_blurred: false, plates_blurred: true } });
  const s = privacySummary([sample(0, blurred), sample(1, open), sample(2, frame({ people: [], privacy: { faces_blurred: false, plates_blurred: false } }))]);
  assert.deepEqual(s, { samples: 3, faces_blurred: 1, plates_blurred: 2, samples_with_people: 2, samples_with_people_and_visible_faces: 1 });
});

test('the zip is a valid archive with every file', () => {
  const z = toDatasetZip([sample(0, frame({ privacy: { faces_blurred: true, plates_blurred: true } }))]);
  assert.equal(z[0], 0x50); assert.equal(z[1], 0x4b);
  const text = new TextDecoder('latin1').decode(z);
  for (const name of ['images/000001.jpg', 'frames/000001.json', 'annotations.json', 'labels/000001.txt', 'labels/classes.txt', 'data.yaml', 'metadata.jsonl', 'README.md']) {
    assert.ok(text.includes(name), `missing ${name}`);
  }
  assert.equal(text.includes('end of central'), false);
  assert.equal(z[z.length - 22], 0x50);                                           // end-of-central-directory record
});

test('crc32 of a known string', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('zip rejects dangerous file names', () => {
  assert.throws(() => makeZip({ '../evil': 'x' }), RangeError);
  assert.throws(() => makeZip({ '/abs': 'x' }), RangeError);
});

test('privacy and redactions travel inside the frame JSON and the frame still validates', () => {
  const f = frame({ privacy: { faces_blurred: true, plates_blurred: true }, redactions: [{ kind: 'face', x: 0.4, y: 0.2, w: 0.1, h: 0.1 }] });
  assert.equal(validateSceneFrame(f).ok, true);
});
