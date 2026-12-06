import {
  nextFacing, startCamera, stopCamera, applyHardwareZoom,
  lumaStats, DayNightEstimator,
  fitRect, toNorm, normBox, boxToRect, cropForInset, effectiveZoom, placeInsets, connector, InsetManager,
} from '../packages/vision/src/index.js';
import { buildSceneFrame, validateSceneFrame } from '../packages/scene-format/src/index.js';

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
};

const sampler = document.createElement('canvas');
sampler.width = 32; sampler.height = 18;
const sctx = sampler.getContext('2d', { willReadFrequently: true });

const setStatus = (t) => { statusEl.textContent = `${t} (build 1)`; };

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

/* ---------- overlay ---------- */
function tab(x, y, lines, { below = false } = {}) {
  ctx.font = '700 13px system-ui, sans-serif';
  const w1 = ctx.measureText(lines[0]).width;
  ctx.font = '500 11px system-ui, sans-serif';
  const w2 = lines[1] ? ctx.measureText(lines[1]).width : 0;
  const w = Math.max(w1, w2) + 16;
  const h = lines[1] ? 34 : 22;
  const ty = below ? y : y - h;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.roundRect(x - 1, ty, w, h, below ? [0, 0, 5, 5] : [5, 5, 0, 0]);
  ctx.fill();
  ctx.fillStyle = '#0e1116';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(lines[0], x + 7, ty + 4);
  if (lines[1]) {
    ctx.fillStyle = '#3b4350';
    ctx.font = '500 11px system-ui, sans-serif';
    ctx.fillText(lines[1], x + 7, ty + 20);
  }
}

function draw() {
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
  updateHud();
  updateSide();
}

function currentFrame() {
  return buildSceneFrame({
    t: Math.round((performance.now() - state.startedAt)) / 1000,
    at: new Date().toISOString(),
    camera: { facing: state.source === 'camera' ? state.cam?.facing : 'unknown', width: video.videoWidth, height: video.videoHeight },
    timeOfDay: state.timeOfDay ?? undefined,
    insets: state.insets.list().map((i) => ({ id: i.id, box: i.box.map((v) => Math.round(v * 1000) / 1000), zoom: i.zoom ?? 1 })),
  });
}

function updateHud() {
  const t = state.timeOfDay;
  const side = state.source === 'camera' ? { user: 'Front camera', environment: 'Rear camera', unknown: 'Camera' }[state.cam.facing] : 'Video file';
  const chips = [];
  if (t) chips.push(`${t.state[0].toUpperCase()}${t.state.slice(1)} · ${Math.round(t.confidence * 100)}%`);
  chips.push(side, `${video.videoWidth}×${video.videoHeight}`, `${state.fps} fps`);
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
