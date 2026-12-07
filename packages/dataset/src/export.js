import { makeZip } from './zip.js';
import { captionFromFrame } from './caption.js';
import { categoryOf } from '../../detect/src/labels.js';

/**
 * Sample shape: { index, jpeg: Uint8Array, width, height, frame: scene-frame/1 (with privacy and redactions) }.
 * Each sample's boxes are the picture's own normalised boxes, so they stay right whatever size the picture was saved at.
 */

const SIGN_CLASS = 'sign_text';
const imageName = (i) => `${String(i + 1).padStart(6, '0')}.jpg`;
const stem = (i) => String(i + 1).padStart(6, '0');

/** Everything with a box in a frame, as { label, box: [x,y,w,h], id, distance_m }. People are class "person". */
export function annotationsOf(frame) {
  const out = [];
  for (const o of frame.objects ?? []) out.push({ label: o.label, box: o.box, id: o.id, distance_m: o.distance_m });
  for (const p of frame.people ?? []) out.push({ label: 'person', box: p.box, id: p.id, distance_m: p.distance_m });
  for (const s of frame.signs ?? []) out.push({ label: SIGN_CLASS, box: s.box, id: s.id, text: s.text });
  return out;
}

/** Class names, the same in every export: sorted, so ids do not change from one export to the next. */
export function classList(samples) {
  const set = new Set();
  for (const s of samples) for (const a of annotationsOf(s.frame)) set.add(a.label);
  return [...set].sort();
}

export function toCoco(samples, { description = 'Horus dataset' } = {}) {
  const classes = classList(samples);
  const catId = new Map(classes.map((c, i) => [c, i + 1]));
  const images = [];
  const annotations = [];
  samples.forEach((s, i) => {
    images.push({ id: i + 1, file_name: `images/${imageName(i)}`, width: s.width, height: s.height, time_s: s.frame.t });
    for (const a of annotationsOf(s.frame)) {
      const [x, y, w, h] = a.box;
      annotations.push({
        id: annotations.length + 1, image_id: i + 1, category_id: catId.get(a.label),
        bbox: [x * s.width, y * s.height, w * s.width, h * s.height].map((v) => Math.round(v * 10) / 10),
        area: Math.round(w * s.width * h * s.height * 10) / 10, iscrowd: 0,
        horus_id: a.id, ...(a.distance_m !== undefined ? { distance_m: a.distance_m } : {}), ...(a.text ? { text: a.text } : {}),
      });
    }
  });
  return {
    info: { description, version: '1', year: new Date().getFullYear() },
    images, annotations,
    categories: classes.map((name, i) => ({ id: i + 1, name, supercategory: name === SIGN_CLASS ? 'sign' : categoryOf(name) })),
  };
}

export function toYolo(samples) {
  const classes = classList(samples);
  const idx = new Map(classes.map((c, i) => [c, i]));
  const labels = {};
  samples.forEach((s, i) => {
    labels[`labels/${stem(i)}.txt`] = annotationsOf(s.frame).map((a) => {
      const [x, y, w, h] = a.box;
      return `${idx.get(a.label)} ${(x + w / 2).toFixed(6)} ${(y + h / 2).toFixed(6)} ${w.toFixed(6)} ${h.toFixed(6)}`;
    }).join('\n');
  });
  return { labels, classes };
}

/** One line per picture in the layout Hugging Face "imagefolder" datasets read: file_name plus text. */
export function toMetadataJsonl(samples) {
  return samples.map((s, i) => JSON.stringify({
    file_name: `images/${imageName(i)}`, text: captionFromFrame(s.frame), caption_source: 'template',
    ...(s.frame.scene?.description ? { description: s.frame.scene.description, description_source: s.frame.scene.model ?? 'model' } : {}),
  })).join('\n');
}

export function privacySummary(samples) {
  const n = samples.length;
  const facesBlurred = samples.filter((s) => s.frame.privacy?.faces_blurred).length;
  const platesBlurred = samples.filter((s) => s.frame.privacy?.plates_blurred).length;
  const people = samples.filter((s) => (s.frame.people ?? []).length > 0).length;
  const unblurredWithPeople = samples.filter((s) => (s.frame.people ?? []).length > 0 && !s.frame.privacy?.faces_blurred).length;
  return { samples: n, faces_blurred: facesBlurred, plates_blurred: platesBlurred, samples_with_people: people, samples_with_people_and_visible_faces: unblurredWithPeople };
}

const README = (p) => `# Horus dataset

${p.samples} pictures, each with a scene description.

- images/        JPEG pictures (faces pixelated unless noted below)
- frames/        one scene-frame/1 JSON per picture: objects, people cues, signs, place, time of day, distances
- labels/        YOLO box labels (classes.txt, data.yaml)
- annotations.json   COCO boxes
- metadata.jsonl     picture file name plus a caption made by a fixed template (caption_source: template); a description field too when the on-device Describe model was used
- captions and frames never contain names, identities, ages or genders

## Privacy
- Pictures with faces pixelated: ${p.faces_blurred} of ${p.samples}
- Pictures with number plates covered: ${p.plates_blurred} of ${p.samples}
- Pictures with a person: ${p.samples_with_people}; of those, with faces left visible: ${p.samples_with_people_and_visible_faces}
- If you share or publish this dataset, check the pictures first. Pixelating is done on a best-effort basis from detected boxes, so a missed face stays visible.

## Notes
- Distances are estimates from object size (about 20 to 40 percent off).
- Boxes in frames/ are normalised 0..1. Boxes in annotations.json are pixels.
- Scene frames are from the last detection and can lag the picture by a fraction of a second.
`;

/** Everything as one zip (Uint8Array). */
export function toDatasetZip(samples, { description } = {}) {
  const files = {};
  samples.forEach((s, i) => {
    files[`images/${imageName(i)}`] = s.jpeg;
    files[`frames/${stem(i)}.json`] = JSON.stringify({ ...s.frame, image: { file: `images/${imageName(i)}`, width: s.width, height: s.height }, caption: captionFromFrame(s.frame), caption_source: 'template' }, null, 2);
  });
  files['annotations.json'] = JSON.stringify(toCoco(samples, { description }), null, 2);
  const y = toYolo(samples);
  Object.assign(files, y.labels);
  files['labels/classes.txt'] = y.classes.join('\n');
  files['data.yaml'] = `path: .\ntrain: images\nval: images\nnames:\n${y.classes.map((c, i) => `  ${i}: ${c}`).join('\n')}\n`;
  files['metadata.jsonl'] = toMetadataJsonl(samples);
  files['README.md'] = README(privacySummary(samples));
  return makeZip(files);
}
