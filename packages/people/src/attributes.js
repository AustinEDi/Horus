// Optional, off by default: an apparent age band and an apparent presentation label.
// Both are guesses from appearance, are often wrong, and are never used to identify anyone.
// No classifier ships in this step. An estimator is any object with { name, installed, estimate(video, faceBox) }.

export const AGE_BANDS = Object.freeze(['child', 'teen', 'adult', 'older_adult']);
export const PRESENTATIONS = Object.freeze(['feminine', 'masculine', 'unclear']);

export const noAttributes = Object.freeze({
  name: 'none',
  installed: false,
  async init() {},
  estimate() { return null; },
});

export function validateAttributes(a) {
  const errors = [];
  if (!a || typeof a !== 'object') return { ok: false, errors: ['attributes must be an object'] };
  const conf = (v, k) => { if (typeof v !== 'number' || v < 0 || v > 1) errors.push(`${k} must be 0..1`); };
  if (a.age_range !== undefined) {
    if (!AGE_BANDS.includes(a.age_range)) errors.push(`age_range must be one of ${AGE_BANDS.join(', ')}`);
    conf(a.age_confidence, 'age_confidence');
  }
  if (a.presentation !== undefined) {
    if (!PRESENTATIONS.includes(a.presentation)) errors.push(`presentation must be one of ${PRESENTATIONS.join(', ')}`);
    conf(a.presentation_confidence, 'presentation_confidence');
  }
  return { ok: errors.length === 0, errors };
}
