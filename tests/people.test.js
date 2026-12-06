import test from 'node:test';
import assert from 'node:assert/strict';
import {
  headPoseFromMatrix, matrixFromHeadPose, faceMeasures, expressionCues, facingFrom, smoothMeasures, FACING_TEXT,
  postureFromBox, matchFaces, noAttributes, validateAttributes, AGE_BANDS, createSyntheticFaceDetector,
} from '../packages/people/src/index.js';
import { estimateDistance, personDistance, formatDistance } from '../packages/detect/src/index.js';
import { buildSceneFrame, validateSceneFrame } from '../packages/scene-format/src/index.js';

const near = (a, b, e = 0.01) => Math.abs(a - b) < e;

test('head pose round trips through the matrix', () => {
  const p = headPoseFromMatrix(matrixFromHeadPose({ yaw: 30, pitch: -10, roll: 5 }));
  assert.ok(near(p.yaw, 30, 0.01) && near(p.pitch, -10, 0.01) && near(p.roll, 5, 0.01));
  assert.equal(headPoseFromMatrix(null), null);
  assert.equal(headPoseFromMatrix([1, 2]), null);
});

test('cues from blendshapes', () => {
  assert.deepEqual(expressionCues(faceMeasures({})), ['neutral']);
  const m = faceMeasures({ mouthSmileLeft: 0.8, mouthSmileRight: 0.7, jawOpen: 0.5, browInnerUp: 0.9, browOuterUpLeft: 0.8, browOuterUpRight: 0.8 });
  assert.deepEqual(expressionCues(m), ['smiling', 'mouth open', 'brows raised']);
  assert.deepEqual(expressionCues(faceMeasures({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 })), ['eyes closed']);
  assert.deepEqual(expressionCues(faceMeasures({ mouthFrownLeft: 0.6, mouthFrownRight: 0.6 })), ['frowning']);
});

test('facing from head yaw', () => {
  assert.equal(facingFrom({ yaw: 5 }), 'toward_camera');
  assert.equal(facingFrom({ yaw: -40 }), 'sideways');
  assert.equal(facingFrom({ yaw: 80 }), 'away');
  assert.equal(facingFrom(null), 'unknown');
  assert.equal(FACING_TEXT.toward_camera, 'facing camera');
});

test('cue smoothing settles towards the new value', () => {
  assert.deepEqual(smoothMeasures(null, { smile: 1 }), { smile: 1 });
  assert.equal(smoothMeasures({ smile: 0 }, { smile: 1 }, 0.5).smile, 0.5);
});

test('posture from the box shape', () => {
  const p = (w, h, y = 0.1) => postureFromBox({ x: 0.3, y, w, h }, 1000, 1000).posture;
  assert.equal(p(0.2, 0.6), 'standing');
  assert.equal(p(0.3, 0.45), 'sitting');
  assert.equal(p(0.6, 0.3), 'lying');
  assert.equal(p(0.3, 0.3), 'unknown');
  const cut = postureFromBox({ x: 0.3, y: 0.5, w: 0.2, h: 0.5 }, 1000, 1000);
  assert.equal(cut.posture, 'unknown');
  assert.equal(cut.partial, true);
});

test('posture uses the real picture shape, not the 0..1 shape', () => {
  // 0.3 wide x 0.5 high in a 16:9 picture is 480 x 360 px: wider than tall
  assert.notEqual(postureFromBox({ x: 0.3, y: 0.2, w: 0.3, h: 0.5 }, 1600, 900).posture, 'standing');
});

test('faces go to the person whose box holds them, each face once', () => {
  const people = [
    { box: { x: 0.1, y: 0.2, w: 0.2, h: 0.7 } },
    { box: { x: 0.6, y: 0.2, w: 0.2, h: 0.7 } },
  ];
  const faces = [
    { box: { x: 0.66, y: 0.22, w: 0.08, h: 0.1 } },
    { box: { x: 0.15, y: 0.22, w: 0.08, h: 0.1 } },
    { box: { x: 0.15, y: 0.7, w: 0.05, h: 0.05 } },   // low on the body: not a face of this person
  ];
  assert.deepEqual(matchFaces(people, faces), [1, 0]);
  assert.deepEqual(matchFaces(people, []), [null, null]);
});

test('one face is never given to two people', () => {
  const people = [{ box: { x: 0.1, y: 0.2, w: 0.3, h: 0.7 } }, { box: { x: 0.2, y: 0.2, w: 0.3, h: 0.7 } }];
  const r = matchFaces(people, [{ box: { x: 0.25, y: 0.22, w: 0.08, h: 0.1 } }]);
  assert.equal(r.filter((v) => v !== null).length, 1);
});

test('attributes are off until a classifier is installed', () => {
  assert.equal(noAttributes.installed, false);
  assert.equal(noAttributes.estimate(), null);
  assert.equal(validateAttributes({ age_range: 'adult', age_confidence: 0.4 }).ok, true);
  assert.equal(validateAttributes({ age_range: 'wizard', age_confidence: 0.4 }).ok, false);
  assert.equal(validateAttributes({ presentation: 'unclear', presentation_confidence: 2 }).ok, false);
  assert.equal(AGE_BANDS.length, 4);
});

test('a face gives a distance when the body is cut off', () => {
  const body = estimateDistance({ label: 'person', box: { x: 0.4, y: 0.5, w: 0.3, h: 0.5 }, vw: 1280, vh: 720 });
  const face = estimateDistance({ label: 'face', box: { x: 0.5, y: 0.52, w: 0.08, h: 0.14 }, vw: 1280, vh: 720 });
  assert.equal(body.min_only, true);
  const d = personDistance(body, face);
  assert.equal(d.basis, 'face');
  assert.equal(d.min_only, false);
  assert.ok(formatDistance(d).startsWith('~'));
  assert.equal(personDistance(body, null).min_only, true);
  const whole = estimateDistance({ label: 'person', box: { x: 0.4, y: 0.1, w: 0.1, h: 0.6 }, vw: 1280, vh: 720 });
  assert.equal(personDistance(whole, face).basis, 'size');
  assert.equal(personDistance(null, null), null);
});

test('people entries with cues validate; bad ones do not', () => {
  const f = buildSceneFrame({ camera: { facing: 'user', width: 1, height: 1 }, timeOfDay: { state: 'day', confidence: 1, luma: 0.5 } });
  f.people = [{
    id: 'person_1', label: 'person', score: 0.9, box: [0.1, 0.1, 0.3, 0.8], face_box: [0.2, 0.12, 0.1, 0.1],
    facing: 'toward_camera', posture: 'standing', posture_confidence: 0.8,
    expression: { cues: ['smiling'], smile: 0.6 }, head: { yaw: 3, pitch: 1, roll: 0 },
  }];
  assert.equal(validateSceneFrame(f).ok, true);
  f.people[0].facing = 'up'; f.people[0].posture = 'flying'; f.people[0].expression = { cues: [1] };
  f.people[0].age_range = 'ancient'; f.people[0].head = { yaw: 1 };
  assert.equal(validateSceneFrame(f).errors.length, 5);
});

test('the synthetic face detector gives a face in the upper part of the synthetic person', () => {
  const d = createSyntheticFaceDetector();
  const out = d.detect(null, 3000);
  assert.equal(out.length, 1);
  assert.ok(out[0].box.y < 0.4);
  assert.ok(headPoseFromMatrix(out[0].matrix));
});
