// Gives each face to the person it belongs to: the face centre must sit inside the person's box, in the upper part.

export function matchFaces(people, faces) {
  const pairs = [];
  people.forEach((p, pi) => {
    const b = p.box;
    const anchor = { x: b.x + b.w / 2, y: b.y + b.h * 0.12 };
    faces.forEach((f, fi) => {
      const cx = f.box.x + f.box.w / 2;
      const cy = f.box.y + f.box.h / 2;
      const inside = cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h * 0.45;
      if (!inside || f.box.w > b.w * 1.2) return;
      pairs.push({ d: Math.hypot(cx - anchor.x, cy - anchor.y), pi, fi });
    });
  });
  pairs.sort((a, b) => a.d - b.d);
  const result = people.map(() => null);
  const used = new Set();
  for (const { pi, fi } of pairs) {
    if (result[pi] !== null || used.has(fi)) continue;
    result[pi] = fi;
    used.add(fi);
  }
  return result;
}
