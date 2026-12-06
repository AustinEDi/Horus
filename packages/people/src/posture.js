// Posture from the shape of the person's box. Cheap and rough: it only needs the person detector.

/**
 * box: { x, y, w, h } in 0..1. vw, vh: picture size in pixels (so the ratio is true to the picture).
 * Returns { posture: 'standing' | 'sitting' | 'lying' | 'unknown', confidence, partial }.
 * A person cut off by the top or bottom edge is only partly visible, so the shape says little.
 */
export function postureFromBox(box, vw, vh) {
  const e = 0.01;
  const partial = box.y <= e || box.y + box.h >= 1 - e;
  const ratio = (box.h * vh) / (box.w * vw);
  if (partial) return { posture: 'unknown', confidence: 0, partial: true };
  if (ratio >= 2.0) return { posture: 'standing', confidence: Math.min(0.9, 0.5 + (ratio - 2.0) * 0.3), partial: false };
  if (ratio >= 1.2) return { posture: 'sitting', confidence: 0.45, partial: false };
  if (ratio < 0.9) return { posture: 'lying', confidence: Math.min(0.8, 0.4 + (0.9 - ratio)), partial: false };
  return { posture: 'unknown', confidence: 0.2, partial: false };
}
