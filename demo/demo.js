import {
  nextFacing, startCamera, stopCamera, applyHardwareZoom,
  lumaStats, DayNightEstimator,
  fitRect, toNorm, normBox, boxToRect, cropForInset, effectiveZoom, placeInsets, connector, InsetManager,
} from '../packages/vision/src/index.js';
import {
  DetectionTracker, categoryOf, estimateDistance, personDistance, calibrateFov, formatDistance, smoothDistance, REAL_SIZES,
  DEFAULT_FOV_DEG, createMediaPipeObjectDetector, createSyntheticDetector,
} from '../packages/detect/src/index.js';
import {
  headPoseFromMatrix, faceMeasures, expressionCues, facingFrom, smoothMeasures, FACING_TEXT,
  postureFromBox, matchFaces, createMediaPipeFaceDetector, createSyntheticFaceDetector,
} from '../packages/people/src/index.js';
import {
  filterLines, toFrameBoxes, dropInside, dedupeReads, classifySign, SignTracker, createTesseractEngine, createSyntheticOcr,
} from '../packages/signs/src/index.js';
import {
  horizontalFovDeg, nearbyPlaces, rankPlaces, PinStore, mapLink, watchLocation, watchPose,
} from '../packages/places/src/index.js';
import {
  redactionRegions, redactImageData, SceneMemory, toDatasetZip, privacySummary,
} from '../packages/dataset/src/index.js';
import { buildPrompt, fitSize, createSmolVlmEngine, createSyntheticDescriber } from '../packages/describe/src/index.js';
import { createVisionLookup, createSyntheticLookup, toCloudPlace, KeyStore, MAX_CALLS_PER_SESSION } from '../packages/landmarks/src/index.js';
import { buildSceneFrame, validateSceneFrame, boxToArray } from '../packages/scene-format/src/index.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const canvas = $('overlay');
const ctx = canvas.getContext('2d');
const stage = $('stage');
const statusEl = $('status');

const INSET_W = 220, INSET_H = 124;
const state = {
  cam: null,            // {stream, track, facing, width, height, zoom}
  facing: 'environment',
  source: 'none',       // 'camera' | 'file' | 'none'
  insets: new InsetManager({ max: 3 }),
  estimator: new DayNightEstimator(),
  timeOfDay: null,
  draft: null,          // {a:[x,y], b:[x,y]} normalised while dragging
  frames: 0, fps: 0, fpsAt: performance.now(),
  hitAreas: [],         // close buttons: {id, x, y, w, h}
  startedAt: performance.now(),
  fit: { x: 0, y: 0, w: 0, h: 0, scale: 1 },
  detector: null, detecting: false, lastDet: 0, detGap: 150, detMs: 0,
  objTracker: new DetectionTracker({ prefix: 'object', ignore: ['person'] }),
  personTracker: new DetectionTracker({ prefix: 'person', include: ['person'] }),
  faceDetector: null, facesOn: false, cueSmooth: new Map(),
  ocr: null, reading: false, signTracker: new SignTracker(), signs: [], signsShownUntil: 0,
  fix: null, pose: { heading: null, pitch: null }, places: [], ranked: [], placeErrors: [],
  stopLoc: null, stopPose: null, lookedUpAt: null,
  pins: new PinStore((() => { try { return localStorage; } catch { return null; } })()),
  samples: [], memory: new SceneMemory(), memoryAt: 0, MAX_SAMPLES: 150,
  entities: [],         // tracked objects and people with distance
  dist: new Map(),      // smoothed distance per id
  fov: DEFAULT_FOV_DEG,
  fovCalibrated: false,
  describer: null, describing: false, desc: null, // desc: {text, model, at}
  cloud: null, cloudBusy: false, cloudResults: [], cloudPlace: null, // cloudPlace: a chosen result, fresh for 60 s
};

const fovKey = (facing) => `horus.fov.${facing}`;
function loadFov(facing) {
  try {
    const v = Number(localStorage.getItem(fovKey(facing)));
    if (v >= 30 && v <= 120) { state.fov = v; state.fovCalibrated = true; return; }
  } catch { /* storage can be blocked */ }
  state.fov = DEFAULT_FOV_DEG; state.fovCalibrated = false;
}
function saveFov(facing) {
  try {
    if (state.fovCalibrated) localStorage.setItem(fovKey(facing), String(state.fov));
    else localStorage.removeItem(fovKey(facing));
  } catch { /* ignore */ }
}
const r1 = (d) => (d < 10 ? Math.round(d * 10) / 10 : Math.round(d));

const sampler = document.createElement('canvas');
sampler.width = 32; sampler.height = 18;
const sctx = sampler.getContext('2d', { willReadFrequently: true });

const setStatus = (t) => { statusEl.textContent = `${t} (build 8)`; };

/* ---------- sizing ---------- */
function resize() {
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  state.w = r.width; state.h = r.height;
}
new ResizeObserver(resize).observe(stage);
resize();

const hasPicture = () => video.videoWidth > 0 && video.readyState >= 2;

/* ---------- sources ---------- */
async function openCamera(facing) {
  setStatus('Starting camera…');
  try {
    if (state.cam) stopCamera(state.cam.stream);
    video.removeAttribute('src');
    const cam = await startCamera(video, facing);
    state.cam = cam; state.facing = facing; state.source = 'camera';
    loadFov(cam.facing);
    $('flip').disabled = false;
    setupHardwareZoom(cam);
    $('hint').style.display = 'none';
    setStatus(`Camera on (${cam.facing})`);
  } catch (e) {
    setStatus(`Camera error: ${e.message || e.name}`);
  }
}

function setupHardwareZoom(cam) {
  const wrap = $('zoomwrap'), input = $('hwzoom');
  if (!cam.zoom) { wrap.style.display = 'none'; return; }
  input.min = cam.zoom.min; input.max = cam.zoom.max; input.step = cam.zoom.step; input.value = cam.zoom.min;
  wrap.style.display = 'block';
  input.oninput = () => { applyHardwareZoom(cam.track, cam.zoom, Number(input.value)).catch(() => {}); };
}

$('start').addEventListener('click', () => { if (window.__horusReady) openCamera(state.facing); });
$('flip').addEventListener('click', () => { if (window.__horusReady) openCamera(nextFacing(state.facing)); });

$('file').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (state.cam) { stopCamera(state.cam.stream); state.cam = null; }
  $('flip').disabled = true;
  $('zoomwrap').style.display = 'none';
  video.srcObject = null;
  video.src = URL.createObjectURL(f);
  video.loop = true; video.muted = true;
  video.play().catch(() => {});
  state.source = 'file';
  $('hint').style.display = 'none';
  setStatus(`Video: ${f.name}`);
});

/* ---------- drawing zoom regions ---------- */
function pointer(e) {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

canvas.addEventListener('pointerdown', (e) => {
  if (!window.__horusReady || !hasPicture()) return;
  const [px, py] = pointer(e);
  const hit = state.hitAreas.find((h) => px >= h.x && px <= h.x + h.w && py >= h.y && py <= h.y + h.h);
  if (hit) { state.insets.remove(hit.id); updateSide(); return; }
  canvas.setPointerCapture(e.pointerId);
  const n = toNorm(px, py, state.fit);
  state.draft = { a: n, b: n };
});
canvas.addEventListener('pointermove', (e) => {
  if (!state.draft) return;
  state.draft.b = toNorm(...pointer(e), state.fit);
});
const finishDrag = () => {
  if (!state.draft) return;
  const box = normBox(state.draft.a, state.draft.b);
  state.draft = null;
  if (!box) return;
  if (!state.insets.add(box)) setStatus('Three zoom regions at most. Tap × on one to remove it.');
  updateSide();
};
canvas.addEventListener('pointerup', finishDrag);
canvas.addEventListener('pointercancel', () => { state.draft = null; });

$('clear').addEventListener('click', () => { state.insets.clear(); updateSide(); });

/* ---------- detection ---------- */
async function startDetecting(synthetic) {
  if (!hasPicture()) { setStatus('Start the camera or load a video first'); return; }
  try {
    if (state.detector && state.detector.name !== (synthetic ? 'synthetic' : 'mediapipe-objects')) {
      state.detector.close?.(); state.detector = null;
      state.faceDetector?.close?.(); state.faceDetector = null; state.facesOn = false; $('faceOn').checked = false;
    }
    if (!state.detector) {
      setStatus(synthetic ? 'Starting demo detections…' : 'Loading object model (about 4.5 MB, first time only)…');
      state.detector = synthetic ? createSyntheticDetector() : createMediaPipeObjectDetector();
      await state.detector.init();
    }
    state.detecting = true;
    $('detect').classList.toggle('on', !synthetic);
    $('demo').classList.toggle('on', synthetic);
    setStatus(synthetic ? 'Demo detections (not real)' : 'Detecting objects');
  } catch (e) {
    state.detector = null;
    setStatus(`Model error: ${e.message || e}. The first load needs internet.`);
  }
}
function stopDetecting() {
  state.detecting = false; state.entities = [];
  $('detect').classList.remove('on'); $('demo').classList.remove('on');
  setStatus('Detection off');
}
$('detect').addEventListener('click', () => {
  if (!window.__horusReady) return;
  if (state.detecting && state.detector?.name === 'mediapipe-objects') stopDetecting(); else startDetecting(false);
});
$('demo').addEventListener('click', () => {
  if (!window.__horusReady) return;
  if (state.detecting && state.detector?.name === 'synthetic') stopDetecting(); else startDetecting(true);
});
if (new URLSearchParams(location.search).has('synthetic')) window.__horusAutoSynthetic = true;

function withDistance(e) {
  const args = { vw: video.videoWidth, vh: video.videoHeight, fovDeg: state.fov };
  let est = estimateDistance({ label: e.label, box: e.box, ...args });
  if (e.face) est = personDistance(est, estimateDistance({ label: 'face', box: e.face, ...args }));
  if (est) {
    const sm = smoothDistance(state.dist.get(e.id), est.distance_m);
    state.dist.set(e.id, sm);
    est.distance_m = r1(sm);
  }
  return { ...e, est };
}

function runDetection(now) {
  if (!state.detecting || !state.detector || !hasPicture() || now - state.lastDet < state.detGap) return;
  state.lastDet = now;
  const t0 = performance.now();
  let dets;
  try { dets = state.detector.detect(video, now); } catch (e) { stopDetecting(); setStatus(`Detection stopped: ${e.message}`); return; }
  const t = (now - state.startedAt) / 1000;
  const tracked = state.personTracker.update(dets, t).items.map((x) => ({ ...x, kind: 'person' }));
  let faces = [];
  if (state.facesOn && state.faceDetector && tracked.length) {
    try { faces = state.faceDetector.detect(video, now); } catch (e) { state.facesOn = false; $('faceOn').checked = false; setStatus(`Face detection stopped: ${e.message}`); }
  }
  const owner = matchFaces(tracked, faces);
  const people = tracked.map((p, i) => {
    const pose = postureFromBox(p.box, video.videoWidth, video.videoHeight);
    const out = { ...p, posture: pose.posture, posture_confidence: Math.round(pose.confidence * 100) / 100 };
    if (state.facesOn) {
      const f = owner[i] === null ? null : faces[owner[i]];
      if (f) {
        const m = smoothMeasures(state.cueSmooth.get(p.id), faceMeasures(f.blendshapes));
        state.cueSmooth.set(p.id, m);
        out.face = f.box; out.head = headPoseFromMatrix(f.matrix); out.facing = facingFrom(out.head);
        out.measures = m; out.cues = expressionCues(m);
      } else out.facing = 'unknown';
    }
    return out;
  });
  const objects = state.objTracker.update(dets, t).items.map((x) => ({ ...x, kind: 'object' }));
  state.entities = [...people, ...objects].map(withDistance);
  state.detMs = Math.round(performance.now() - t0);
  state.detGap = Math.max(120, state.detMs * 2); // never spend more than about a third of the time detecting
}

/* ---------- places: location, compass, lookup, pins ---------- */
function hfov() {
  return video.videoWidth ? horizontalFovDeg(video.videoWidth, video.videoHeight, state.fov) : 60;
}
function rank() {
  state.ranked = state.fix && state.places.length
    ? rankPlaces(state.places, state.fix, { headingDeg: state.pose.heading, hfovDeg: hfov(), vw: video.videoWidth || 1280, vh: video.videoHeight || 720, fovLongDeg: state.fov })
    : [];
}
const bestPlace = () => state.ranked.find((p) => p.in_view && p.confidence >= 0.2) ?? null;

$('locOn').addEventListener('click', async () => {
  if (!window.__horusReady) return;
  if (state.stopLoc) { state.stopLoc(); state.stopLoc = null; state.stopPose?.(); state.stopPose = null; state.fix = null; state.pose = { heading: null, pitch: null }; $('locOn').classList.remove('on'); updateSide(); return; }
  try { if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission(); } catch { /* compass may stay off */ }
  state.stopLoc = watchLocation((f) => { state.fix = f; updateSide(); }, (m) => { setStatus(m); });
  state.stopPose = watchPose((p) => { state.pose = p; }, () => (state.source === 'camera' ? state.cam?.facing : 'environment') ?? 'environment');
  $('locOn').classList.add('on');
  setStatus('Waiting for a location fix…');
});

$('lookup').addEventListener('click', async () => {
  if (!window.__horusReady) return;
  if (!state.fix) { setStatus('Press Use location first'); return; }
  setStatus('Looking up nearby places (sends your rounded position to Wikipedia and OpenStreetMap)…');
  $('lookup').disabled = true;
  try {
    const r = await nearbyPlaces({ lat: state.fix.lat, lon: state.fix.lon, radiusM: 600 });
    state.places = r.places; state.placeErrors = r.errors; state.lookedUpAt = state.fix;
    setStatus(`${r.places.length} place${r.places.length === 1 ? '' : 's'} found${r.errors.length ? ` (${r.errors.join('; ')})` : ''}`);
  } catch (e) { setStatus(`Lookup failed: ${e.message || e}`); }
  $('lookup').disabled = false;
  rank(); updateSide();
});

$('exportpins').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.pins.toGeoJSON(), null, 2)], { type: 'application/geo+json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'horus-pins.geojson'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

function renderPlaces() {
  const box = $('placeList');
  box.replaceChildren();
  const show = state.ranked.slice(0, 6);
  if (!show.length) { box.textContent = state.fix ? 'Press Look up places.' : 'Press Use location.'; }
  for (const p of show) {
    const row = document.createElement('div');
    row.style.cssText = 'margin:6px 0;padding:6px 0;border-top:1px solid var(--line)';
    const t = document.createElement('div');
    t.textContent = `${p.in_view ? '● ' : '○ '}${p.name}`;
    t.style.fontWeight = '600';
    const d = document.createElement('div');
    d.style.cssText = 'font-size:12px;color:var(--muted)';
    d.textContent = `${p.distance_m} m · bearing ${p.bearing_deg}°${p.in_view ? ` · in view ${Math.round(p.confidence * 100)}%` : ''} · ${p.source}`;
    const pin = document.createElement('button');
    pin.textContent = state.pins.list().some((q) => q.place_id === p.id) ? 'Pinned' : 'Drop pin';
    pin.disabled = pin.textContent === 'Pinned';
    pin.style.cssText = 'min-height:36px;margin-right:8px';
    pin.addEventListener('click', () => { state.pins.add(p); updateSide(); });
    const map = document.createElement('a');
    map.href = mapLink(p); map.target = '_blank'; map.rel = 'noopener noreferrer'; map.textContent = 'Open map';
    row.append(t, d, pin, map);
    box.appendChild(row);
  }
  const pins = state.pins.list();
  $('pinList').replaceChildren(...pins.map((p) => {
    const row = document.createElement('div');
    row.textContent = `${p.id}  ${p.name}  `;
    const rm = document.createElement('button');
    rm.textContent = 'Remove'; rm.style.cssText = 'min-height:32px';
    rm.addEventListener('click', () => { state.pins.remove(p.id); updateSide(); });
    row.appendChild(rm);
    return row;
  }));
  if (!pins.length) $('pinList').textContent = 'No pins yet.';
  $('exportpins').disabled = pins.length === 0;
}

function drawRadar() {
  const c = $('radar'), g = c.getContext('2d');
  const S = c.width, mid = S / 2, R = mid - 10;
  g.clearRect(0, 0, S, S);
  g.strokeStyle = '#3a4352'; g.lineWidth = 1;
  g.beginPath(); g.arc(mid, mid, R, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(mid, mid, R / 2, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#a8b0bd'; g.font = '11px system-ui'; g.textAlign = 'center'; g.fillText('N', mid, 11);
  const h = state.pose.heading;
  if (h !== null) {
    const half = hfov() / 2;
    g.fillStyle = 'rgba(255,255,255,.14)';
    g.beginPath(); g.moveTo(mid, mid);
    g.arc(mid, mid, R, ((h - half - 90) * Math.PI) / 180, ((h + half - 90) * Math.PI) / 180);
    g.closePath(); g.fill();
  }
  for (const p of state.ranked) {
    const r = Math.min(1, p.distance_m / 1000) * R;
    const a = ((p.bearing_deg - 90) * Math.PI) / 180;
    g.fillStyle = p.in_view ? '#fff' : '#6b7587';
    g.beginPath(); g.arc(mid + r * Math.cos(a), mid + r * Math.sin(a), p.in_view ? 4 : 3, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = '#5fd38d';
  g.beginPath(); g.arc(mid, mid, 4, 0, Math.PI * 2); g.fill();
}

/* ---------- dataset: capture with faces covered, scene memory ---------- */
const keepFaces = () => $('keepFaces').checked;

$('keepFaces').addEventListener('change', (e) => {
  if (e.target.checked && !window.confirm('Keep faces visible in saved pictures? Anyone you share the dataset with could see them. Only do this for yourself, or with permission.')) e.target.checked = false;
  $('faceWarn').style.display = e.target.checked ? 'block' : 'none';
});

async function capture() {
  if (!window.__horusReady) return;
  if (!hasPicture()) { setStatus('Start the camera or load a video first'); return; }
  if (!state.detecting && !keepFaces()) { setStatus('Turn on Detect objects (or Demo detections) first, so faces can be found and covered'); return; }
  if (state.samples.length >= state.MAX_SAMPLES) { setStatus(`The dataset holds ${state.MAX_SAMPLES} pictures at most. Download it and clear it first.`); return; }
  const frame = JSON.parse(JSON.stringify(currentFrame()));
  const k = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  const cv = document.createElement('canvas');
  cv.width = Math.round(video.videoWidth * k); cv.height = Math.round(video.videoHeight * k);
  const c2 = cv.getContext('2d', { willReadFrequently: true });
  c2.drawImage(video, 0, 0, cv.width, cv.height);
  const regions = redactionRegions(frame, { faces: !keepFaces(), plates: $('blurPlates').checked });
  if (regions.length) {
    const img = c2.getImageData(0, 0, cv.width, cv.height);
    redactImageData(img, regions);
    c2.putImageData(img, 0, 0);
  }
  const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.85));
  if (!blob) { setStatus('Could not make the picture'); return; }
  frame.privacy = { faces_blurred: !keepFaces(), plates_blurred: $('blurPlates').checked };
  frame.redactions = regions.map((r) => ({ kind: r.kind, x: Math.round(r.x * 1000) / 1000, y: Math.round(r.y * 1000) / 1000, w: Math.round(r.w * 1000) / 1000, h: Math.round(r.h * 1000) / 1000 }));
  const sample = { index: state.samples.length, jpeg: new Uint8Array(await blob.arrayBuffer()), width: cv.width, height: cv.height, frame, url: URL.createObjectURL(blob) };
  state.samples.push(sample);
  setStatus(`Saved picture ${state.samples.length}${regions.length ? ` (${regions.length} area${regions.length === 1 ? '' : 's'} pixelated)` : ''}`);
  updateSide();
}
$('capture').addEventListener('click', capture);

$('downloadds').addEventListener('click', () => {
  if (!state.samples.length) return;
  const zip = toDatasetZip(state.samples, { description: 'Horus dataset' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
  a.download = `horus-dataset-${new Date().toISOString().slice(0, 10)}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('cleards').addEventListener('click', () => {
  for (const s of state.samples) URL.revokeObjectURL(s.url);
  state.samples = [];
  updateSide();
});
$('forget').addEventListener('click', () => { state.memory.clear(); updateSide(); });

function renderDataset() {
  const n = state.samples.length;
  const bytes = state.samples.reduce((a, s) => a + s.jpeg.length, 0);
  const p = privacySummary(state.samples);
  $('dsInfo').textContent = n
    ? `${n} picture${n === 1 ? '' : 's'} (${(bytes / 1048576).toFixed(1)} MB) · faces pixelated in ${p.faces_blurred} · plates covered in ${p.plates_blurred} · kept in memory only until you download or reload`
    : 'No pictures yet. Press Save to dataset on the picture.';
  $('downloadds').disabled = !n; $('cleards').disabled = !n;
  $('thumbs').replaceChildren(...state.samples.slice(-24).map((s) => {
    const im = document.createElement('img');
    im.src = s.url; im.alt = `Saved picture ${s.index + 1}`;
    im.style.cssText = 'width:64px;height:40px;object-fit:cover;border-radius:4px;border:1px solid var(--line)';
    return im;
  }));
}
function renderMemory() {
  const now = (performance.now() - state.startedAt) / 1000;
  const sm = state.memory.summary(now);
  const seen = state.memory.gone(now).slice(0, 6);
  $('memInfo').style.whiteSpace = 'pre-line';
  $('memInfo').textContent = state.memory.items.size
    ? `In view now: ${sm.in_view_now} · seen earlier: ${sm.seen_before}${seen.length ? `\n` + seen.map((i) => `${i.id} ${i.label} last seen ${Math.round(now - i.last_t)} s ago${i.last_distance_m ? ` at ~${i.last_distance_m} m` : ''}`).join('\n') : ''}`
    : 'Nothing remembered yet. Turn on Detect objects.';
}

/* ---------- reading signs (on demand, text is slow to read) ---------- */
const work = document.createElement('canvas');
function drawCrop(c) {
  const sw = c.w * video.videoWidth, sh = c.h * video.videoHeight;
  const k = Math.min(3, Math.max(0.25, 1280 / Math.max(sw, sh)));
  work.width = Math.max(8, Math.round(sw * k)); work.height = Math.max(8, Math.round(sh * k));
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.drawImage(video, c.x * video.videoWidth, c.y * video.videoHeight, sw, sh, 0, 0, work.width, work.height);
  return work;
}

async function readSigns() {
  if (!window.__horusReady || state.reading) return;
  if (!hasPicture()) { setStatus('Start the camera or load a video first'); return; }
  state.reading = true; $('readsigns').disabled = true;
  try {
    const synthetic = state.detector?.name === 'synthetic';
    const want = synthetic ? 'synthetic-ocr' : 'tesseract';
    if (state.ocr && state.ocr.name !== want) { await state.ocr.close(); state.ocr = null; }
    if (!state.ocr) {
      setStatus(synthetic ? 'Starting demo text reader…' : 'Loading text reader (about 10 MB, first time only)…');
      state.ocr = synthetic ? createSyntheticOcr() : createTesseractEngine();
      await state.ocr.init();
    }
    setStatus('Reading text…');
    const t0 = performance.now();
    const regions = state.insets.list();
    const crops = regions.length ? regions.map((i) => ({ x: i.box[0], y: i.box[1], w: i.box[2], h: i.box[3] })) : [{ x: 0, y: 0, w: 1, h: 1 }];
    let all = [];
    for (const c of crops) {
      const cv = drawCrop(c);
      all = all.concat(toFrameBoxes(filterLines(await state.ocr.read(cv)), cv.width, cv.height, c));
    }
    if ($('skipText').checked) {
      const skip = state.entities.filter((e) => e.kind === 'person' || categoryOf(e.label) === 'vehicle').map((e) => e.box);
      all = dropInside(all, skip);
    }
    const reads = dedupeReads(all.map((l) => ({ text: l.text, confidence: l.confidence, box: l.box, kind: classifySign(l.text) })));
    state.signs = state.signTracker.update(reads, (performance.now() - state.startedAt) / 1000);
    state.signsShownUntil = performance.now() + 6000;
    setStatus(`Read ${reads.length} line${reads.length === 1 ? '' : 's'} of text in ${((performance.now() - t0) / 1000).toFixed(1)} s${regions.length ? ' (zoom regions only)' : ''}`);
  } catch (e) {
    state.ocr = null;
    setStatus(`Text reader error: ${e.message || e}. The first load needs internet.`);
  } finally {
    state.reading = false; $('readsigns').disabled = false; updateSide();
  }
}
$('readsigns').addEventListener('click', readSigns);
$('clearsigns').addEventListener('click', () => { state.signTracker.clear(); state.signs = []; updateSide(); });

const signStop = (s) => state.entities.find((e) => e.label === 'stop sign' && s.box.x + s.box.w / 2 >= e.box.x && s.box.x + s.box.w / 2 <= e.box.x + e.box.w && s.box.y + s.box.h / 2 >= e.box.y && s.box.y + s.box.h / 2 <= e.box.y + e.box.h);

$('faceOn').addEventListener('change', async (e) => {
  if (!e.target.checked) { state.facesOn = false; return; }
  if (!window.__horusReady || !state.detecting) { e.target.checked = false; setStatus('Turn on Detect objects (or Demo detections) first'); return; }
  const synthetic = state.detector?.name === 'synthetic';
  try {
    if (!state.faceDetector) {
      setStatus('Loading face model (about 4 MB, first time only)…');
      state.faceDetector = synthetic ? createSyntheticFaceDetector() : createMediaPipeFaceDetector();
      await state.faceDetector.init();
    }
    state.facesOn = true;
    setStatus('Face rectangles on. Faces are boxed, never recognised.');
  } catch (err) {
    state.faceDetector = null; e.target.checked = false;
    setStatus(`Face model error: ${err.message || err}. The first load needs internet.`);
  }
});

$('calibrate').addEventListener('click', () => {
  const known = Number($('known').value);
  const cands = state.entities.filter((e) => REAL_SIZES[e.label]).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  if (!cands.length) { setStatus('Nothing with a known size is in view to calibrate on'); return; }
  const fov = calibrateFov({ label: cands[0].label, box: cands[0].box, knownDistanceM: known, vw: video.videoWidth, vh: video.videoHeight });
  if (fov === null) { setStatus('Could not calibrate. Check the distance.'); return; }
  state.fov = fov; state.fovCalibrated = true; state.dist.clear();
  saveFov(state.cam?.facing ?? 'unknown');
  setStatus(`Calibrated on ${cands[0].id} at ${known} m`);
});
$('resetfov').addEventListener('click', () => {
  state.fov = DEFAULT_FOV_DEG; state.fovCalibrated = false; state.dist.clear();
  saveFov(state.cam?.facing ?? 'unknown');
});

/* ---------- overlay ---------- */
function tab(x, y, lines, { below = false } = {}) {  // x is clamped below so the tab never leaves the stage
  lines = lines.filter(Boolean);
  ctx.font = '700 13px system-ui, sans-serif';
  let w = ctx.measureText(lines[0]).width;
  ctx.font = '500 11px system-ui, sans-serif';
  for (const l of lines.slice(1)) w = Math.max(w, ctx.measureText(l).width);
  w += 16;
  const h = 8 + 14 + (lines.length - 1) * 14 + (lines.length > 1 ? 2 : 0);
  x = Math.max(1, Math.min(x, state.w - w - 1));
  const ty = below ? y : y - h;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.roundRect(x - 1, ty, w, h, below ? [0, 0, 5, 5] : [5, 5, 0, 0]);
  ctx.fill();
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0e1116';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillText(lines[0], x + 7, ty + 4);
  ctx.fillStyle = '#3b4350';
  ctx.font = '500 11px system-ui, sans-serif';
  lines.slice(1).forEach((l, i) => ctx.fillText(l, x + 7, ty + 20 + i * 14));
}

function draw() {
  runDetection(performance.now());
  ctx.clearRect(0, 0, state.w, state.h);
  state.hitAreas = [];
  if (hasPicture()) {
    const fit = fitRect(video.videoWidth, video.videoHeight, state.w, state.h);
    state.fit = fit;
    const items = state.insets.list();
    const slots = placeInsets(items.length, state.w, INSET_W, INSET_H);

    ctx.lineWidth = 2;
    items.forEach((it, i) => {
      const r = boxToRect(it.box, fit);
      const slot = slots[i];
      const crop = cropForInset(it.box, INSET_W, INSET_H, video.videoWidth, video.videoHeight);
      const zoom = effectiveZoom(crop, INSET_W / fit.scale);   // zoom as seen on screen
      it.zoom = Math.round(zoom * 10) / 10;

      // region box + tab (top-left)
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      tab(r.x, r.y < 40 ? r.y + r.h : r.y, [it.id, `zoom ${it.zoom.toFixed(1)}×`], { below: r.y < 40 });

      // connector line
      const c = connector(r, slot);
      ctx.beginPath(); ctx.moveTo(...c.from); ctx.lineTo(...c.to); ctx.stroke();

      // inset: cropped copy of the live picture
      ctx.save();
      ctx.beginPath(); ctx.roundRect(slot.x, slot.y, slot.w, slot.h, 6); ctx.clip();
      ctx.drawImage(video, crop.x, crop.y, crop.w, crop.h, slot.x, slot.y, slot.w, slot.h);
      ctx.restore();
      ctx.strokeStyle = '#fff';
      ctx.beginPath(); ctx.roundRect(slot.x, slot.y, slot.w, slot.h, 6); ctx.stroke();
      tab(slot.x, slot.y, [`${it.id} · ${it.zoom.toFixed(1)}×`], { below: true });
      // close button
      const bx = slot.x + slot.w - 30, by = slot.y + 6;
      ctx.fillStyle = 'rgba(14,17,22,.85)';
      ctx.beginPath(); ctx.arc(bx + 12, by + 12, 12, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '700 16px system-ui'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText('×', bx + 12, by + 13);
      ctx.textAlign = 'left';
      state.hitAreas.push({ id: it.id, x: bx - 8, y: by - 8, w: 44, h: 44 });
    });

    // the place the camera is most likely looking at: a line at its direction with a tab
    const bp = bestPlace();
    if (bp) {
      const px = fit.x + bp.x * fit.w;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px, fit.y + fit.h * 0.2); ctx.lineTo(px, fit.y + fit.h * 0.55); ctx.stroke();
      tab(px - 8, fit.y + fit.h * 0.2, [`place · ${bp.name}`, `~${bp.distance_m} m (GPS) · ${Math.round(bp.confidence * 100)}% likely`]);
    }

    // text that was read (shown for a few seconds after each read, then only listed)
    if (performance.now() < state.signsShownUntil) {
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff';
      for (const sg of state.signs) {
        const r = boxToRect([sg.box.x, sg.box.y, sg.box.w, sg.box.h], fit);
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        const d = signStop(sg)?.est;
        tab(r.x, r.y < 40 ? r.y + r.h : r.y, [`${sg.id}${d ? ` · ${formatDistance(d)}` : ''}`, `reads “${sg.text}” ${Math.round(sg.confidence * 100)}%`], { below: r.y < 40 });
      }
    }

    // tracked things: white box, tab at the top-left with the status values
    ctx.lineWidth = 2;
    for (const e of state.entities) {
      const r = boxToRect([e.box.x, e.box.y, e.box.w, e.box.h], fit);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      const head = e.kind === 'person' ? e.id : `${e.id} · ${e.label}`;
      const vals = [formatDistance(e.est), `${Math.round(e.score * 100)}%`].filter(Boolean).join(' · ');
      const detail = e.kind === 'person'
        ? [(e.cues ?? []).join(', '), e.facing && e.facing !== 'unknown' ? FACING_TEXT[e.facing] : '', e.posture !== 'unknown' ? e.posture : ''].filter(Boolean).join(' · ')
        : '';
      const topY = r.y < (detail ? 62 : 40);
      tab(r.x, topY ? r.y + r.h : r.y, [head, vals, detail], { below: topY });
      if (e.face) {
        const fr = boxToRect([e.face.x, e.face.y, e.face.w, e.face.h], fit);
        ctx.setLineDash([5, 3]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
        ctx.strokeRect(fr.x, fr.y, fr.w, fr.h);
        ctx.setLineDash([]);
      }
    }

    if (state.draft) {
      const box = normBox(state.draft.a, state.draft.b, 0);
      if (box) {
        const r = boxToRect(box, fit);
        ctx.setLineDash([6, 4]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.setLineDash([]);
      }
    }
  }

  // fps
  state.frames++;
  const now = performance.now();
  if (now - state.fpsAt >= 1000) {
    state.fps = Math.round((state.frames * 1000) / (now - state.fpsAt));
    state.frames = 0; state.fpsAt = now;
  }
  requestAnimationFrame(draw);
}

/* ---------- day or night, a few times per second ---------- */
function sample() {
  if (!hasPicture()) return;
  sctx.drawImage(video, 0, 0, sampler.width, sampler.height);
  const { data } = sctx.getImageData(0, 0, sampler.width, sampler.height);
  state.timeOfDay = state.estimator.update(lumaStats(data, sampler.width, sampler.height));
  if (performance.now() - state.memoryAt > 1000 && (state.detecting || state.signs.length)) { state.memory.observe(currentFrame()); state.memoryAt = performance.now(); }
  updateHud();
  updateSide();
}

function entry(e) {
  const out = { id: e.id, label: e.label, category: categoryOf(e.label), score: Math.round(e.score * 100) / 100, box: boxToArray(e.box) };
  if (e.est) {
    out.distance_m = e.est.distance_m;
    out.distance_uncertainty_m = e.est.distance_uncertainty_m;
    out.distance_basis = e.est.basis;
    if (e.est.min_only) out.distance_min_only = true;
  }
  return out;
}

function placeEntry() {
  const p = bestPlace() ?? freshCloudPlace();
  if (!p) return null;
  // the place's own position and name, never the person's
  return { name: p.name, lat: p.lat, lon: p.lon, source: p.source, kind: p.kind, distance_m: p.distance_m, bearing_deg: p.bearing_deg, confidence: p.confidence, ...(p.wikipedia ? { wikipedia: p.wikipedia } : {}) };
}

function entrySign(sg) {
  const out = { id: sg.id, text: sg.text, kind: sg.kind, score: Math.round(sg.confidence * 100) / 100, box: boxToArray(sg.box), read_t: Math.round(sg.seen_t * 10) / 10, reads: sg.reads };
  const d = signStop(sg)?.est;
  if (d) { out.distance_m = d.distance_m; out.distance_uncertainty_m = d.distance_uncertainty_m; out.distance_basis = d.basis; }
  return out;
}

function entryPerson(e) {
  const out = entry(e);
  out.label = 'person';
  out.posture = e.posture;
  out.posture_confidence = e.posture_confidence;
  if (e.face) out.face_box = boxToArray(e.face);
  if (e.facing) out.facing = e.facing;
  if (e.cues) {
    out.expression = { cues: e.cues, smile: Math.round(e.measures.smile * 100) / 100, mouth_open: Math.round(e.measures.mouthOpen * 100) / 100, brow_raise: Math.round(e.measures.browRaise * 100) / 100 };
  }
  if (e.head) out.head = { yaw: Math.round(e.head.yaw), pitch: Math.round(e.head.pitch), roll: Math.round(e.head.roll) };
  return out;
}

function currentFrame() {
  return buildSceneFrame({
    t: Math.round((performance.now() - state.startedAt)) / 1000,
    at: new Date().toISOString(),
    camera: {
      facing: state.source === 'camera' ? state.cam?.facing : 'unknown', width: video.videoWidth, height: video.videoHeight,
      ...(state.pose.heading !== null ? { heading_deg: Math.round(state.pose.heading) } : {}),
      ...(state.pose.pitch !== null ? { pitch_deg: Math.round(state.pose.pitch) } : {}),
    },
    place: placeEntry(),
    scene: freshDescription(),
    timeOfDay: state.timeOfDay ?? undefined,
    objects: state.entities.filter((e) => e.kind === 'object').map(entry),
    people: state.entities.filter((e) => e.kind === 'person').map(entryPerson),
    signs: state.signs.map(entrySign),
    insets: state.insets.list().map((i) => ({ id: i.id, box: i.box.map((v) => Math.round(v * 1000) / 1000), zoom: i.zoom ?? 1 })),
  });
}

function updateHud() {
  const t = state.timeOfDay;
  const side = state.source === 'camera' ? { user: 'Front camera', environment: 'Rear camera', unknown: 'Camera' }[state.cam.facing] : 'Video file';
  const chips = [];
  if (t) chips.push(`${t.state[0].toUpperCase()}${t.state.slice(1)} · ${Math.round(t.confidence * 100)}%`);
  chips.push(side, `${video.videoWidth}×${video.videoHeight}`, `${state.fps} fps`);
  if (state.detecting) chips.push(`detect ${state.detMs} ms`);
  $('hud').replaceChildren(...chips.map((c) => { const s = document.createElement('span'); s.textContent = c; return s; }));
}

function updateSide() {
  const t = state.timeOfDay;
  $('sceneInfo').replaceChildren();
  const info = $('sceneInfo');
  if (!t) { info.textContent = 'Waiting for a picture.'; }
  else {
    const rows = [
      `Time of day: ${t.state} (${Math.round(t.confidence * 100)}% sure)`,
      `Brightness: ${t.luma}`,
      `Clock says: ${t.clock}`,
    ];
    if (t.indoor_dark_possible) rows.push('Dark picture in daytime: might be indoors or covered.');
    for (const r of rows) { const p = document.createElement('p'); p.textContent = r; info.appendChild(p); }
  }
  const ents = state.entities;
  const animals = ents.filter((e) => categoryOf(e.label) === 'animal').length;
  const people = ents.filter((e) => e.kind === 'person').length;
  $('objects').style.whiteSpace = 'pre-line';
  $('objects').textContent = !state.detecting && !ents.length ? 'Press Detect objects.'
    : ents.length ? `${ents.length - people} object${ents.length - people === 1 ? '' : 's'} (${animals} animal${animals === 1 ? '' : 's'}) · ${people} ${people === 1 ? 'person' : 'people'}\n` + ents.map((e) => `${e.id}  ${e.label}  ${formatDistance(e.est) || 'no distance'}`).join('\n')
      : 'Nothing found yet.';
  $('peopleList').style.whiteSpace = 'pre-line';
  $('peopleList').textContent = ents.filter((e) => e.kind === 'person').map((e) =>
    `${e.id}  ${formatDistance(e.est) || 'no distance'}  ${[e.posture !== 'unknown' ? e.posture : '', e.facing && e.facing !== 'unknown' ? FACING_TEXT[e.facing] : '', ...(e.cues ?? [])].filter(Boolean).join(' · ')}`).join('\n')
    || 'No one in view.';
  $('signList').style.whiteSpace = 'pre-line';
  $('signList').textContent = state.signs.length
    ? state.signs.map((sg) => `${sg.id}  “${sg.text}”  ${sg.kind.replace('_', ' ')}  ${Math.round(sg.confidence * 100)}%`).join('\n')
    : 'Press Read signs. Zoom regions, if any, are read instead of the whole picture.';
  const fd = freshDescription();
  $('caption').style.display = fd ? 'block' : 'none';
  if (fd) $('caption').textContent = fd.description;
  rank(); renderPlaces(); renderCloud(); drawRadar(); renderDataset(); renderMemory();
  $('placeInfo').textContent = state.fix
    ? `Position fix ±${state.fix.accuracyM} m · camera ${state.pose.heading === null ? 'direction unknown (no compass, or pointing up/down)' : `points ${Math.round(state.pose.heading)}°, tilt ${Math.round(state.pose.pitch)}°`}`
    : 'Location off.';
  $('fovInfo').textContent = `View angle: ${state.fov.toFixed(0)}° ${state.fovCalibrated ? '(calibrated)' : '(default guess)'}`;
  const list = state.insets.list();
  $('clear').disabled = list.length === 0;
  $('regions').textContent = list.length
    ? list.map((i) => `${i.id}: zoom ${(i.zoom ?? 1).toFixed(1)}×`).join('\n')
    : 'None yet. Drag on the picture to add one (up to 3).';
  $('regions').style.whiteSpace = 'pre-line';
  const frame = currentFrame();
  const v = validateSceneFrame(frame);
  $('json').textContent = (v.ok ? '' : `INVALID: ${v.errors.join('; ')}\n`) + JSON.stringify(frame, null, 2);
}

/* ---------- describe: small vision-language model, on demand ---------- */
const DESC_FRESH_MS = 30000;
function freshDescription() {
  const d = state.desc;
  return d && performance.now() - d.at < DESC_FRESH_MS ? { description: d.text, model: d.model } : null;
}

// What the model sees: a small copy of the picture with faces (and plates) already pixelated.
function describeCanvas(longest = 512) {
  const size = fitSize(video.videoWidth, video.videoHeight, longest);
  const cv = document.createElement('canvas');
  cv.width = size.w; cv.height = size.h;
  const c2 = cv.getContext('2d', { willReadFrequently: true });
  c2.drawImage(video, 0, 0, size.w, size.h);
  const regions = redactionRegions(currentFrame(), { faces: !keepFaces(), plates: true });
  if (regions.length) {
    const img = c2.getImageData(0, 0, size.w, size.h);
    redactImageData(img, regions);
    c2.putImageData(img, 0, 0);
  }
  return cv;
}

function descProgress() {
  const files = new Map();
  return (p) => {
    files.set(p.file, [p.loaded ?? 0, p.total ?? 0]);
    let l = 0, t = 0;
    for (const [a, b] of files.values()) { l += a; t += b; }
    $('descBar').style.display = 'block';
    $('descBar').value = t ? l / t : 0;
    $('descInfo').textContent = `Downloading model: ${(l / 1048576).toFixed(0)} of ${(t / 1048576).toFixed(0)} MB`;
  };
}

async function ensureDescriber(demo) {
  if (state.describer) return state.describer;
  if (!demo && !window.confirm('Download the describe model? It is a few hundred MB, downloaded once and then kept by the browser. Best on Wi-Fi.')) return null;
  const onProgress = descProgress();
  const e = demo ? createSyntheticDescriber() : createSmolVlmEngine({ onProgress });
  $('descInfo').textContent = 'Loading the model…';
  await (demo ? e.init(onProgress) : e.init());
  state.describer = e;
  $('descBar').style.display = 'none';
  $('descInfo').textContent = demo ? 'Demo describer ready (no real model).' : `Model ready (${e.device === 'webgpu' ? 'WebGPU' : 'WASM, slow'}).`;
  $('descFree').disabled = false;
  return e;
}

async function describeNow(demo = false) {
  if (!window.__horusReady || state.describing) return;
  if (!hasPicture()) { setStatus('Start the camera or load a video first'); return; }
  if (!state.detecting && !keepFaces()) { setStatus('Turn on Detect objects (or Demo detections) first, so faces can be found and covered before the model sees the picture'); return; }
  state.describing = true;
  for (const id of ['describe', 'descGo', 'descDemo']) $(id).disabled = true;
  try {
    const e = await ensureDescriber(demo);
    if (!e) return;
    const t0 = performance.now();
    $('descText').textContent = '';
    setStatus('Describing…');
    const text = await e.describe(describeCanvas(), buildPrompt($('descQ').value), { onToken: (tok) => { $('descText').textContent += tok; } });
    state.desc = { text, model: e.name, at: performance.now() };
    $('descText').textContent = text || '(The model said nothing.)';
    $('descInfo').textContent = `Done in ${((performance.now() - t0) / 1000).toFixed(1)} s with ${e.name}. Saved with the next picture for 30 s.`;
    setStatus('Described');
  } catch (err) {
    $('descBar').style.display = 'none';
    $('descInfo').textContent = `Could not describe: ${err?.message ?? err}. The model may be too big for this browser; try Chrome with WebGPU, or the demo describer.`;
    state.describer = null;
    setStatus('Describe failed');
  } finally {
    state.describing = false;
    for (const id of ['describe', 'descGo', 'descDemo']) $(id).disabled = false;
    updateSide();
  }
}
$('describe').addEventListener('click', () => describeNow(false));
$('descGo').addEventListener('click', () => describeNow(false));
$('descDemo').addEventListener('click', () => describeNow(true));
$('descFree').addEventListener('click', async () => {
  await state.describer?.close();
  state.describer = null; state.desc = null;
  $('descFree').disabled = true;
  $('descInfo').textContent = 'Unloaded. The downloaded files stay in the browser cache until you clear site data.';
  $('descText').textContent = 'Press Describe on the picture.';
  updateSide();
});

/* ---------- cloud landmark look-up: optional, off, one picture per press ---------- */
const keyStore = new KeyStore((() => { try { return localStorage; } catch { return null; } })());
const CLOUD_FRESH_MS = 60000;
function freshCloudPlace() {
  const c = state.cloudPlace;
  return c && c.lat !== undefined && performance.now() - c.at < CLOUD_FRESH_MS ? c : null;
}
$('cloudKey').value = keyStore.get();

$('cloudOn').addEventListener('change', (e) => {
  $('cloudBody').style.display = e.target.checked ? 'block' : 'none';
  if (!e.target.checked) { state.cloud = null; state.cloudResults = []; state.cloudPlace = null; }
  $('cloudInfo').textContent = e.target.checked ? 'On. Nothing is sent until you press Look up landmark and confirm.' : 'Off. Nothing leaves this device.';
  updateSide();
});
$('cloudSave').addEventListener('click', () => {
  const v = $('cloudKey').value.trim();
  if (!v) { $('cloudInfo').textContent = 'Paste a key first.'; return; }
  $('cloudInfo').textContent = keyStore.set(v) ? 'Key saved in this browser.' : 'This browser would not save the key; it will work until you reload.';
  state.cloud = null;
});
$('cloudForget').addEventListener('click', () => { keyStore.clear(); $('cloudKey').value = ''; state.cloud = null; $('cloudInfo').textContent = 'Key forgotten.'; });

async function pictureBase64() {
  const cv = describeCanvas(640);
  const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.8));
  if (!blob) throw new Error('Could not make the picture');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function cloudLookup(demo) {
  if (!window.__horusReady || state.cloudBusy) return;
  if (!$('cloudOn').checked) return;
  if (!hasPicture()) { setStatus('Start the camera or load a video first'); return; }
  if (!state.detecting && !keepFaces()) { setStatus('Turn on Detect objects (or Demo detections) first, so faces can be found and covered before anything is sent'); return; }
  if (!demo) {
    const key = $('cloudKey').value.trim();
    if (!key) { $('cloudInfo').textContent = 'Paste your Cloud Vision API key and press Save key.'; return; }
    if (!window.confirm('Send this picture to Google Cloud Vision to find a landmark?\n\nIt is one 640 px picture with faces and number plates pixelated. It leaves your phone and uses your Google project\'s quota and billing.')) return;
    if (!state.cloud || state.cloud.name !== 'google-cloud-vision' || state.cloudKey !== key) { state.cloud = createVisionLookup({ apiKey: key }); state.cloudKey = key; }
  } else if (!state.cloud || state.cloud.name !== 'synthetic-lookup') state.cloud = createSyntheticLookup();
  state.cloudBusy = true;
  for (const id of ['cloudGo', 'cloudDemo']) $(id).disabled = true;
  $('cloudInfo').textContent = demo ? 'Demo look-up…' : 'Sending one picture to Google Cloud Vision…';
  try {
    const found = await state.cloud.lookup(demo ? '' : await pictureBase64());
    state.cloudResults = found.map((r, i) => toCloudPlace(r, state.fix, i + 1));
    $('cloudInfo').textContent = found.length ? `${found.length} possible landmark${found.length === 1 ? '' : 's'} · look-up ${state.cloud.calls} of ${MAX_CALLS_PER_SESSION} this page load${demo ? '' : '. Sent: one picture.'}` : 'No landmark recognised in this picture.';
  } catch (e) {
    $('cloudInfo').textContent = `Look-up failed: ${e?.message ?? e}`;
  } finally {
    state.cloudBusy = false;
    for (const id of ['cloudGo', 'cloudDemo']) $(id).disabled = false;
    updateSide();
  }
}
$('cloudGo').addEventListener('click', () => cloudLookup(false));
$('cloudDemo').addEventListener('click', () => cloudLookup(true));

function renderCloud() {
  $('cloudList').replaceChildren(...state.cloudResults.map((p) => {
    const row = document.createElement('div');
    row.style.cssText = 'margin:6px 0;padding:6px 0;border-top:1px solid var(--line)';
    const t = document.createElement('div');
    t.textContent = `${p.name}  ${Math.round(p.confidence * 100)}%`; t.style.fontWeight = '600';
    const d = document.createElement('div');
    d.style.cssText = 'font-size:12px;color:var(--muted)';
    d.textContent = p.lat === undefined ? 'no position given' : `${p.distance_m !== undefined ? `${p.distance_m} m · bearing ${p.bearing_deg}° · ` : ''}${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
    row.append(t, d);
    if (p.lat !== undefined) {
      const use = document.createElement('button');
      use.textContent = 'Use as the place'; use.style.cssText = 'min-height:36px;margin-right:8px';
      use.addEventListener('click', () => { state.cloudPlace = { ...p, at: performance.now() }; setStatus(`Place set to ${p.name} for 60 s`); updateSide(); });
      const pin = document.createElement('button');
      const pinned = state.pins.list().some((q) => q.place_id === p.id);
      pin.textContent = pinned ? 'Pinned' : 'Drop pin'; pin.disabled = pinned; pin.style.cssText = 'min-height:36px;margin-right:8px';
      pin.addEventListener('click', () => { state.pins.add(p); updateSide(); });
      const map = document.createElement('a');
      map.href = mapLink(p); map.target = '_blank'; map.rel = 'noopener noreferrer'; map.textContent = 'Open map';
      row.append(use, pin, map);
    }
    return row;
  }));
}

/* ---------- export ---------- */
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(currentFrame(), null, 2)); setStatus('Copied'); }
  catch { setStatus('Copy blocked by the browser. Use Download.'); }
});
$('download').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(currentFrame(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `scene-${Date.now()}.scene.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

/* ---------- go ---------- */
setInterval(sample, 400);
requestAnimationFrame(draw);
window.__horusReady = true;
setStatus('Pick a source');
