import { linesFromTesseract } from './text.js';

const VERSION = '5.1.1';
const ESM = `https://cdn.jsdelivr.net/npm/tesseract.js@${VERSION}/dist/tesseract.esm.min.js`;

/**
 * Text reader built on Tesseract.js (Apache-2.0), loaded on demand: about 10 MB the first time (engine plus English
 * data), cached by the browser after that. Everything runs on the device. read(canvas) gives lines in canvas pixels.
 */
export function createTesseractEngine({ lang = 'eng', moduleUrl = ESM } = {}) {
  let worker = null;
  return {
    name: 'tesseract',
    async init() {
      const mod = await import(moduleUrl);
      const createWorker = mod.createWorker ?? mod.default?.createWorker;
      if (!createWorker) throw new Error('Tesseract.js did not load');
      worker = await createWorker(lang);
    },
    async read(canvas) {
      if (!worker) throw new Error('Text reader not initialised. Call init() first.');
      const { data } = await worker.recognize(canvas);
      return linesFromTesseract(data);
    },
    async close() {
      await worker?.terminate();
      worker = null;
    },
  };
}
