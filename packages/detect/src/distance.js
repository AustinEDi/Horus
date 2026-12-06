// Distance from one camera, by how big a known kind of thing looks (pinhole model):
//   distance = focal length (px) x real size (m) / size in the picture (px)
// It is an estimate (about 20 to 40 percent off), good for "about 3 m", not for measuring.

// dim: which side of the box carries the size ('h' height, 'w' width). size: typical metres.
// spread: how much real things of this kind vary (0.2 = about 20 percent).
export const REAL_SIZES = Object.freeze({
  person: { dim: 'h', size: 1.7, spread: 0.2 },
  face: { dim: 'w', size: 0.14, spread: 0.15 },   // width of the face box (jaw to jaw)
  bicycle: { dim: 'h', size: 1.0, spread: 0.3 },
  car: { dim: 'h', size: 1.5, spread: 0.2 },
  motorcycle: { dim: 'h', size: 1.2, spread: 0.3 },
  bus: { dim: 'h', size: 3.2, spread: 0.15 },
  truck: { dim: 'h', size: 3.2, spread: 0.3 },
  train: { dim: 'h', size: 4.0, spread: 0.2 },
  'traffic light': { dim: 'h', size: 1.0, spread: 0.3 },
  'fire hydrant': { dim: 'h', size: 0.7, spread: 0.2 },
  'stop sign': { dim: 'h', size: 0.75, spread: 0.1 },
  'parking meter': { dim: 'h', size: 1.3, spread: 0.2 },
  bench: { dim: 'w', size: 1.5, spread: 0.25 },
  cat: { dim: 'h', size: 0.3, spread: 0.35 },
  dog: { dim: 'h', size: 0.5, spread: 0.4 },
  horse: { dim: 'h', size: 1.6, spread: 0.15 },
  sheep: { dim: 'h', size: 0.8, spread: 0.25 },
  cow: { dim: 'h', size: 1.4, spread: 0.15 },
  elephant: { dim: 'h', size: 3.0, spread: 0.2 },
  bear: { dim: 'h', size: 1.2, spread: 0.4 },
  zebra: { dim: 'h', size: 1.4, spread: 0.15 },
  giraffe: { dim: 'h', size: 4.5, spread: 0.25 },
  backpack: { dim: 'h', size: 0.5, spread: 0.3 },
  suitcase: { dim: 'h', size: 0.65, spread: 0.3 },
  bottle: { dim: 'h', size: 0.25, spread: 0.25 },
  cup: { dim: 'h', size: 0.1, spread: 0.35 },
  chair: { dim: 'h', size: 0.9, spread: 0.2 },
  couch: { dim: 'w', size: 2.0, spread: 0.25 },
  'dining table': { dim: 'w', size: 1.5, spread: 0.35 },
  tv: { dim: 'w', size: 1.0, spread: 0.4 },
  laptop: { dim: 'w', size: 0.33, spread: 0.15 },
  keyboard: { dim: 'w', size: 0.45, spread: 0.1 },
  'cell phone': { dim: 'h', size: 0.15, spread: 0.1 },
  book: { dim: 'h', size: 0.22, spread: 0.2 },
  microwave: { dim: 'w', size: 0.5, spread: 0.15 },
  refrigerator: { dim: 'h', size: 1.8, spread: 0.15 },
  'sports ball': { dim: 'h', size: 0.22, spread: 0.1 },
  skateboard: { dim: 'w', size: 0.8, spread: 0.1 },
});

export const DEFAULT_FOV_DEG = 70; // typical phone camera, measured along the longer side of the picture
const CAMERA_SPREAD = 0.1;         // extra uncertainty because the real field of view is not known exactly
const EDGE = 0.01;

/** Focal length in pixels. fovDeg is the field of view along the longer side of the picture. */
export function focalPx(vw, vh, fovDeg = DEFAULT_FOV_DEG) {
  return (Math.max(vw, vh) / 2) / Math.tan((fovDeg * Math.PI) / 360);
}

const round = (d) => (d < 10 ? Math.round(d * 10) / 10 : Math.round(d));

/**
 * box: { x, y, w, h } in 0..1. Returns null when the kind of thing has no known size or is too small
 * to measure. When the box touches the picture edge along its sizing side, only part of the thing is
 * visible, so the number is a minimum (min_only: true).
 */
export function estimateDistance({ label, box, vw, vh, fovDeg = DEFAULT_FOV_DEG }) {
  const ref = REAL_SIZES[label];
  if (!ref || !vw || !vh) return null;
  const px = ref.dim === 'h' ? box.h * vh : box.w * vw;
  if (px < 8) return null;
  const f = focalPx(vw, vh, fovDeg);
  const d = (f * ref.size) / px;
  const clipped = ref.dim === 'h'
    ? box.y <= EDGE || box.y + box.h >= 1 - EDGE
    : box.x <= EDGE || box.x + box.w >= 1 - EDGE;
  const rel = Math.hypot(ref.spread, CAMERA_SPREAD);
  return {
    distance_m: round(d),
    distance_uncertainty_m: round(d * rel),
    confidence: Math.round(Math.min(0.95, Math.max(0.1, 1 - rel * 1.5)) * (clipped ? 0.5 : 1) * 100) / 100,
    min_only: clipped,
    basis: 'size',
  };
}

/** What the person tapped is `knownDistanceM` away: work out the field of view that makes the estimate match. */
export function calibrateFov({ label, box, knownDistanceM, vw, vh }) {
  const ref = REAL_SIZES[label];
  if (!ref || !(knownDistanceM > 0)) return null;
  const px = ref.dim === 'h' ? box.h * vh : box.w * vw;
  if (px < 8) return null;
  const f = (knownDistanceM * px) / ref.size;
  const fov = (2 * Math.atan(Math.max(vw, vh) / 2 / f) * 180) / Math.PI;
  return Math.round(Math.min(120, Math.max(30, fov)) * 10) / 10;
}

/** Text for the tab on a box. */
export function formatDistance(est) {
  if (!est) return '';
  const d = est.distance_m;
  if (d > 30) return '>30 m';
  return `${est.min_only ? '≥' : '~'}${d} m`;
}

/** Smooths a distance over time (on the log scale, so near and far behave alike). */
export function smoothDistance(prev, next, alpha = 0.3) {
  if (!prev) return next;
  return Math.exp(Math.log(prev) + alpha * (Math.log(next) - Math.log(prev)));
}

/**
 * A person's distance: the body gives the better number unless the body is cut off by the picture edge,
 * then the face (if one was found) is used instead.
 */
export function personDistance(body, face) {
  if (body && !body.min_only) return body;
  if (face) return { ...face, basis: 'face' };
  return body ?? null;
}
