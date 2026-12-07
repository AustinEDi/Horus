import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, DEFAULT_PROMPT, cleanDescription, fitSize, pickDevice, dtypeFor, createSyntheticDescriber, createSmolVlmEngine, MODEL_ID } from '../packages/describe/src/index.js';
import { buildSceneFrame, validateSceneFrame } from '../packages/scene-format/src/index.js';
import { toMetadataJsonl } from '../packages/dataset/src/index.js';

test('the prompt forbids identifying people and guessing age, gender or feelings', () => {
  assert.match(DEFAULT_PROMPT, /Do not identify anyone/);
  assert.match(DEFAULT_PROMPT, /age, gender, ethnicity or feelings/);
});

test('a typed question is added, tidied and capped', () => {
  assert.equal(buildPrompt(), DEFAULT_PROMPT);
  assert.ok(buildPrompt('  what is   on the table? ').endsWith('Also answer: what is on the table?'));
  assert.ok(buildPrompt('x'.repeat(500)).length < DEFAULT_PROMPT.length + 230);
});

test('model output is cleaned', () => {
  assert.equal(cleanDescription('Assistant:  A room \n with a chair. <end_of_utterance>'), 'A room with a chair.');
  assert.equal(cleanDescription(null), '');
  const long = 'A dog sits. '.repeat(100);
  const out = cleanDescription(long, 100);
  assert.ok(out.length <= 100 && out.endsWith('.'));
});

test('pictures are shrunk to the model size and never enlarged', () => {
  assert.deepEqual(fitSize(1280, 720, 512), { w: 512, h: 288 });
  assert.deepEqual(fitSize(300, 200, 512), { w: 300, h: 200 });
});

test('device and precision choice', () => {
  assert.equal(pickDevice({ gpu: {} }), 'webgpu');
  assert.equal(pickDevice({}), 'wasm');
  assert.equal(pickDevice(null), 'wasm');
  assert.equal(dtypeFor('webgpu').decoder_model_merged, 'q4');
  assert.equal(dtypeFor('wasm').vision_encoder, 'q8');
});

test('the engine refuses to describe before it is loaded, and names the model', async () => {
  const e = createSmolVlmEngine({ device: 'wasm' });
  assert.equal(MODEL_ID, 'HuggingFaceTB/SmolVLM-256M-Instruct');
  await assert.rejects(() => e.describe({}, 'x'), /not loaded/);
});

test('the synthetic describer streams and returns text', async () => {
  const d = createSyntheticDescriber();
  const seen = [];
  await d.init((p) => seen.push(p));
  const parts = [];
  const text = await d.describe({ width: 640, height: 480 }, 'p', { onToken: (t) => parts.push(t) });
  assert.ok(parts.length > 3);
  assert.match(text, /640 by 480/);
  assert.equal(seen.length, 1);
});

test('a frame with a description validates; an empty one does not', () => {
  const ok = buildSceneFrame({ camera: { facing: 'unknown', width: 1, height: 1 }, scene: { description: 'A room.', model: 'smolvlm-256m' } });
  assert.ok(validateSceneFrame(ok).ok);
  const bad = buildSceneFrame({ camera: { facing: 'unknown', width: 1, height: 1 }, scene: { description: '  ' } });
  assert.equal(validateSceneFrame(bad).ok, false);
  assert.ok(validateSceneFrame(buildSceneFrame({ camera: { facing: 'unknown', width: 1, height: 1 } })).ok);
});

test('the description goes into the dataset metadata next to the template caption', () => {
  const f1 = buildSceneFrame({ camera: { facing: 'unknown', width: 1, height: 1 }, scene: { description: 'A kitchen.', model: 'smolvlm-256m' } });
  const f2 = buildSceneFrame({ camera: { facing: 'unknown', width: 1, height: 1 } });
  const [a, b] = toMetadataJsonl([{ frame: f1 }, { frame: f2 }]).split('\n').map((l) => JSON.parse(l));
  assert.equal(a.description, 'A kitchen.');
  assert.equal(a.description_source, 'smolvlm-256m');
  assert.equal(a.caption_source, 'template');
  assert.equal(b.description, undefined);
});
