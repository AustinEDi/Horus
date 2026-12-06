export const SIGN_KINDS = Object.freeze(['stop', 'speed_limit', 'prohibition', 'warning', 'direction', 'info', 'number', 'text']);

/** A rough kind from the words alone. Order matters: "no parking" is a prohibition, not information. */
export function classifySign(text) {
  const t = String(text ?? '').trim();
  if (/^stop\b/i.test(t)) return 'stop';
  if (/speed|limit|km\s*\/?\s*h|kph|mph/i.test(t)) return 'speed_limit';
  if (/\bno\s+(parking|entry|stopping|smoking|access|dumping|trespassing|exit)\b|prohibited|do not|keep out/i.test(t)) return 'prohibition';
  if (/danger|warning|caution|beware|hazard|slippery|wet floor|high voltage|electric/i.test(t)) return 'warning';
  if (/\b(exit|entrance|entry|enter|way out|this way|ahead|detour|turn)\b|[→←↑↓]/i.test(t)) return 'direction';
  if (/\b(open|closed|toilets?|restrooms?|parking|reception|information|welcome|sale|police|hospital|pharmacy|school)\b/i.test(t)) return 'info';
  if (/^\d+$/.test(t)) return 'number';
  return 'text';
}
