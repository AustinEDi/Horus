/** A fake look-up for trying the panel with no key and no network, and for tests. */
export function createSyntheticLookup() {
  let calls = 0;
  return {
    name: 'synthetic-lookup',
    get calls() { return calls; },
    async lookup() {
      calls += 1;
      return [{ name: 'Demo Tower', score: 0.82, lat: -26.0, lon: 28.1, mid: null }, { name: 'Demo Bridge', score: 0.31, lat: null, lon: null, mid: null }];
    },
  };
}
