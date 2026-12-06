import { haversineM, bearingDeg, angleDiff, screenX } from './geo.js';

/**
 * Which places are in front of the camera. fix: { lat, lon }. headingDeg: where the camera points (null if unknown).
 * Compass and GPS are both rough, so the field of view is widened by toleranceDeg on each side.
 * Returns places with distance, bearing, how far off centre they are, whether they are in view and a rough confidence,
 * best first: places in view and close come before the rest.
 */
export function rankPlaces(places, fix, { headingDeg = null, hfovDeg = 60, vw = 1280, vh = 720, fovLongDeg = 70, maxDistM = 1000, toleranceDeg = 8 } = {}) {
  const half = hfovDeg / 2 + toleranceDeg;
  return places
    .map((p) => {
      const dist = haversineM(fix.lat, fix.lon, p.lat, p.lon);
      const bearing = bearingDeg(fix.lat, fix.lon, p.lat, p.lon);
      const diff = headingDeg === null ? null : angleDiff(headingDeg, bearing);
      const inView = diff !== null && Math.abs(diff) <= half && dist <= maxDistM && dist >= 5;
      let confidence = 0;
      if (inView) {
        const off = Math.abs(diff) / half;                       // 0 centred, 1 at the edge
        // GPS and compass are both rough and buildings crowd together, so this never claims more than 80 percent
        confidence = Math.max(0.1, Math.min(0.8, 0.75 - 0.35 * off - Math.min(dist, 1500) / 4000));
        if (p.wikipedia || p.wikidata) confidence = Math.min(0.8, confidence + 0.05);
      }
      return {
        ...p,
        distance_m: Math.round(dist),
        bearing_deg: Math.round(bearing),
        off_centre_deg: diff === null ? null : Math.round(diff),
        in_view: inView,
        x: inView ? Math.max(0, Math.min(1, screenX(diff, vw, vh, fovLongDeg))) : null,
        confidence: Math.round(confidence * 100) / 100,
      };
    })
    .filter((p) => p.distance_m <= maxDistM)
    .sort((a, b) => (Number(b.in_view) - Number(a.in_view)) || (b.confidence - a.confidence) || (a.distance_m - b.distance_m));
}
