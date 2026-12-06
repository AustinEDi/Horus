// Minimum-cost assignment (Hungarian algorithm), copied from MotionTRC so Horus has no dependency on it.

/** Returns [{ row, col }]. Costs must be finite. */
export function assign(cost) {
  const n = cost.length;
  if (n === 0 || cost[0].length === 0) return [];
  const transposed = n > cost[0].length;
  const a = transposed ? cost[0].map((_, c) => cost.map((row) => row[c])) : cost;
  const R = a.length;
  const C = a[0].length; // R <= C
  const u = new Array(R + 1).fill(0);
  const v = new Array(C + 1).fill(0);
  const p = new Array(C + 1).fill(0);
  const way = new Array(C + 1).fill(0);
  for (let i = 1; i <= R; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(C + 1).fill(Infinity);
    const used = new Array(C + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= C; j += 1) {
        if (used[j]) continue;
        const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= C; j += 1) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  const out = [];
  for (let j = 1; j <= C; j += 1) {
    if (p[j] === 0) continue;
    out.push(transposed ? { row: j - 1, col: p[j] - 1 } : { row: p[j] - 1, col: j - 1 });
  }
  return out;
}
