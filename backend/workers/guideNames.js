/**
 * Names, categories and markets for guide channels. Shared by the sync worker
 * (workers/guideLinks.js, which precomputes epg_guide_channels) and the guide
 * endpoint (services/guideService.js). No database access here.
 */
const STATES = {
  AL: 'ALABAMA', AK: 'ALASKA', AZ: 'ARIZONA', AR: 'ARKANSAS', CA: 'CALIFORNIA', CO: 'COLORADO', CT: 'CONNECTICUT',
  DE: 'DELAWARE', DC: 'WASHINGTON DC', FL: 'FLORIDA', GA: 'GEORGIA', HI: 'HAWAII', ID: 'IDAHO', IL: 'ILLINOIS',
  IN: 'INDIANA', IA: 'IOWA', KS: 'KANSAS', KY: 'KENTUCKY', LA: 'LOUISIANA', ME: 'MAINE', MD: 'MARYLAND',
  MA: 'MASSACHUSETTS', MI: 'MICHIGAN', MN: 'MINNESOTA', MS: 'MISSISSIPPI', MO: 'MISSOURI', MT: 'MONTANA',
  NE: 'NEBRASKA', NV: 'NEVADA', NH: 'NEW HAMPSHIRE', NJ: 'NEW JERSEY', NM: 'NEW MEXICO', NY: 'NEW YORK',
  NC: 'NORTH CAROLINA', ND: 'NORTH DAKOTA', OH: 'OHIO', OK: 'OKLAHOMA', OR: 'OREGON', PA: 'PENNSYLVANIA',
  RI: 'RHODE ISLAND', SC: 'SOUTH CAROLINA', SD: 'SOUTH DAKOTA', TN: 'TENNESSEE', TX: 'TEXAS', UT: 'UTAH',
  VT: 'VERMONT', VA: 'VIRGINIA', WA: 'WASHINGTON', WV: 'WEST VIRGINIA', WI: 'WISCONSIN', WY: 'WYOMING'
};

// Category by channel name. Order matters: first match wins.
const CATEGORY_RULES = [
  ['Sports', /\b(espn|fs1|fs2|fox sports|nfl|w?nba|nhl|mlb|mls|milb|ufl|golf|tennis|sports?|sec network|acc network|big ten|btn|bein|dazn|tudn|nbcsn|cbs sports|marquee|bally|fanduel|yes network|msg|nesn|sportsnet|root sports|spectrum sportsnet|olympic|willow|outdoor|sportsman|racing|speed|motor trend|fight|ufc|wwe)\b/i],
  ['News', /\b(news|cnn|hln|msnbc|ms now|cnbc|bloomberg|newsmax|newsnation|bbc world|c-?span|weather|fox business|cheddar)\b/i],
  ['Movies', /\b(hbo\d?|hbo (?:comedy|family|signature|zone|latino)|cinemax|moremax|actionmax|5starmax|max|showtime\d?|starz\d?|encore|mgm\+?|epix|tcm|turner classic|flix|movie|movies|fxm|ifc|sundance|reelz|hallmark|lifetime movie|lmn|indieplex|retroplex|sony movie|screenpix|paramount\+? network)\b/i],
  ['Kids', /\b(disney|nick|nicktoons|cartoon|boomerang|baby|kids|universal kids|discovery family|teen|toon|pbs kids)\b/i]
];
const categoryOf = (name) => (CATEGORY_RULES.find(([, re]) => re.test(name)) || ['Entertainment'])[0];

/** "ReelzChannel HD" → "ReelzChannel"; "truTV HD (Pacific)" → "truTV (West)". */
function displayName(epgName) {
  return String(epgName)
    .replace(/\((pacific|west)\)/i, '(West)')
    .replace(/\((east)\)/i, '')
    .replace(/\b(HD|UHD|FHD|SD)\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const NETWORKS = /\b(ABC|CBS|NBC|FOX|PBS|CW|MyNetworkTV|MyTV|ION|Telemundo|Univision|UniM[aá]s|Estrella|Azteca|MeTV|IND)\b/i;

const STATE_WORDS = Object.entries(STATES).map(([code, full]) => [code, full, new RegExp(`(^|[^A-Z])${code}([^A-Z]|$)`)]);

/**
 * A local's label ("ABC 15 · KNXV"), state and place words from its feeds'
 * names. Network and channel number are voted on separately: most feeds say
 * just "ABC KNXV", a few say "ABC 15".
 */
function localInfo(callsign, feedNames) {
  const nets = new Map(), nums = new Map(), states = new Map(), words = new Map();
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const n of feedNames) {
    const up = n.toUpperCase();
    const net = NETWORKS.exec(n);
    if (net) {
      const label = /^mytv$/i.test(net[1]) ? 'MyTV' : /^(abc|cbs|nbc|fox|pbs|cw|ion|ind)$/i.test(net[1]) ? net[1].toUpperCase() : net[1];
      bump(nets, label);
      const num = /^\s*-?\s*(\d{1,2})(?:\.\d)?\b/.exec(n.slice(net.index + net[0].length));
      if (num) bump(nums, `${label}|${num[1]}`);
    }
    for (const [code, full, re] of STATE_WORDS) {
      if (re.test(up) || up.includes(full)) bump(states, code);
    }
    for (const w of up.replace(/\([^)]*\)/g, ' ').split(/[^A-Z]+/)) if (w.length >= 4) bump(words, w);
  }
  const best = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const network = best(nets);
  const numKey = network && best(new Map([...nums].filter(([k]) => k.startsWith(`${network}|`))));
  const label = network ? `${network}${numKey ? ` ${numKey.split('|')[1]}` : ''}` : null;
  const places = [...words.entries()].filter(([, c]) => c >= 2).map(([w]) => w).slice(0, 40).join(' ');
  return { name: label ? `${label} · ${callsign}` : callsign, state: best(states), places };
}

/** Gracenote "_ll_" logos are dark ink for light backgrounds; flag them so the UI can render them light. */
const darkInkLogo = (icon) => /tmsimg\.com\/assets\/s\d+_ll_/.test(icon || '');
const stationId = (icon) => (/tmsimg\.com\/assets\/s(\d+)_/.exec(icon || '') || [])[1] || null;

module.exports = { categoryOf, displayName, localInfo, darkInkLogo, stationId, STATES };
