/**
 * Fake detections for trying Horus with no model and for tests: a person walking left to right, a dog
 * that stays put, a car that drives across, a stop sign, and a bottle that flickers in and out.
 * Order changes every call, as a real detector's does.
 */
export function createSyntheticDetector() {
  let calls = 0;
  return {
    name: 'synthetic',
    async init() {},
    detect(_input, tsMs) {
      const t = tsMs / 1000;
      const j = (k) => 0.004 * Math.sin(7 * t + k);
      const out = [
        { label: 'person', score: 0.9, box: { x: 0.15 + 0.5 * (0.5 + 0.5 * Math.sin(0.4 * t)), y: 0.3, w: 0.14, h: 0.55 } },
        { label: 'dog', score: 0.8, box: { x: 0.08 + j(1), y: 0.66, w: 0.14, h: 0.2 } },
        { label: 'car', score: 0.85, box: { x: ((0.1 * t) % 1.2) - 0.2 > 0.78 ? 0.78 : Math.max(0, ((0.1 * t) % 1.2) - 0.2), y: 0.55, w: 0.2, h: 0.18 } },
        { label: 'stop sign', score: 0.9, box: { x: 0.8 + j(2), y: 0.2, w: 0.08, h: 0.14 } },
      ];
      if (Math.sin(0.9 * t) > 0) out.push({ label: 'bottle', score: 0.7, box: { x: 0.45 + j(3), y: 0.7, w: 0.04, h: 0.12 } });
      calls += 1;
      const shift = calls % out.length;
      return [...out.slice(shift), ...out.slice(0, shift)];
    },
    close() {},
  };
}
