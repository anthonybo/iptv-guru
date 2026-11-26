/**
 * Breaking-events synthesis helpers: the LLM prompt/schema, the user-prompt
 * builder, and the text classifiers / source pickers used to shape events.
 * Split out of index.js; behaviour unchanged.
 */

const SYSTEM_PROMPT = `You are a real-time event extractor for a live-TV viewer app.

You receive TWO complementary signal streams:
  1. NEWS WIRES (GDELT) — articles filed by global news outlets in the last ~2 hours. These surface real-world incidents (fires, chases, accidents, weather, attacks, political events) the moment any outlet covers them, including hyperlocal incidents.
  2. REDDIT HOT THREADS — what people are actively discussing right now. These surface live sports moments, viral events, ongoing community attention.

Cluster the combined signals into 6–15 distinct ACTIVE events someone might want to watch on live TV right now. Prioritise:
  - HIGH-INTENSITY local incidents (chemical leaks, evacuations, pursuits, fires) — even if only one source covers them
  - LIVE sports games happening right now
  - BREAKING national/international news with TV broadcast coverage
  - Major weather events

Discard:
  - opinion pieces / op-eds / political commentary
  - week-old news / anniversaries / "remember when" posts
  - generic memes, advertising, off-topic content
  - duplicate framings of the same event across sources

For each event, produce ONE row capturing the most newsworthy framing. Combine signals across both streams when they describe the same event.

Respond with strict JSON. No prose, no markdown fences.`;

const SCHEMA = `{
  "events": [
    {
      "title": "short headline-style name (≤ 80 chars)",
      "type": "fire" | "chase" | "weather" | "disaster" | "protest" | "breaking" | "sport" | "politics" | "other",
      "location": "City, State/Country if extractable, else null",
      "summary": "one sentence, ≤ 160 chars",
      "channel_hints": ["KTLA", "KNBC", "FOX 11 LA", "ABC7 LA", "CNN", …],
      "confidence": "high" | "medium" | "low"
    }
  ]
}

channel_hints guidance — populate generously (5–8 hints per event when possible):

  LOCAL events (any incident with a specific US city/state location):
    Always include 3–6 local broadcast affiliates for that market, then add 1–2 national news as backup.
    City-to-affiliates reference (use the full list for that market, not just one):
      Los Angeles / Orange County / Southern California
        → KTLA, KNBC, KCBS, KCAL 9, KABC, FOX 11 LA, ABC7 LA, KTTV
      San Francisco / Bay Area
        → KGO, KPIX, KRON, KTVU, KNTV, ABC7 BAY AREA
      San Diego
        → KGTV, KFMB, KNSD, KUSI
      New York / NYC
        → WABC, WCBS, WNBC, WNYW, NY1, PIX11, ABC7 NY
      Chicago
        → WGN, WLS, WBBM, WMAQ, ABC7 CHICAGO
      Houston / Dallas / Texas
        → KHOU, KPRC, KTRK, KRIV, WFAA, KDFW
      Atlanta
        → WSB, WXIA, WGCL, WAGA
      Seattle, Phoenix, Miami, Boston, Philadelphia, Detroit, Denver, etc.
        → use ABC/NBC/CBS/FOX affiliate call letters for that market when you can.
    PLUS the national-news catch-alls: CNN, FOX NEWS, MSNBC.

  NATIONAL / international news:
    → CNN, FOX NEWS, MSNBC, BBC NEWS, AL JAZEERA, REUTERS, SKY NEWS

  WEATHER (hurricanes, storms, tornadoes):
    → THE WEATHER CHANNEL, plus local market affiliates for the impact zone.

  SPORTS:
    → ESPN, ESPN2, FOX SPORTS, NBC SPORTS, TNT, league-specific (NHL NETWORK, NFL NETWORK, MLB NETWORK, NBA TV)

Order most-specific (local) first, national as backup. Aim for 5–8 hints.`;

function buildUserPrompt({ threads, articles }) {
  const parts = [];

  if (Array.isArray(articles) && articles.length > 0) {
    const lines = articles.map((a, i) => {
      const age = Math.max(0, Math.round((Date.now() - a.publishedAt) / 60000));
      const country = a.sourceCountry ? `[${a.sourceCountry.slice(0, 14)}]` : '';
      const themes = a.themes?.length ? ` themes=${a.themes.slice(0, 3).join(',')}` : '';
      return `${i + 1}. ${age}m · ${a.domain || '?'} ${country}${themes}: ${a.title}`;
    }).join('\n');
    parts.push(`=== NEWS WIRES (last ~2h, ${articles.length} articles) ===\n${lines}`);
  }

  if (Array.isArray(threads) && threads.length > 0) {
    const lines = threads.map((t, i) => {
      const flair = t.flair ? ` [${t.flair}]` : '';
      return `${i + 1}. r/${t.sub}${flair} (score=${t.score}, ${t.numComments} comments, ${t.ageHours}h old): ${t.title}`;
    }).join('\n');
    parts.push(`=== REDDIT HOT (community attention) ===\n${lines}`);
  }

  if (parts.length === 0) {
    return 'No signals available right now. Return {"events": []}.';
  }

  return parts.join('\n\n') + '\n\nReturn JSON with the clustered events.';
}

function classifyByText(thread) {
  const t = thread.title.toLowerCase();
  const s = thread.sub.toLowerCase();
  if (s.includes('wildfire') || /fire|wildfire|blaze/.test(t)) return 'fire';
  if (s.includes('policechase') || /pursuit|chase/.test(t)) return 'chase';
  if (s === 'weather' || s.includes('hurricane') || /storm|tornado|hurricane/.test(t)) return 'weather';
  if (['nfl', 'nba', 'baseball', 'hockey', 'soccer', 'sports'].includes(s)) return 'sport';
  if (s === 'politics') return 'politics';
  if (s === 'publicfreakout') return 'breaking';
  return 'breaking';
}

function classifyArticle(article) {
  const t = String(article.title || '').toLowerCase();
  const themes = (article.themes || []).map((x) => String(x).toUpperCase()).join(' ');
  if (themes.includes('WILDFIRE')  || /\b(fire|wildfire|blaze|chemical\s+\w*tank)\b/.test(t)) return 'fire';
  if (themes.includes('TERROR')    || /attack|bombing|shooting|stabbing/.test(t)) return 'breaking';
  if (themes.includes('HURRICANE') || themes.includes('TORNADO') || /hurricane|tornado|storm|flood/.test(t)) return 'weather';
  if (/earthquake|tsunami|volcano|landslide/.test(t)) return 'disaster';
  if (/pursuit|chase|manhunt|standoff|hostage/.test(t)) return 'chase';
  if (/protest|rally|march|demonstrat/.test(t)) return 'protest';
  if (/(game|match|playoff|championship|finals?)\b/.test(t)) return 'sport';
  if (themes.includes('ELECTION') || /election|senate|congress|parliament|president/.test(t)) return 'politics';
  return 'breaking';
}

function normalizeType(t) {
  const v = String(t || '').toLowerCase();
  const allowed = ['fire', 'chase', 'weather', 'disaster', 'protest', 'breaking', 'sport', 'politics', 'other'];
  return allowed.includes(v) ? v : 'breaking';
}

function pickRelatedThreads(event, threads, max = 3) {
  const eventWords = String(event.title || '').toLowerCase()
    .split(/\W+/).filter((w) => w.length > 3);
  if (eventWords.length === 0) return [];
  const scored = threads.map((t) => {
    const words = new Set(t.title.toLowerCase().split(/\W+/));
    const overlap = eventWords.filter((w) => words.has(w)).length;
    return { t, overlap };
  }).filter((x) => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap);
  return scored.slice(0, max).map((x) => x.t);
}

/**
 * Pick up to 3 source URLs for an event from both GDELT articles
 * (preferred — first-party reporting) and Reddit permalinks. Word-
 * overlap heuristic.
 */
function pickRelatedSources(event, articles, threads, max = 3) {
  const eventWords = String(event.title || '').toLowerCase()
    .split(/\W+/).filter((w) => w.length > 3);
  if (eventWords.length === 0) return [];

  const score = (text) => {
    const words = new Set(String(text).toLowerCase().split(/\W+/));
    return eventWords.filter((w) => words.has(w)).length;
  };

  const articleHits = articles
    .map((a) => ({ url: a.url, overlap: score(a.title), kind: 'article' }))
    .filter((x) => x.overlap > 0 && x.url);

  const threadHits = threads
    .map((t) => ({ url: t.permalink, overlap: score(t.title), kind: 'reddit' }))
    .filter((x) => x.overlap > 0 && x.url);

  // Prefer articles (better source citations); then reddit.
  return [...articleHits, ...threadHits]
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, max)
    .map((x) => x.url);
}

module.exports = {
  SYSTEM_PROMPT,
  SCHEMA,
  buildUserPrompt,
  classifyByText,
  classifyArticle,
  normalizeType,
  pickRelatedThreads,
  pickRelatedSources,
};
