// scene-frame/1: what Horus knows about one moment, as plain JSON a robot or a training script can read.
// Boxes are normalised [x, y, w, h] in 0..1 of the camera frame (origin top-left), so they survive any resolution.

export const SCENE_SCHEMA = 'scene-frame/1';
export const FACINGS = ['user', 'environment', 'unknown'];
export const TIMES_OF_DAY = ['day', 'dusk', 'night'];
export const PERSON_FACINGS = ['toward_camera', 'sideways', 'away', 'unknown'];
export const POSTURES = ['standing', 'sitting', 'lying', 'unknown'];
export const AGE_BANDS = ['child', 'teen', 'adult', 'older_adult'];
export const PRESENTATIONS = ['feminine', 'masculine', 'unclear'];
export const SIGN_KINDS = ['stop', 'speed_limit', 'prohibition', 'warning', 'direction', 'info', 'number', 'text'];
export const PLACE_SOURCES = ['wikipedia', 'osm', 'wikipedia+osm', 'cloud'];
export const CATEGORIES = ['person', 'animal', 'vehicle', 'street', 'object'];

export function buildSceneFrame({
  t = 0, at = null, camera, timeOfDay, scene = null,
  objects = [], people = [], signs = [], place = null, insets = [],
} = {}) {
  return {
    schema: SCENE_SCHEMA,
    t,
    at,
    camera: {
      facing: camera?.facing ?? 'unknown',
      width: camera?.width ?? 0,
      height: camera?.height ?? 0,
      ...(camera?.heading_deg !== undefined ? { heading_deg: camera.heading_deg } : {}),
      ...(camera?.pitch_deg !== undefined ? { pitch_deg: camera.pitch_deg } : {}),
    },
    time_of_day: timeOfDay ?? { state: 'day', confidence: 0, luma: 0, clock: null, indoor_dark_possible: false },
    scene,
    objects,
    people,
    signs,
    place,
    insets,
  };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateBox(box, path, errors) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(isNum)) {
    errors.push(`${path}: box must be [x, y, w, h] numbers`);
    return;
  }
  const [x, y, w, h] = box;
  if (w <= 0 || h <= 0) errors.push(`${path}: box needs a positive width and height`);
  if (x < -1e-6 || y < -1e-6 || x + w > 1 + 1e-6 || y + h > 1 + 1e-6) errors.push(`${path}: box is outside the frame (0..1)`);
}

function validateEntries(list, key, errors, extra) {
  if (!Array.isArray(list)) { errors.push(`${key} must be an array`); return; }
  const seen = new Set();
  list.forEach((item, i) => {
    const p = `${key}[${i}]`;
    if (typeof item?.id !== 'string' || !item.id) errors.push(`${p}: needs an id`);
    else if (seen.has(item.id)) errors.push(`${p}: duplicate id ${item.id}`);
    else seen.add(item.id);
    validateBox(item?.box, `${p}.box`, errors);
    if (item?.distance_m !== undefined && item.distance_m !== null && (!isNum(item.distance_m) || item.distance_m < 0)) {
      errors.push(`${p}: distance_m must be a number >= 0`);
    }
    if (item?.distance_uncertainty_m !== undefined && item.distance_uncertainty_m !== null && (!isNum(item.distance_uncertainty_m) || item.distance_uncertainty_m < 0)) {
      errors.push(`${p}: distance_uncertainty_m must be a number >= 0`);
    }
    if (item?.score !== undefined && (!isNum(item.score) || item.score < 0 || item.score > 1)) errors.push(`${p}: score must be 0..1`);
    if (item?.face_box !== undefined && item.face_box !== null) validateBox(item.face_box, `${p}.face_box`, errors);
    if (extra) extra(item, p, errors);
  });
}

export function validateSceneFrame(frame) {
  const errors = [];
  if (!frame || typeof frame !== 'object') return { ok: false, errors: ['frame must be an object'] };
  if (frame.schema !== SCENE_SCHEMA) errors.push(`schema must be ${SCENE_SCHEMA}`);
  if (!isNum(frame.t)) errors.push('t must be a number');
  if (!FACINGS.includes(frame.camera?.facing)) errors.push(`camera.facing must be one of ${FACINGS.join(', ')}`);
  for (const k of ['width', 'height']) {
    if (!Number.isInteger(frame.camera?.[k]) || frame.camera[k] < 0) errors.push(`camera.${k} must be a whole number >= 0`);
  }
  for (const k of ['heading_deg', 'pitch_deg']) {
    const v = frame.camera?.[k];
    if (v !== undefined && v !== null && !isNum(v)) errors.push(`camera.${k} must be a number or null`);
  }
  const pl = frame.place;
  if (pl !== null && pl !== undefined) {
    if (typeof pl.name !== 'string' || !pl.name) errors.push('place.name is required');
    if (!isNum(pl.lat) || pl.lat < -90 || pl.lat > 90) errors.push('place.lat must be -90..90');
    if (!isNum(pl.lon) || pl.lon < -180 || pl.lon > 180) errors.push('place.lon must be -180..180');
    if (pl.source !== undefined && !PLACE_SOURCES.includes(pl.source)) errors.push(`place.source must be one of ${PLACE_SOURCES.join(', ')}`);
    if (pl.distance_m !== undefined && (!isNum(pl.distance_m) || pl.distance_m < 0)) errors.push('place.distance_m must be a number >= 0');
    if (pl.confidence !== undefined && (!isNum(pl.confidence) || pl.confidence < 0 || pl.confidence > 1)) errors.push('place.confidence must be 0..1');
  }
  const sc = frame.scene;
  if (sc !== null && sc !== undefined) {
    if (typeof sc !== 'object' || typeof sc.description !== 'string' || !sc.description.trim()) errors.push('scene.description must be text');
    else if (sc.model !== undefined && typeof sc.model !== 'string') errors.push('scene.model must be text');
  }
  const tod = frame.time_of_day;
  if (!TIMES_OF_DAY.includes(tod?.state)) errors.push(`time_of_day.state must be one of ${TIMES_OF_DAY.join(', ')}`);
  if (!isNum(tod?.confidence) || tod.confidence < 0 || tod.confidence > 1) errors.push('time_of_day.confidence must be 0..1');
  validateEntries(frame.objects, 'objects', errors, (o, p, e) => {
    if (typeof o?.label !== 'string' || !o.label) e.push(`${p}: needs a label`);
    if (o?.category !== undefined && !CATEGORIES.includes(o.category)) e.push(`${p}: category must be one of ${CATEGORIES.join(', ')}`);
  });
  validateEntries(frame.people, 'people', errors, (q, p, e) => {
    if (q?.facing !== undefined && !PERSON_FACINGS.includes(q.facing)) e.push(`${p}: facing must be one of ${PERSON_FACINGS.join(', ')}`);
    if (q?.posture !== undefined && !POSTURES.includes(q.posture)) e.push(`${p}: posture must be one of ${POSTURES.join(', ')}`);
    if (q?.expression !== undefined) {
      if (!Array.isArray(q.expression?.cues) || !q.expression.cues.every((c) => typeof c === 'string')) e.push(`${p}: expression.cues must be an array of text`);
    }
    if (q?.head !== undefined && q.head !== null && !['yaw', 'pitch', 'roll'].every((k) => isNum(q.head[k]))) e.push(`${p}: head needs yaw, pitch and roll numbers`);
    if (q?.age_range !== undefined && !AGE_BANDS.includes(q.age_range)) e.push(`${p}: age_range must be one of ${AGE_BANDS.join(', ')}`);
    if (q?.presentation !== undefined && !PRESENTATIONS.includes(q.presentation)) e.push(`${p}: presentation must be one of ${PRESENTATIONS.join(', ')}`);
    if (q?.label !== undefined && q.label !== 'person') e.push(`${p}: people must have label "person"`);
  });
  validateEntries(frame.signs, 'signs', errors, (s, p, e) => {
    if (typeof s?.text !== 'string' || !s.text) e.push(`${p}: needs the text that was read`);
    if (s?.kind !== undefined && !SIGN_KINDS.includes(s.kind)) e.push(`${p}: kind must be one of ${SIGN_KINDS.join(', ')}`);
  });
  validateEntries(frame.insets, 'insets', errors, (s, p, e) => {
    if (!isNum(s?.zoom) || s.zoom <= 0) e.push(`${p}: zoom must be a number > 0`);
  });
  return { ok: errors.length === 0, errors };
}

/** {x, y, w, h} in 0..1 -> [x, y, w, h] rounded and kept inside the frame, ready for scene-frame/1. */
export function boxToArray(box, digits = 3) {
  const k = 10 ** digits;
  const min = 1 / k;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const x1 = clamp(box.x + box.w), y1 = clamp(box.y + box.h);
  const w = Math.max(x1 - clamp(box.x), min), h = Math.max(y1 - clamp(box.y), min);
  const x = Math.min(clamp(box.x), 1 - w), y = Math.min(clamp(box.y), 1 - h);
  const r = (v) => Math.round(v * k) / k;
  return [r(x), r(y), r(w), r(h)];
}
