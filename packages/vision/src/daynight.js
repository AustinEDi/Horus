// Day or night from the picture itself. Works on a tiny downscaled RGBA sample, so it costs almost nothing.

const NIGHT_BELOW = 0.22;
const DAY_ABOVE = 0.38;

// data: RGBA bytes (like canvas getImageData().data). Returns average brightness 0..1 overall and for the top half (sky).
export function lumaStats(data, width, height) {
  const half = Math.floor(height / 2);
  let sum = 0, topSum = 0, topN = 0, n = 0, bright = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const l = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      sum += l; n++;
      if (l > 0.8) bright++;
      if (y < half) { topSum += l; topN++; }
    }
  }
  const mean = n ? sum / n : 0;
  return { mean, top: topN ? topSum / topN : mean, brightFraction: n ? bright / n : 0 };
}

// Rough prior from the clock: daylight hours in the person's own time zone. It never decides alone.
export function clockPrior(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h >= 6.5 && h < 17.5) return 'day';
  if ((h >= 5.5 && h < 6.5) || (h >= 17.5 && h < 19)) return 'dusk';
  return 'night';
}

export class DayNightEstimator {
  constructor({ alpha = 0.3, margin = 0.03 } = {}) {
    this.alpha = alpha;
    this.margin = margin;
    this.luma = null;
    this.state = null;
  }

  update(stats, date = new Date()) {
    const raw = 0.6 * stats.mean + 0.4 * stats.top;
    this.luma = this.luma === null ? raw : this.luma + this.alpha * (raw - this.luma);
    const l = this.luma;
    const m = this.state === null ? 0 : this.margin;
    const nightLimit = this.state === 'night' ? NIGHT_BELOW + m : NIGHT_BELOW - m;
    const dayLimit = this.state === 'day' ? DAY_ABOVE - m : DAY_ABOVE + m;
    this.state = l < nightLimit ? 'night' : l > dayLimit ? 'day' : 'dusk';
    const mid = (NIGHT_BELOW + DAY_ABOVE) / 2;
    let confidence;
    if (this.state === 'dusk') confidence = Math.max(0, 1 - Math.abs(l - mid) / ((DAY_ABOVE - NIGHT_BELOW) / 2)) * 0.6;
    else confidence = Math.min(1, Math.abs(l - mid) / mid);
    const clock = clockPrior(date);
    return {
      state: this.state,
      confidence: Math.round(confidence * 100) / 100,
      luma: Math.round(l * 1000) / 1000,
      clock,
      // A dark picture in daytime is more likely an indoor or covered camera than real night.
      indoor_dark_possible: this.state === 'night' && clock === 'day',
    };
  }
}
