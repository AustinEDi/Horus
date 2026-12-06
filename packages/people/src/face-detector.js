const TASKS_VERSION = '0.10.14';
const BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VERSION}`;
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

/**
 * MediaPipe Face Landmarker (about 4 MB), loaded on demand. It finds faces, their expression weights and head
 * direction. It does not identify anyone, and the face mesh is reduced to a box straight away: the points are
 * never returned or kept. Returns [{ box: {x, y, w, h}, blendshapes, matrix }] in 0..1 image space.
 */
export function createMediaPipeFaceDetector({ numFaces = 4, modelUrl = MODEL } = {}) {
  let landmarker = null;
  return {
    name: 'mediapipe-face',

    async init() {
      const vision = await import(`${BASE}/+esm`);
      const fileset = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
      const make = (delegate) =>
        vision.FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: modelUrl, delegate },
          runningMode: 'VIDEO',
          numFaces,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        });
      try {
        landmarker = await make('GPU');
      } catch {
        landmarker = await make('CPU');
      }
    },

    detect(video, tsMs) {
      if (!landmarker) throw new Error('Face detector not initialised. Call init() first.');
      const res = landmarker.detectForVideo(video, tsMs);
      return res.faceLandmarks.map((lm, i) => {
        let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
        for (const p of lm) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
        return {
          box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
          blendshapes: Object.fromEntries(
            (res.faceBlendshapes?.[i]?.categories ?? []).filter((c) => c.categoryName !== '_neutral').map((c) => [c.categoryName, c.score])),
          matrix: res.facialTransformationMatrixes?.[i]?.data ? Array.from(res.facialTransformationMatrixes[i].data) : null,
        };
      });
    },

    close() {
      landmarker?.close();
      landmarker = null;
    },
  };
}
