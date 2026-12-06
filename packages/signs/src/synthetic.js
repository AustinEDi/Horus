/**
 * A fake text reader for trying the sign layer with no download, and for tests. It "reads" STOP in the middle of
 * whatever it is given and a smaller NO PARKING line below it, with a little OCR slip on some reads.
 */
export function createSyntheticOcr() {
  let n = 0;
  return {
    name: 'synthetic-ocr',
    async init() {},
    async read(canvas) {
      n += 1;
      const w = canvas.width, h = canvas.height;
      return [
        { text: n % 3 === 0 ? 'ST0P' : 'STOP', confidence: 0.96, box: { x: w * 0.4, y: h * 0.35, w: w * 0.2, h: h * 0.1 } },
        { text: 'NO PARKING', confidence: 0.88, box: { x: w * 0.35, y: h * 0.55, w: w * 0.3, h: h * 0.06 } },
        { text: '#%@~', confidence: 0.9, box: { x: w * 0.05, y: h * 0.8, w: w * 0.1, h: h * 0.05 } },
        { text: 'blurry', confidence: 0.2, box: { x: w * 0.7, y: h * 0.8, w: w * 0.1, h: h * 0.05 } },
      ];
    },
    async close() {},
  };
}
