/**
 * Read a provider's channel name into what a person would call it, plus the
 * tags providers pack into it. The raw name is always kept and shown too.
 *
 *   "SP - ESPN 2 HD"                         → ESPN 2 · SP · HD
 *   "UK - TNT SPORTS ESPN UHD"               → TNT SPORTS ESPN · UK · UHD
 *   "NCAAF 03: ESPNU"                        → ESPNU · NCAAF 03
 *   "US (ESPN 075) | Providence vs. Seton Hall (2026-02-11 19:30:00)"
 *        → Providence vs. Seton Hall · US · slot ESPN 075 · event at that time
 *   "NFL FLAG: Bears vs Bucs @ Jul 24 11:00 AM :ESPN+ 11"
 *        → Bears vs Bucs · NFL FLAG · slot ESPN+ 11 · event on Jul 24
 *   "##### ESPN PLAY #####"                  → a divider, not a channel
 */
const QUALITY = /\s*[([]?\b(UHD|4K|FHD|HD|SD|HEVC|H265|HDR|1080P|720P)\b[)\]]?\s*$/i;
const REGION = /^([A-Z]{2,3})\s*[-|:]\s+/;
const SLOT_PREFIX = /^([A-Z]{2,3})?\s*\(([^)]+)\)\s*\|\s*/; // "US (ESPN 075) | "
const LABEL_PREFIX = /^([A-Z][A-Z0-9 ]{1,14}?)\s*:\s+/; // "NCAAF 03: "
const WHEN = /\s*\((\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::\d{2})?)?\)\s*$/;
const DIVIDER = /^\s*[#=*~_|.-]{3,}/;
// M3U attributes a broken playlist left inside the name: tvg-logo="http…" group-title="…"
const M3U_ATTRS = /\s*[\w-]+="[^"]*"?/g;
// "@ Jul 24 3:30 AM :ESPN+ 01" (no year: the nearest such date not far ahead).
const AT_WHEN = /\s*@\s*([A-Z][a-z]{2})\s+(\d{1,2})(?:\s+(\d{1,2}):(\d{2})\s*([AP]M))?\s*(?::\s*(.+))?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const isDivider = (raw) => DIVIDER.test(String(raw || ''));

export function parseChannelName(raw, { now = new Date() } = {}) {
  let name = String(raw || '').trim();
  const out = { raw: name, name, region: null, quality: null, label: null, slot: null, when: null, stale: false, logo: null };
  const logoAttr = /tvg-logo="([^"]+)"?/.exec(name);
  if (logoAttr) out.logo = logoAttr[1];
  name = name.replace(M3U_ATTRS, '').replace(/["\s]+$/, '').trim();
  // URL-encoded names ("0%20FM"): show them decoded.
  if (/%[0-9A-Fa-f]{2}/.test(name)) { try { name = decodeURIComponent(name); } catch (_e) { /* not valid encoding: keep it */ } }
  if (!name) return out;

  const slot = SLOT_PREFIX.exec(name);
  if (slot) {
    out.region = slot[1] || null;
    out.slot = slot[2].trim();
    name = name.slice(slot[0].length);
  } else {
    const region = REGION.exec(name);
    if (region) { out.region = region[1]; name = name.slice(region[0].length); } else {
      const label = LABEL_PREFIX.exec(name);
      if (label) { out.label = label[1].trim(); name = name.slice(label[0].length); }
    }
  }

  const at = AT_WHEN.exec(name);
  if (at && MONTHS.includes(at[1])) {
    const [, mon, day, h, m, ap, slotName] = at;
    const hour = h ? Number(h) % 12 + (ap === 'PM' ? 12 : 0) : 0;
    const d = new Date(now.getFullYear(), MONTHS.indexOf(mon), Number(day), hour, m ? Number(m) : 0);
    // Without a year, a date more than two months ahead is last year's.
    if (d - now > 60 * 86400000) d.setFullYear(d.getFullYear() - 1);
    out.when = d;
    const endOfDay = new Date(d); endOfDay.setHours(23, 59, 59, 999);
    out.stale = endOfDay < now;
    if (slotName) out.slot = slotName.trim();
    name = name.slice(0, at.index);
  }

  const when = WHEN.exec(name);
  if (when) {
    const [, day, hh = '00', mm = '00'] = when;
    const at = new Date(`${day}T${hh}:${mm}:00`);
    if (!Number.isNaN(at.getTime())) {
      out.when = at;
      // An event slot keeps the last game's name; once that day has passed it
      // no longer says what the slot is showing.
      const endOfDay = new Date(at); endOfDay.setHours(23, 59, 59, 999);
      out.stale = endOfDay < now;
    }
    name = name.slice(0, when.index);
  }

  const q = QUALITY.exec(name);
  if (q && q.index > 0) { out.quality = q[1].toUpperCase().replace('1080P', '1080p').replace('720P', '720p'); name = name.slice(0, q.index); }

  out.name = name.trim() || out.raw;
  return out;
}

/** "Feb 11 · 7:30 PM" */
export const formatWhen = (d) => (d
  ? `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
  : '');

/** Initials for a channel with no logo: "ESPN 2" → "E2", "Cartoon Toons" → "CT". */
export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
