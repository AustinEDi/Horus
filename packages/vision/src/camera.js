// Front and rear camera access. Pure helpers are separate from startCamera() so they can be tested without a camera.

export const nextFacing = (f) => (f === 'environment' ? 'user' : 'environment');

export function constraintsFor(facing, { width = 1280, height = 720, deviceId = null } = {}) {
  const video = { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30, max: 30 } };
  if (deviceId) video.deviceId = { exact: deviceId };
  else if (facing === 'user' || facing === 'environment') video.facingMode = { ideal: facing };
  return { audio: false, video };
}

// Desktop webcams report no facingMode, so we say 'unknown' instead of guessing.
export function facingFromSettings(settings) {
  const f = settings?.facingMode;
  return f === 'user' || f === 'environment' ? f : 'unknown';
}

export function zoomRange(capabilities) {
  const z = capabilities?.zoom;
  if (!z || typeof z.min !== 'number' || typeof z.max !== 'number' || z.max <= z.min) return null;
  return { min: z.min, max: z.max, step: z.step || 0.1 };
}

export function clampZoom(range, value) {
  if (!range) return null;
  return Math.min(range.max, Math.max(range.min, value));
}

export async function startCamera(video, facing = 'environment', opts = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera not available here. Open the page over https or on localhost.');
  const stream = await navigator.mediaDevices.getUserMedia(constraintsFor(facing, opts));
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const track = stream.getVideoTracks()[0];
  const settings = track?.getSettings ? track.getSettings() : {};
  const caps = track?.getCapabilities ? track.getCapabilities() : {};
  return {
    stream,
    track,
    facing: facingFromSettings(settings),
    width: settings.width || video.videoWidth,
    height: settings.height || video.videoHeight,
    zoom: zoomRange(caps),
  };
}

export function stopCamera(stream) {
  if (stream) for (const t of stream.getTracks()) t.stop();
}

export async function applyHardwareZoom(track, range, value) {
  const z = clampZoom(range, value);
  if (z === null) return null;
  await track.applyConstraints({ advanced: [{ zoom: z }] });
  return z;
}
