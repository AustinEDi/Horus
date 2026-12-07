// A plain-language caption for a scene frame, made by a fixed template, so every saved picture has text to train on.
// It states only what the frame holds: no age, no gender, no identity, no feelings.

const where = (box) => {
  const cx = box[0] + box[2] / 2;
  return cx < 0.35 ? 'on the left' : cx > 0.65 ? 'on the right' : 'ahead';
};
const a = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
const dist = (e) => (e.distance_m === undefined ? '' : ` about ${e.distance_m < 10 ? e.distance_m : Math.round(e.distance_m)} m away`);
const POSTURE = { standing: 'standing', sitting: 'sitting', lying: 'lying down' };

export function captionFromFrame(f) {
  const parts = [];
  const tod = f.time_of_day?.state;
  parts.push(tod === 'night' ? 'It is night.' : tod === 'dusk' ? 'It is dusk.' : 'It is daytime.');
  for (const p of f.people ?? []) {
    const bits = [];
    if (p.posture && POSTURE[p.posture]) bits.push(POSTURE[p.posture]);
    if (p.expression?.cues?.length && p.expression.cues[0] !== 'neutral') bits.push(p.expression.cues.join(' and '));
    parts.push(`A person${bits.length ? `, ${bits.join(', ')},` : ''} is ${where(p.box)}${dist(p)}.`);
  }
  for (const o of f.objects ?? []) parts.push(`${a(o.label)[0].toUpperCase()}${a(o.label).slice(1)} ${o.label} is ${where(o.box)}${dist(o)}.`);
  for (const s of f.signs ?? []) parts.push(`A sign ${where(s.box)} reads "${s.text}".`);
  if (f.place) parts.push(`The camera is facing ${f.place.name}, about ${f.place.distance_m} m away.`);
  return parts.join(' ');
}
