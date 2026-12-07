const pct = (v) => (v === null || v === undefined ? '  -  ' : `${(v * 100).toFixed(0)}%`.padStart(5));

/** Plain text report for the terminal. */
export function formatReport({ detection, distance, text }) {
  const L = [];
  if (detection) {
    L.push(`Boxes (${detection.images} pictures, overlap of at least ${detection.min_iou} counts as a hit)`);
    L.push('class            hits  false  missed  precision  recall    F1  overlap');
    const row = (name, c) => `${name.padEnd(16)} ${String(c.tp).padStart(4)} ${String(c.fp).padStart(6)} ${String(c.fn).padStart(7)}  ${pct(c.precision)}      ${pct(c.recall)}   ${pct(c.f1)}  ${c.mean_iou === null ? '  -' : c.mean_iou.toFixed(2)}`;
    for (const [k, c] of Object.entries(detection.classes)) L.push(row(k, c));
    L.push(row('ALL', detection.overall));
    L.push('(false = boxes with nothing true under them; missed = true things nobody boxed)');
  }
  if (distance) {
    L.push('', 'Distance');
    L.push(distance.n
      ? `${distance.n} measured · typical error ${distance.median_abs_error_m} m (${distance.median_abs_error_pct}%) · ${(distance.within_20_pct * 100).toFixed(0)}% within 20% · leans ${distance.bias_pct > 0 ? 'too far' : 'too near'} by ${Math.abs(distance.bias_pct)}%`
      : 'no measured distances found');
  }
  if (text) {
    L.push('', 'Sign text');
    L.push(text.n ? `${text.n} signs · ${(text.exact_match * 100).toFixed(0)}% read exactly · ${(text.char_error_rate * 100).toFixed(0)}% of characters wrong` : 'no sign text to compare');
  }
  return L.join('\n');
}
