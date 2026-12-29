// ── Sport visual identity ────────────────────────────────────────────
// Each sport gets a distinctive brand color (pulled from real league
// palettes) plus a 3-letter league shorthand. Drives the row's left
// edge stripe and the SPORT/LEAGUE stacked badge.
const SPORT_THEME = {
  hockey:        { color: '#1e88e5', tag: 'NHL', label: 'HOCKEY' },
  basketball:    { color: '#ff7a00', tag: 'NBA', label: 'BASKETBALL' },
  baseball:      { color: '#dc2626', tag: 'MLB', label: 'BASEBALL' },
  football:      { color: '#0b3b75', tag: 'NFL', label: 'FOOTBALL' },
  soccer:        { color: '#00a651', tag: 'SOC', label: 'SOCCER' },
  mma:           { color: '#f59e0b', tag: 'MMA', label: 'MMA' },
  boxing:        { color: '#e11d48', tag: 'BOX', label: 'BOXING' },
  wrestling:     { color: '#b45309', tag: 'WWE', label: 'WRESTLING' },
  tennis:        { color: '#a3e635', tag: 'ATP', label: 'TENNIS' },
  golf:          { color: '#15803d', tag: 'PGA', label: 'GOLF' },
  cricket:       { color: '#16a34a', tag: 'CKT', label: 'CRICKET' },
  racing:        { color: '#ef4444', tag: 'F1',  label: 'RACING' },
  volleyball:    { color: '#fb923c', tag: 'VOL', label: 'VOLLEYBALL' },
  handball:      { color: '#6366f1', tag: 'HBL', label: 'HANDBALL' },
  rugby:         { color: '#22c55e', tag: 'RUG', label: 'RUGBY' },
  lacrosse:      { color: '#a855f7', tag: 'LAX', label: 'LACROSSE' },
  softball:      { color: '#ec4899', tag: 'SBL', label: 'SOFTBALL' },
  default:       { color: '#64748b', tag: 'SPT', label: 'SPORT' }
};

// ─── League tier classification ───────────────────────────────────────
// Sport_type alone is too coarse — MLB and NCAA Baseball both
// resolve to `baseball` and render the badge in the same red. The
// user can't tell them apart in a 50-event stack. This classifier
// returns a TIER which the badge uses to add a colored accent stripe
// (gold = pro top, cream = college, cyan = international, slate =
// pro-other), modulate saturation, and color-code the league text.
// Same sport color stays for muscle memory; tier accent is the
// glanceable differentiator.
export function classifyLeague(leagueName) {
  if (!leagueName) return 'unknown';
  const L = String(leagueName).toLowerCase().trim();

  // College / amateur — broadest first so "ncaa baseball" never
  // matches the pro set below.
  if (L.includes('ncaa') || L.includes('college') ||
      L.startsWith('cbb') || L.startsWith('cfb') ||
      L.includes('high school')) return 'college';

  // Pro-major — household-name top leagues. The eye associates
  // these with the sport's brand color so they get the strongest
  // (gold) accent and full saturation.
  const PRO_MAJOR = new Set([
    'mlb', 'nfl', 'nba', 'nhl', 'mls',
    'premier league', 'epl', 'pl',
    'la liga', 'laliga', 'bundesliga', 'serie a', 'ligue 1',
    'wnba', 'nwsl',
    'pga tour', 'pga',
    'atp', 'wta',
    'f1', 'formula 1', 'formula one', 'motogp',
    'ufc'
  ]);
  if (PRO_MAJOR.has(L)) return 'pro';

  // International / cross-border tournaments — cyan accent.
  if (L.includes('champions league') ||
      L.includes('europa league') ||
      L.includes('uefa') || L.includes('fifa') ||
      L.includes('world cup') || L.includes('copa') ||
      L.includes('olympics') || L.includes('davis cup') ||
      L.includes('concacaf') || L.includes('afc ') ||
      L.includes('international')) return 'international';

  // Pro-other — non-major pro leagues. Same sport color, muted
  // slate accent so they don't compete with pro-major for the eye.
  const PRO_OTHER = new Set([
    'liga mx', 'j league', 'j1 league', 'k league', 'kbo', 'npb',
    'afl', 'cfl',
    'liv golf', 'liv',
    'indycar', 'nascar', 'nascar cup series',
    'bellator', 'one championship', 'pfl', 'glory'
  ]);
  if (PRO_OTHER.has(L)) return 'pro-other';
  if (L.includes('league') || L.includes('tour') ||
      L.includes('series') || L.includes('championship') ||
      L.includes('cup')) return 'pro-other';

  return 'minor';
}

// Tier visual identity — accent color (top stripe + league text)
// and a saturation modulation factor applied to the badge body.
const TIER_THEME = {
  'pro':           { accent: '#fbbf24', satFactor: 1.00, accentGlow: 0.55 },  // gold — top tier
  'college':       { accent: '#fde68a', satFactor: 0.55, accentGlow: 0.30 },  // cream paper — NCAA pennant vibe
  'international': { accent: '#22d3ee', satFactor: 0.95, accentGlow: 0.50 },  // cyan — neutral cross-border
  'pro-other':     { accent: '#94a3b8', satFactor: 0.80, accentGlow: 0.25 },  // slate-400 — minor-pro
  'minor':         { accent: null,     satFactor: 0.70, accentGlow: 0 },     // no stripe
  'unknown':       { accent: null,     satFactor: 1.00, accentGlow: 0 }
};

export function themeFor(sportType, leagueName) {
  const tier = classifyLeague(leagueName);
  const tierTheme = TIER_THEME[tier] || TIER_THEME.unknown;
  const merge = (base) => ({
    ...base,
    league: leagueName || base.tag,
    tier,
    tierAccent: tierTheme.accent,
    tierSatFactor: tierTheme.satFactor,
    tierAccentGlow: tierTheme.accentGlow
  });

  if (!sportType) return merge(SPORT_THEME.default);
  const k = String(sportType).toLowerCase();
  // Direct hits first; fall back to "starts with" for variations
  // ("Soccer" vs "Soccer (Women's)") that ESPN sometimes returns.
  if (SPORT_THEME[k]) return merge(SPORT_THEME[k]);
  for (const key of Object.keys(SPORT_THEME)) {
    if (key !== 'default' && k.includes(key)) return merge(SPORT_THEME[key]);
  }
  return merge(SPORT_THEME.default);
}

// Short league string for the badge's secondary line. Long names
// like "UEFA Champions League" need shortening to fit 88px; NCAA
// variants collapse to just "NCAA" because the sport label above
// already says BASEBALL / FOOTBALL / etc. — no point repeating.
export function shortLeagueLabel(leagueName, tier, fallbackTag) {
  if (!leagueName) return fallbackTag || '';
  const L = String(leagueName);
  if (tier === 'college') {
    // "NCAA Baseball" / "NCAA Men's Basketball" → just "NCAA"
    // (sport name is already on the line above)
    return 'NCAA';
  }
  // Smart abbreviations for the long international names.
  const ABBREV = {
    'uefa champions league': 'UCL',
    'uefa europa league': 'UEL',
    'uefa conference league': 'UECL',
    'concacaf champions league': 'CCL',
    'afc champions league': 'ACL',
    'copa libertadores': 'LIBERTADORES',
    'copa sudamericana': 'SUDAMERICANA',
    'fifa world cup': 'WORLD CUP',
    'fifa club world cup': 'CLUB WC'
  };
  const abbrev = ABBREV[L.toLowerCase()];
  if (abbrev) return abbrev;
  // Default: uppercase and truncate.
  const up = L.toUpperCase();
  return up.length > 14 ? up.slice(0, 13) + '…' : up;
}

// Status visual identity — broadcast red for LIVE (industry
// convention), amber for upcoming, dimmed slate for done.
export const STATUS_THEME = {
  live:      { dot: '#ef4444', text: '#fee2e2', bg: 'rgba(239,68,68,0.16)', border: 'rgba(239,68,68,0.4)' },
  scheduled: { dot: '#fbbf24', text: '#fef3c7', bg: 'rgba(251,191,36,0.10)', border: 'rgba(251,191,36,0.3)' },
  final:     { dot: '#64748b', text: '#cbd5e1', bg: 'rgba(100,116,139,0.12)', border: 'rgba(100,116,139,0.3)' }
};
