import { matrixFromHeadPose } from './cues.js';

/**
 * A fake face for the synthetic walking person from the detect package (same formula), so the face layer can be
 * tried with no model: the head turns slowly and the smile comes and goes.
 */
export function createSyntheticFaceDetector() {
  return {
    name: 'synthetic-face',
    async init() {},
    detect(_input, tsMs) {
      const t = tsMs / 1000;
      const px = 0.15 + 0.5 * (0.5 + 0.5 * Math.sin(0.4 * t));
      const smile = 0.5 + 0.5 * Math.sin(0.8 * t);
      return [{
        box: { x: px + 0.03, y: 0.31, w: 0.08, h: 0.1 },
        blendshapes: { mouthSmileLeft: smile, mouthSmileRight: smile, jawOpen: 0.1, browInnerUp: 0.1 },
        matrix: matrixFromHeadPose({ yaw: 40 * Math.sin(0.3 * t), pitch: 0, roll: 0 }),
      }];
    },
    close() {},
  };
}
