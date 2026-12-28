/**
 * Turn a tile's channel name into a search that finds the same channel elsewhere.
 *
 * Providers name one channel many ways ("US | Reelz", "USA Reelz", "US - REELZ HD ◉"), so the
 * name of the tile, searched as is, finds only itself (2026-12-25: "US | Reelz" returned nothing
 * while 63 other providers carried Reelz).
 */
import { isDivider } from './channelName';

const SEPARATOR = /\s*[|:┃│]\s*|\s+[-–]\s+/;
const DECORATION = /\[[^\]]*\]|\([^)]*\)|▪[^▪]*▪/g;
const REGION = new Set(['us', 'usa', 'uk', 'ca', 'can', 'en', 'eng']);
const TAG = new Set([
  'hd', 'fhd', 'uhd', 'sd', '4k', '8k', '1080p', '1080', '720p', '720', '480p', 'hevc', 'h264', 'h265', 'hdr',
  'raw', 'vip', 'alt', 'alternate', 'alternative', 'backup', '24/7', '60fps'
]);
// Words that name nothing alone: "USA Network" must not become "Network".
const GENERIC = new Set(['network', 'channel', 'tv', 'today', 'open', 'news', 'sports', 'east', 'west']);
// Provider group names that mean another country's version.
const REGION_WORD = /^[^\p{L}\p{N}]*(brasil|brazil|latino|latin|deportes|ex-?yu|arabic|turk|espa[nñ]a|mexico|canada)(?![\p{L}\p{N}])/iu;
// "NCAAF 01: ESPN" is a slot for one game, not ESPN.
const GAME_SLOT = /^[^\p{L}\p{N}]*(ncaa[a-z]?|nfl|nba|wnba|nhl|mlb|mls|epl|ufc|ppv)\s*\d+\s*[:|]/iu;
const MATCHUP = /\s(?:at|vs\.?|v|@)\s/i;

const words = (s) => s.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+!]+$/gu, '')).filter(Boolean);
const lower = (w) => w.toLowerCase();

const CLEAN_LEAD = 10;

/** A game ("Wild at Oilers"), not a channel. */
export const isMatchup = (name) => MATCHUP.test(String(name || ''));

/** The provider's name without its prefix, quality tags and decorations: "US | Reelz" → "Reelz". */
export function channelSearchName(raw) {
  const original = String(raw || '').trim();
  if (!original || isMatchup(original)) return original;
  const parts = original.normalize('NFKC').replace(DECORATION, ' ').replace(/\s+\+(?=\s|$)/g, '+').split(SEPARATOR)
    .map((part) => {
      const kept = words(part).filter((w) => !TAG.has(lower(w)));
      const rest = kept.filter((w, i) => !(REGION.has(lower(w)) && (i === 0 || i === kept.length - 1)));
      if (rest.length === 0) return [];
      return rest.every((w) => GENERIC.has(lower(w))) ? kept : rest;
    })
    .filter((part) => part.length > 0);
  const named = parts.filter((part) => part.some((w) => /\p{L}{3}/u.test(w)));
  const best = named[named.length - 1] || parts[parts.length - 1];
  if (!best) return original;
  // "Reelz Channel" and "Reelz" are one channel.
  const short = best.length > 1 && lower(best[best.length - 1]) === 'channel' ? best.slice(0, -1)
    : best.map((w) => w.replace(/^(\p{L}{3,})channel$/iu, '$1'));
  const name = short.join(' ');
  return name.length >= 2 ? name : original;
}

const identity = (name) => words(channelSearchName(name))
  .map(lower).filter((w) => w !== 'and' && w !== 'east').sort().join(' ');

/** The country a name is labelled for ("US | Reelz", "USA Reelz" → "us"), or null. */
export function channelRegion(raw) {
  const full = String(raw || '').normalize('NFKC').trim();
  const name = full.replace(DECORATION, ' ').trim();
  const word = REGION_WORD.exec(name);
  if (word) return lower(word[1]);
  const label = [
    /^\(([A-Z]{2,3})\)/.exec(full),
    /^[^\p{L}\p{N}]*([A-Za-z]{2,3})\s*(?:[|:┃│]|[-–]\s)/u.exec(name),
    /^(USA?|UK|CA)\s/i.exec(name),
    /\s(USA?|UK)$/.exec(name),
    /[|┃│]\s*([A-Z]{2})$/.exec(name)
  ].find((m) => m && !TAG.has(lower(m[1])))?.[1];
  if (!label) return null;
  return { usa: 'us', can: 'ca', gb: 'uk' }[lower(label)] || lower(label);
}

/**
 * "USA: REELZ HD" is Reelz; "REELZ Famous & Infamous" and "ESPN 2" (for ESPN) are other channels.
 * With `region`, a copy labelled for another country ("AR: HBO" for a US tile) isn't it either.
 */
export function isSameChannel(name, wanted, region = null, isShow = false) {
  if (GAME_SLOT.test(name) || (!isShow && name.includes('24/7'))) return false; // a game, or one show all day
  if (isDivider(name) || identity(name) !== identity(wanted)) return false;
  const theirs = region && channelRegion(name);
  return !theirs || theirs === region;
}

/** How to ask search-channel for this name. */
export function channelSearchRequest(raw) {
  const name = String(raw || '').trim();
  const isChannel = !isMatchup(name);
  return {
    query: isChannel ? channelSearchName(name) : name,
    isChannel,
    region: isChannel ? channelRegion(name) : null,
    // Brand mode drops names holding "24/7" (it reads them as dates), so those stay in event mode.
    mode: isChannel && !/\d{1,2}\/\d{1,2}/.test(name) ? 'brand' : 'event'
  };
}

/**
 * The usual ways providers write it. A short name like "ESPN" on its own is buried under hundreds
 * of numbered event slots (":ESPN+ 100"), and the search gives up before reaching the channel.
 */
export function usualSpellings(query, region) {
  const labels = !region || region === 'us' ? ['US', 'USA'] : [region.toUpperCase()];
  return labels.flatMap((l) => [`${l}: ${query}`, `${l}| ${query}`, `${l} | ${query}`, `${l} - ${query}`, `${l} : ${query}`, `${l} ${query}`]);
}

/**
 * Work out what to ask for before any stream is tested. The server ranks "REELZ Famous &
 * Infamous" above "USA Reelz", so names that are another channel are excluded up front.
 * `list(body)` returns ranked candidates without opening a stream; the returned body goes to the
 * real search. `null` means no other copy of this channel exists.
 */
export async function planChannelSearch({ query, mode, region }, list, rounds = 5) {
  const spellings = usualSpellings(query, region);
  const attempts = [{ query, mode }, { query: spellings[0], mode: 'brand', aliases: spellings }];
  let best = null;
  for (const attempt of attempts) {
    const others = new Set();
    for (let round = 0; round < rounds; round += 1) {
      const body = { ...attempt, excludeChannelNames: [...others] };
      // Each round needs the names found by the one before it.
      // eslint-disable-next-line no-await-in-loop
      const candidates = await list(body);
      const right = candidates.map((c) => isSameChannel(c.name, query, region, mode === 'event'));
      const wrongAt = right.indexOf(false);
      const lead = wrongAt === -1 ? right.length : wrongAt; // right copies tested before a wrong one
      if (lead > (best?.lead || 0)) best = { lead, body };
      // Enough right ones in front, or nothing but right ones: the search can start.
      if (lead >= CLEAN_LEAD || (wrongAt === -1 && lead > 0)) return body;
      const before = others.size;
      candidates.forEach((c, i) => { if (!right[i]) others.add(c.name); });
      if (others.size === before) break;
    }
  }
  return best ? best.body : null;
}
