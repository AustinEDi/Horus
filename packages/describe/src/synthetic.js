import { cleanDescription } from './text.js';

/** A fake describer for trying the panel with no download, and for tests. Reads the picture size, says nothing real. */
export function createSyntheticDescriber() {
  return {
    name: 'synthetic-describer',
    device: 'none',
    async init(onProgress) { onProgress?.({ file: 'fake', loaded: 1, total: 1 }); },
    async describe(canvas, prompt, { onToken } = {}) {
      const words = `Demo description of a ${canvas.width} by ${canvas.height} picture. A person stands ahead and a sign is on the right.`.split(' ');
      for (const w of words) onToken?.(`${w} `);
      return cleanDescription(words.join(' '));
    },
    async close() {},
  };
}
