// Tidying what the model says, and the instruction it is given.

export const DEFAULT_PROMPT =
  'Describe this scene in two or three short sentences for a robot that has to move around in it. ' +
  'Say where things are (left, right, ahead, near, far), what the place is (indoors, street, room, garden), and anything that matters for safety. ' +
  'Do not identify anyone, and do not guess anyone\'s age, gender, ethnicity or feelings. Say "a person" instead.';

/** Instruction text. extra: hints the person typed ("what is on the table?"), kept short. */
export function buildPrompt(extra = '') {
  const e = String(extra ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return e ? `${DEFAULT_PROMPT} Also answer: ${e}` : DEFAULT_PROMPT;
}

/** Strips chat leftovers, collapses spaces, and cuts at a sentence end if the text is too long. */
export function cleanDescription(raw, maxChars = 600) {
  let t = String(raw ?? '')
    .replace(/<\/?[a-z_|]+>/gi, ' ')
    .replace(/^\s*(assistant|user)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > maxChars) {
    const cut = t.slice(0, maxChars);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    t = end > maxChars * 0.4 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
  }
  return t;
}

/** Longest edge to feed the model. Smaller is faster and uses less memory; 512 is one image tile. */
export function fitSize(w, h, longest = 512) {
  const k = Math.min(1, longest / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
