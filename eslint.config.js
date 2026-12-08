// Flat config with no imports, so `npx eslint .` works without installing plugins.
const browserGlobals = {
  window: 'readonly', document: 'readonly', navigator: 'readonly', performance: 'readonly',
  URL: 'readonly', Blob: 'readonly', requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly',
  setInterval: 'readonly', clearInterval: 'readonly', console: 'readonly',
  ResizeObserver: 'readonly', structuredClone: 'readonly', getComputedStyle: 'readonly',
  location: 'readonly', history: 'readonly', TextEncoder: 'readonly', TextDecoder: 'readonly', globalThis: 'readonly', btoa: 'readonly', localStorage: 'readonly', URLSearchParams: 'readonly',
  DeviceOrientationEvent: 'readonly', AbortController: 'readonly',
};

export default [
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: browserGlobals },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: 'error',
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
];
