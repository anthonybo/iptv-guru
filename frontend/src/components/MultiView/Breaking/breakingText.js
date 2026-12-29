export const shortenErr = (msg) => {
  if (!msg) return 'err';
  const m = String(msg).match(/\b(429|408|5\d{2})\b/);
  if (m) return m[1] === '429' ? '429 rate' : m[1];
  return String(msg).slice(0, 12);
};

/**
 * Strip a trailing channel-position number from a brand hint so the
 * downstream find-alternative search hits more variants.
 *
 *   "KCAL 9"       → "KCAL"
 *   "FOX 11 LA"    → "FOX LA"
 *   "ABC7 LA"      → "ABC LA"          (digits glued to letters too)
 *   "ESPN 2"       → "ESPN 2"          (kept — the 2 is part of the channel ID)
 *   "FOX NEWS"     → "FOX NEWS"        (no numbers, untouched)
 *
 * Heuristic: numbers immediately following CALL letters (KXXX) act as
 * a channel-position; numbers attached to *brand* names (ESPN 2, FS1,
 * CBS Sports 1) are part of the brand and must be preserved. We only
 * strip a bare number when it appears between a call-letter token
 * (KXXX or KXXXX or WXXX or WXXXX) and either end-of-string or a
 * location token.
 */
export function stripChannelNumber(s) {
  if (!s) return s;
  return String(s)
    // "KCAL 9" / "KCAL-9" → "KCAL"; "KCAL 9 LA" → "KCAL LA"
    .replace(/\b([KW][A-Z]{2,4})[-\s]+\d{1,3}\b/g, '$1')
    // "FOX 11 LA" / "ABC 7 LA" → "FOX LA"
    .replace(/\b(FOX|ABC|NBC|CBS|PBS|CW|MY)\s+\d{1,3}\b/gi, '$1')
    // "ABC7" / "FOX13" (glued) → "ABC" / "FOX"
    .replace(/\b(FOX|ABC|NBC|CBS|PBS|CW|MY)\d{1,3}\b/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatAge(ts) {
  if (!ts) return '—';
  const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  return `${Math.floor(secs / 3600)}h`;
}
