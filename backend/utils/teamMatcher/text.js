// Strip everything we've seen IPTV providers paste into channel names
// that isn't part of the actual channel identity. Runs on a lowercased
// copy, returns a normalised lowercased string.
const SCRUB_PATTERNS = [
  /\[(hd|fhd|uhd|4k|sd|720p|1080p|4k[a-z]*|backup|alt[a-z]*)\]/g,
  /\((hd|fhd|uhd|4k|sd|720p|1080p|backup|alt[a-z]*|east|west|central|pacific)\)/g,
  /\b(hd|fhd|uhd|4k|sd|720p|1080p)\b/g,
  /\b(east coast|west coast|pacific|central)\b/g,
  /^(us|usa|ca|uk|gb|es|mx|de|fr|it)\s*[:|-]\s*/,  // country prefix
  /\|\s*(us|usa|ca|uk|gb)\s*\|/g,
  /\s*\|\s*/g,                                        // pipes → spaces
  /[\u{1D400}-\u{1D7FF}]/gu,                          // mathematical alphanumeric unicode
  /\b(ᴿᴬᵂ|ᴴᴰ|ᶠᴴᴰ)\b/gu,
  /\s+/g                                              // collapse whitespace last
];

function scrub(text) {
  if (!text) return '';
  let s = String(text).toLowerCase();
  for (const pat of SCRUB_PATTERNS) {
    s = s.replace(pat, ' ');
  }
  return s.replace(/\s+/g, ' ').trim();
}

// Word-boundary containment. Escapes regex meta so aliases with dots
// ("D.C. United", "St. Louis") work. `\b` handles punctuation/whitespace
// edges, not mid-word hits.
function wordContains(haystack, needle) {
  if (!needle) return false;
  const escaped = String(needle).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
  } catch {
    return haystack.toLowerCase().includes(String(needle).toLowerCase());
  }
}

module.exports = { scrub, wordContains };
