// What a face shows right now: head direction and visible expression cues. Nothing here identifies anyone,
// and nothing here reads emotions. "smiling" means the mouth corners are raised, nothing more.

const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;

/**
 * Head pose in degrees from a 4x4 column-major transform (MediaPipe's facial transformation
 * matrix). Order is yaw (about y), then pitch (about x), then roll (about z). The signs follow
 * the model's matrix. Returns null for a missing or degenerate matrix.
 */
export function headPoseFromMatrix(m) {
  if (!m || m.length < 16 || m.some((v) => !Number.isFinite(v))) return null;
  const r02 = m[8];
  const r22 = m[10];
  const r12 = m[9];
  const r10 = m[1];
  const r11 = m[5];
  return {
    yaw: deg(Math.atan2(r02, r22)),
    pitch: deg(Math.asin(Math.max(-1, Math.min(1, -r12)))),
    roll: deg(Math.atan2(r10, r11)),
  };
}

/** Inverse of headPoseFromMatrix, used by the simulated face detector and tests. */
export function matrixFromHeadPose({ yaw = 0, pitch = 0, roll = 0 }) {
  const [cy, sy] = [Math.cos(rad(yaw)), Math.sin(rad(yaw))];
  const [cp, sp] = [Math.cos(rad(pitch)), Math.sin(rad(pitch))];
  const [cr, sr] = [Math.cos(rad(roll)), Math.sin(rad(roll))];
  const R = [
    [cy * cr + sy * sp * sr, -cy * sr + sy * sp * cr, sy * cp],
    [cp * sr, cp * cr, -sp],
    [-sy * cr + cy * sp * sr, sy * sr + cy * sp * cr, cy * cp],
  ];
  const m = new Array(16).fill(0);
  for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) m[c * 4 + r] = R[r][c];
  m[15] = 1;
  return m;
}


const clamp01 = (v) => Math.max(0, Math.min(1, v));
const avg = (...v) => v.reduce((a, b) => a + b, 0) / v.length;

/** Plain measures from MediaPipe's 52 blendshape weights, each 0 to 1. */
export function faceMeasures(bs) {
  const g = (k) => bs?.[k] ?? 0;
  return {
    smile: avg(g('mouthSmileLeft'), g('mouthSmileRight')),
    mouthOpen: g('jawOpen'),
    browRaise: avg(g('browInnerUp'), g('browOuterUpLeft'), g('browOuterUpRight')),
    eyesClosed: avg(g('eyeBlinkLeft'), g('eyeBlinkRight')),
    frown: avg(g('mouthFrownLeft'), g('mouthFrownRight')),
  };
}

/** Visible cues as short words. "neutral" when none stands out. */
export function expressionCues(m) {
  const cues = [];
  if (m.smile > 0.45) cues.push('smiling');
  if (m.mouthOpen > 0.35) cues.push('mouth open');
  if (m.browRaise > 0.45) cues.push('brows raised');
  if (m.eyesClosed > 0.6) cues.push('eyes closed');
  if (m.frown > 0.4) cues.push('frowning');
  return cues.length ? cues : ['neutral'];
}

export const PERSON_FACINGS = ['toward_camera', 'sideways', 'away', 'unknown'];
export const FACING_TEXT = Object.freeze({ toward_camera: 'facing camera', sideways: 'side on', away: 'turned away', unknown: 'facing unknown' });

/** Where the person faces, from head yaw (0 = straight at the camera). No face found means unknown. */
export function facingFrom(head) {
  if (!head) return 'unknown';
  const y = Math.abs(head.yaw);
  return y < 25 ? 'toward_camera' : y < 65 ? 'sideways' : 'away';
}

/** Smooths blendshape-like measures over time so cues do not flicker. */
export function smoothMeasures(prev, next, alpha = 0.5) {
  if (!prev) return { ...next };
  const out = {};
  for (const k of Object.keys(next)) out[k] = clamp01(prev[k] + alpha * (next[k] - prev[k]));
  return out;
}
