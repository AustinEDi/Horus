import { cameraPose, smoothAngle } from './geo.js';

/** GPS watch. Returns a stop function. onFix({ lat, lon, accuracyM }), onError(message). */
export function watchLocation(onFix, onError) {
  if (!navigator.geolocation) { onError('This browser has no location access.'); return () => {}; }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
    (e) => onError(e.code === 1 ? 'Location permission was refused.' : 'Could not get a location fix.'),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

/**
 * Compass and tilt. Needs a phone with a magnetometer. onPose({ heading, pitch }) where heading is where the camera points
 * (smoothed). getFacing() says which camera is on. Returns a stop function.
 */
export function watchPose(onPose, getFacing) {
  let smooth = null;
  const handler = (e) => {
    if (e.alpha === null || e.alpha === undefined || e.beta === null || e.gamma === null) return;
    if (e.type === 'deviceorientation' && !e.absolute) return;        // relative alpha has no north
    const { heading, pitch } = cameraPose({ alpha: e.alpha, beta: e.beta, gamma: e.gamma }, getFacing());
    smooth = heading === null ? null : smoothAngle(smooth, heading);
    onPose({ heading: smooth, pitch });
  };
  window.addEventListener('deviceorientationabsolute', handler);
  window.addEventListener('deviceorientation', handler);
  return () => {
    window.removeEventListener('deviceorientationabsolute', handler);
    window.removeEventListener('deviceorientation', handler);
  };
}
