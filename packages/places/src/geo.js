// Maths for "which known place is the camera looking at": distances, bearings and camera direction from the phone's sensors.

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function haversineM(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Compass bearing from point 1 to point 2, 0 to 360 clockwise from north. */
export function bearingDeg(lat1, lon1, lat2, lon2) {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Signed angle from a to b in -180..180 (positive = b is clockwise of a, so to the right when facing a). */
export const angleDiff = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;

/** Moves an angle part of the way to a new one the short way round (for a steady compass). */
export function smoothAngle(prev, next, alpha = 0.25) {
  if (prev === null || prev === undefined) return next;
  return (prev + alpha * angleDiff(prev, next) + 360) % 360;
}

/**
 * Where the camera points, from the phone's absolute orientation (alpha, beta, gamma in degrees, as in the
 * W3C deviceorientation event with alpha measured from north). The rear camera looks out of the back of the
 * phone, the front camera out of the screen. Heading is null when the camera points nearly straight up or down.
 */
export function cameraPose({ alpha, beta, gamma }, facing = 'environment') {
  const a = rad(alpha), b = rad(beta), g = rad(gamma);
  // direction the screen faces, in east, north, up
  const e = Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g);
  const n = Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g);
  const u = Math.cos(b) * Math.cos(g);
  const s = facing === 'user' ? 1 : -1;
  const pitch = deg(Math.asin(clamp(s * u, -1, 1)));
  const heading = Math.abs(pitch) > 70 ? null : (deg(Math.atan2(s * e, s * n)) + 360) % 360;
  return { heading, pitch };
}

/** Focal length in pixels from the field of view along the picture's longer side. */
export function focalFromFov(vw, vh, fovLongDeg) {
  return (Math.max(vw, vh) / 2) / Math.tan(rad(fovLongDeg) / 2);
}

export function horizontalFovDeg(vw, vh, fovLongDeg) {
  return 2 * deg(Math.atan(vw / 2 / focalFromFov(vw, vh, fovLongDeg)));
}

/** Where a direction lands across the picture, 0 (left edge) to 1 (right edge); outside 0..1 means out of view. */
export function screenX(diffDeg, vw, vh, fovLongDeg) {
  return 0.5 + (focalFromFov(vw, vh, fovLongDeg) * Math.tan(rad(clamp(diffDeg, -89, 89)))) / vw;
}
