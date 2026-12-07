// How good are Horus's boxes, distances and sign readings?  Compare a Horus dataset against your corrected copy.
//
//   node tools/eval.mjs --pred ~/dataset --truth ~/dataset-fixed/labels [--distances d.csv] [--signs s.csv] [--iou 0.5] [--json out.json]
//
// --pred      the folder you unzipped from "Download dataset" (it holds labels/ and frames/)
// --truth     a folder of YOLO .txt files you corrected, with the same file names (000001.txt ...). Only pictures that
//             have a file here are scored, so you can correct a few at a time. A classes.txt here is used if present.
// --distances CSV with lines  file,id,metres   e.g.  000001,person_1,3.5   (a tape-measured distance)
// --signs     CSV with lines  file,id,text     e.g.  000002,sign_1,STOP    (what the sign really says)
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseYolo, scoreDetections, scoreDistances, scoreText, formatReport } from '../packages/eval/src/index.js';

const read = (p) => readFileSync(p, 'utf8');
const stemOf = (f) => f.replace(/\.[^.]+$/, '');

function readCsv(path) {
  return read(path).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !/^file\s*,/i.test(l)).map((l) => {
    const a = l.indexOf(','), b = l.indexOf(',', a + 1);
    if (a < 0 || b < 0) throw new Error(`Bad line in ${path}: "${l}". Expected file,id,value`);
    return { file: l.slice(0, a).trim(), id: l.slice(a + 1, b).trim(), value: l.slice(b + 1).trim().replace(/^"|"$/g, '') };
  });
}

export function evaluateFolders({ pred, truth, distances, signs, minIou = 0.5 }) {
  const predClasses = read(join(pred, 'labels', 'classes.txt')).split('\n').map((s) => s.trim()).filter(Boolean);
  const truthClassesPath = join(truth, 'classes.txt');
  const truthClasses = existsSync(truthClassesPath) ? read(truthClassesPath).split('\n').map((s) => s.trim()).filter(Boolean) : predClasses;
  const files = readdirSync(truth).filter((f) => /^\d+\.txt$/.test(f)).sort();
  if (!files.length) throw new Error(`No label files like 000001.txt found in ${truth}`);
  const images = [];
  const warnings = [];
  for (const f of files) {
    const s = stemOf(f);
    const predPath = join(pred, 'labels', f);
    if (!existsSync(predPath)) { warnings.push(`${f}: no matching file in ${pred}/labels, skipped`); continue; }
    const p = parseYolo(read(predPath), predClasses), t = parseYolo(read(join(truth, f)), truthClasses);
    if (p.bad || t.bad) warnings.push(`${f}: ${p.bad + t.bad} unreadable label line(s) ignored`);
    images.push({ preds: p.items, truths: t.items });
  }
  const result = { detection: scoreDetections(images, { minIou }), warnings };
  const frameOf = (s) => {
    const p = join(pred, 'frames', `${s}.json`);
    return existsSync(p) ? JSON.parse(read(p)) : null;
  };
  if (distances) {
    const pairs = [];
    for (const r of readCsv(distances)) {
      const fr = frameOf(r.file);
      const e = fr && [...(fr.objects ?? []), ...(fr.people ?? [])].find((x) => x.id === r.id);
      if (!e || e.distance_m === undefined) { warnings.push(`distance ${r.file} ${r.id}: no estimate in the frame, skipped`); continue; }
      pairs.push({ pred: e.distance_m, truth: Number(r.value) });
    }
    result.distance = scoreDistances(pairs);
  }
  if (signs) {
    const pairs = [];
    for (const r of readCsv(signs)) {
      const fr = frameOf(r.file);
      const e = fr?.signs?.find((x) => x.id === r.id);
      if (!e) { warnings.push(`sign ${r.file} ${r.id}: not in the frame, skipped`); continue; }
      pairs.push({ pred: e.text, truth: r.value });
    }
    result.text = scoreText(pairs);
  }
  return result;
}

function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`Unexpected "${argv[i]}". Use --pred, --truth, --distances, --signs, --iou, --json.`);
    opt[argv[i].slice(2)] = argv[i + 1];
  }
  if (!opt.pred || !opt.truth) throw new Error('Need --pred <dataset folder> and --truth <corrected labels folder>.');
  const res = evaluateFolders({ pred: opt.pred, truth: opt.truth, distances: opt.distances, signs: opt.signs, minIou: opt.iou ? Number(opt.iou) : 0.5 });
  console.log(formatReport(res));
  for (const w of res.warnings) console.log(`note: ${w}`);
  if (opt.json) { writeFileSync(opt.json, JSON.stringify(res, null, 2)); console.log(`Saved ${opt.json}`); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
}
