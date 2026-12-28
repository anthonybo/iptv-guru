const MAC_RE = /\b([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5})\b/g;
const URL_RE = /https?:\/\/[^\s,<>"']+/gi;
const GET_PHP_RE = /\/get\.php\?[^\s]*username=/i;
// Labeled credentials: "Username: X | Password: Y", "user=foo pass=bar", etc.
// URLs are stripped from the line before these match so embedded-auth URLs
// (http://user:pass@host) don't trigger false hits.
const USERNAME_LABEL_RE = /\buser(?:name)?\s*[:=]\s*([^\s|,]+)/i;
const PASSWORD_LABEL_RE = /\bpass(?:word)?\s*[:=]\s*([^\s|,]+)/i;

const stripTrailingPunctuation = (value) => value.replace(/[.,;:)\]]+$/g, '');

// Telegram/WhatsApp account cards style their labels with "fancy" letters:
// small capitals ("ᴜꜱᴇʀ : x"), math bold, fullwidth, superscripts, and letters
// borrowed from other alphabets that only look Latin (Greek ᴩ/ρ, Cyrillic р/ѕ).
// None of those match /pass/i, so a card parsed to "Username without matching
// Password" (2026-10-27: a first fix covered ᴘᴀꜱꜱ but the real card used other
// look-alikes). Fold every such letter to ASCII, but only in the label word
// right before a ':' or '=', never in values: a password keeps any non-ASCII
// characters exactly as typed.
const LOOKALIKE = {};
[
  // small capitals and other phonetic letters
  ['a', 'ᴀɑ'], ['b', 'ʙ'], ['c', 'ᴄ'], ['d', 'ᴅ'], ['e', 'ᴇ'], ['f', 'ꜰ'], ['g', 'ɢɡ'], ['h', 'ʜ'],
  ['i', 'ɪı'], ['j', 'ᴊ'], ['k', 'ᴋ'], ['l', 'ʟ'], ['m', 'ᴍ'], ['n', 'ɴ'], ['o', 'ᴏᴑ'], ['p', 'ᴘᴩ'],
  ['q', 'ǫꞯ'], ['r', 'ʀ'], ['s', 'ꜱʂ'], ['t', 'ᴛ'], ['u', 'ᴜʊ'], ['v', 'ᴠ'], ['w', 'ᴡ'], ['y', 'ʏ'], ['z', 'ᴢ'],
  // Cyrillic that reads as Latin
  ['a', 'аА'], ['b', 'ВвЬ'], ['c', 'сС'], ['d', 'ԁ'], ['e', 'еЕҽ'], ['h', 'НнҺһ'], ['i', 'іІ'], ['j', 'јЈ'],
  ['k', 'кК'], ['m', 'мМ'], ['o', 'оО'], ['p', 'рР'], ['s', 'ѕЅ'], ['t', 'тТ'], ['x', 'хХ'], ['y', 'уУү'],
  // Greek that reads as Latin
  ['a', 'αΑ'], ['b', 'βΒ'], ['e', 'εΕ'], ['h', 'Η'], ['i', 'ιΙ'], ['k', 'κΚ'], ['m', 'Μ'], ['n', 'Νη'],
  ['o', 'οΟσ'], ['p', 'ρΡ'], ['t', 'τΤ'], ['u', 'υ'], ['v', 'ν'], ['w', 'ω'], ['x', 'χΧ'], ['y', 'γΥ'], ['z', 'Ζ'],
].forEach(([to, chars]) => [...chars].forEach((c) => { LOOKALIKE[c] = to; }));

const foldChar = (c) => {
  if (LOOKALIKE[c]) return LOOKALIKE[c];
  // Math bold/italic, fullwidth, superscript, circled, squared letters.
  const k = c.normalize('NFKC');
  if (k !== c && /^[A-Za-z0-9]+$/.test(k)) return k;
  // Accented letters.
  const d = c.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return /^[A-Za-z]$/.test(d) ? d : c;
};
const foldWord = (w) => w.replace(/[^\x00-\x7F]/gu, foldChar);
// Cards also put an arrow between label and value ("🌐 Uꜱᴇʀ ➝ x", "link -> y"):
// read an arrow right after a leading label word as ':'. Only there, so an arrow
// inside a value is left alone.
const ARROW_SEP_RE = /^([^\p{L}\p{N}]*[\p{L}][\p{L}\s-]{0,24}?)\s*(?:->|=>|[\u2190-\u21FF\u2794-\u27BF\u27F5-\u27FF\u2B95\u25B6\u25BA»])\uFE0F?\s*/u;
const arrowToColon = (line) => line.replace(ARROW_SEP_RE, '$1: ');
// "├● 🔐 ᴩᴀѕѕ : x" → "├● 🔐 pass : x": each word that ends at a ':' or '='.
const foldStyled = (text) => arrowToColon(text).replace(/([^\s:=|,]+)(\s*[:=])/gu, (_, word, sep) => foldWord(word) + sep);

const normalizeMac = (mac) => mac.toUpperCase();

// "User abc" / "Pass xyz" with only a space (2026-12-09, a seller's list). Only a line that is
// exactly the label and one value, so a sentence starting with "User" or "Pass" isn't a login.
const SPACED_USERNAME_RE = /^user(?:name)?\s+(\S+)$/i;
const SPACED_PASSWORD_RE = /^pass(?:word)?\s+(\S+)$/i;

const extractUserPass = (line) => {
  const cleaned = line.replace(URL_RE, ' ');
  const bare = cleaned.trim();
  const uMatch = cleaned.match(USERNAME_LABEL_RE) || bare.match(SPACED_USERNAME_RE);
  const pMatch = cleaned.match(PASSWORD_LABEL_RE) || bare.match(SPACED_PASSWORD_RE);
  if (!uMatch && !pMatch) return null;
  return {
    username: uMatch ? stripTrailingPunctuation(uMatch[1]) : null,
    password: pMatch ? stripTrailingPunctuation(pMatch[1]) : null,
  };
};

const normalizeServer = (rawUrl) => {
  try {
    const u = new URL(rawUrl);
    return `${u.protocol}//${u.host}`;
  } catch {
    return rawUrl;
  }
};

// `host.tld` or `host.tld:port` — no scheme. Must have at least one dot in the
// host and a TLD of 2+ letters so we don't falsely match MACs or random text.
const BARE_HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9-]+)+(?::\d{1,5})?$/;

// Labeled server line common to IPTV-checker dumps:
//   HOST:host:port   SERVER: http://host   PORTAL=host   REAL URL: ...
// The value may be a bare host[:port] or a full http(s) URL. Note "user"
// and "pass" are deliberately NOT in this set so credential labels don't
// match here.
// `^[^\p{L}\p{N}]*` rather than `^\s*`: pastes from Telegram/WhatsApp routinely
// decorate each field with an emoji or bullet ("🌐 Host: x", "• Server: y"), and
// an emoji is not whitespace, so a `^\s*` anchor silently failed the whole
// block. Skipping any run of non-letter/non-digit characters absorbs emoji,
// variation selectors, bullets and dashes without touching the label itself.
const SERVER_LABEL_RE = /^[^\p{L}\p{N}]*(?:host|server|portal|real[\s-]*url|url|link|dns|domain|line)\s*[:=]\s*(.+?)\s*$/iu;

// A standalone `Port: 2095` line. These dumps split the authority across two
// lines, and before this the port was simply dropped — the block parsed
// "successfully" into http://host with the wrong (default) port, which is
// worse than failing, because nothing tells you the source is misconfigured.
const PORT_LABEL_RE = /^[^\p{L}\p{N}]*port\s*[:=]\s*(\d{1,5})\s*$/iu;

// Attach a port to a server URL that doesn't already carry one. Preserves any
// path (Stalker portals need their /c/).
const applyPort = (rawServer, port) => {
  if (!rawServer || !port) return rawServer;
  try {
    const u = new URL(rawServer);
    if (u.port) return rawServer; // explicit port already won
    u.port = port;
    const path = u.pathname === '/' && !u.search ? '' : `${u.pathname}${u.search}`;
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return rawServer;
  }
};

// Extract a server URL from a labeled line. Returns the RAW server string —
// a full `http(s)://host[:port]/path` is returned WITH its path, because the
// path matters for Stalker portals: auth hits `${portal}/portal.php`, so a
// portal of `http://host/c/` must keep the `/c/`. Callers normalize to an
// origin themselves (via normalizeServer) for the Xtream server field. A bare
// host becomes `http://host`. Returns null if the value doesn't look like a
// host. A line carrying a full Xtream get.php URL is left for the dedicated
// xtream parser, so we bail on those.
const extractLabeledServer = (line) => {
  const m = line.match(SERVER_LABEL_RE);
  if (!m) return null;
  const value = stripTrailingPunctuation(m[1].trim());
  if (!value) return null;
  if (GET_PHP_RE.test(value)) return null; // full xtream URL — not just a server
  if (/^https?:\/\//i.test(value)) return value; // keep the path (Stalker /c/)
  // Bare host[:port] (possibly with a leading // or trailing path) — take
  // the authority and validate it looks like a real host.
  const authority = value.replace(/^\/\//, '').split('/')[0];
  if (BARE_HOST_RE.test(authority)) return `http://${authority}`;
  return null;
};
// user:pass — anything non-whitespace/non-colon as user, anything non-whitespace as pass.
const COLON_CREDS_RE = /^([^\s:]+):(\S+)$/;
// user@pass, for lists that use @ instead (no colon anywhere on the line).
const AT_CREDS_RE = /^([^\s:@]+)@([^\s:@]+)$/;
// `Status:Active`, `Max:2`, `Exp:2027-01-01` — card metadata, not an account.
const METADATA_KEY_RE = /^(?:status|state|exp(?:ire[sd]?|iry|iration)?|exp_?date|max(?:_?conn(?:ection)?s?)?|active(?:_?conn(?:ection)?s?)?|conn(?:ection)?s?|created|trial|is_?trial|port|host|server|url|portal|dns|mac|user(?:name)?|pass(?:word)?|tz|timezone|country|message|msg|login|account|plan|package|panel|date|time|m3u|epg|real|type|output|format|categor(?:y|ies)|channels?|vod|series|movies?|price|days?|left|remaining|notes?|telegram|whatsapp|contact|support|channel|group|bot|by)$/i;

// A bare account line: `user:pass` or `user@pass` and nothing else. The server
// comes from the Default server field or the last URL line above it.
const extractBarePair = (line) => {
  const m = line.match(COLON_CREDS_RE) || (line.includes(':') ? null : line.match(AT_CREDS_RE));
  if (!m) return null;
  const [, username, password] = m;
  if (METADATA_KEY_RE.test(username)) return null;
  if (/^[@#]/.test(password)) return null; // `Telegram:@handle`
  // `host.tld:8080` is a server, not an account.
  if (username.includes('.') && /^\d{1,5}$/.test(password)) return null;
  return { username, password };
};

// Compact columnar format: `host[:port]   user:pass   <trailing metadata>`.
// Columns are separated by runs of 2+ whitespace or tabs.
const extractCompactXtream = (line) => {
  const cols = line.split(/\s{2,}|\t+/);
  if (cols.length < 2) return null;
  const host = cols[0].trim();
  if (!BARE_HOST_RE.test(host)) return null;
  const credsMatch = cols[1].trim().match(COLON_CREDS_RE);
  if (!credsMatch) return null;
  return {
    server: `http://${host}`,
    username: credsMatch[1],
    password: credsMatch[2],
  };
};

const parseXtreamUrl = (rawUrl) => {
  try {
    const url = new URL(rawUrl);
    const username = url.searchParams.get('username');
    const password = url.searchParams.get('password');
    if (!username || !password) return null;

    const server = `${url.protocol}//${url.host}`;
    return {
      type: 'xtream',
      server,
      username,
      password,
      raw: rawUrl,
    };
  } catch (_err) {
    return null;
  }
};

const extractUrls = (line) => {
  const matches = line.match(URL_RE) || [];
  return matches.map(stripTrailingPunctuation);
};

const extractMacs = (line) => {
  const matches = line.match(MAC_RE) || [];
  return matches.map(normalizeMac);
};

const dedupeKey = (entry) => {
  if (entry.type === 'xtream') {
    return `xtream|${entry.server.toLowerCase()}|${entry.username}|${entry.password}`;
  }
  return `stalker|${(entry.server || '').toLowerCase()}|${entry.mac}`;
};

export const parseBulkSources = (rawText, options = {}) => {
  const defaultPortal = (options.defaultPortal || '').trim();
  const entries = [];
  const errors = [];
  const seen = new Set();

  if (!rawText || !rawText.trim()) {
    return { entries, errors };
  }

  // Shared "last-seen portal/server" context. A portal line updates it and
  // MAC / Username-Password lines bind to it. Two views of the same thing:
  //   currentServerRaw — full URL incl. path, used for Stalker portals (/c/).
  //   currentServer    — normalized origin, used for the Xtream server field.
  let currentServerRaw = defaultPortal || null;
  let currentServer = defaultPortal ? normalizeServer(defaultPortal) : null;
  // MACs can appear ABOVE their portal in labeled-block dumps (MAC: …, some
  // metadata, then Portal: …). The forward-only scan can't see that portal
  // yet, so hold such MACs here and bind them when a portal shows up. Anything
  // still pending at end-of-parse never found a portal and errors out.
  let pendingMacs = []; // [{ macs: string[], line, text }]
  // Some pastes put Username and Password on separate lines (with metadata
  // between them). Hold the first-seen half until the matching half arrives.
  let pendingHalf = null; // { kind: 'username'|'password', value, line, text } | null
  // A `Port:` line can appear either side of its `Host:` line, so remember it
  // and apply it whichever way round they come.
  let pendingPort = null;
  // Account cards often list USER and PASS first and SERVER after them. A
  // complete pair with no server yet waits here for the next server line.
  // Once a paste has shown that layout, later pairs wait for THEIR server too
  // rather than taking the previous card's.
  let pendingCreds = []; // [{ username, password, line, text }]
  let credsBeforeServer = false;

  const orphanReason = (kind) => (
    kind === 'username' ? 'Username without matching Password' : 'Password without matching Username'
  );

  const addStalker = (portal, mac, raw) => {
    const entry = { type: 'stalker', server: portal, mac, raw };
    const key = dedupeKey(entry);
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  const addXtream = (server, username, password, raw) => {
    const entry = { type: 'xtream', server, username, password, raw };
    const key = dedupeKey(entry);
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  // A portal just became known — bind every MAC and credential pair that was waiting for one.
  const flushPendingMacs = (portal) => {
    if (pendingCreds.length && portal) {
      const server = normalizeServer(portal);
      pendingCreds.forEach(({ username, password, text }) => addXtream(server, username, password, text));
      pendingCreds = [];
      credsBeforeServer = true;
    }
    if (!pendingMacs.length || !portal) return;
    const queued = pendingMacs;
    pendingMacs = [];
    queued.forEach(({ macs, text }) => macs.forEach((mac) => addStalker(portal, mac, text)));
  };

  const lines = rawText.split(/\r?\n/);
  lines.forEach((originalLine, index) => {
    const line = foldStyled(originalLine).trim();
    if (!line) return;

    const urlsInLine = extractUrls(line);
    const xtreamUrls = urlsInLine.filter((u) => GET_PHP_RE.test(u));
    const macsInLine = extractMacs(line);
    const userPass = extractUserPass(line);

    // Priority 1: a full Xtream M3U URL on the line — self-contained.
    if (xtreamUrls.length > 0) {
      xtreamUrls.forEach((url) => {
        const parsed = parseXtreamUrl(url);
        if (!parsed) {
          errors.push({ line: index + 1, text: originalLine, reason: 'Could not parse Xtream URL' });
          return;
        }
        const key = dedupeKey(parsed);
        if (seen.has(key)) return;
        seen.add(key);
        entries.push(parsed);
      });
      return;
    }

    const nonXtreamUrls = urlsInLine.filter((u) => !GET_PHP_RE.test(u));

    // Priority 1.5: labeled server line (HOST:/SERVER:/PORTAL:/URL:/DNS:).
    // Common in IPTV-checker dumps where HOST, USER and PASS live on
    // separate lines. Sets the server context for the USER/PASS lines
    // that follow. Only matches when the line ISN'T a credential line
    // (those carry user/pass labels, handled below).
    if (!userPass) {
      const labeledServer = extractLabeledServer(line);
      if (labeledServer) {
        const withPort = applyPort(labeledServer, pendingPort);
        pendingPort = null;
        currentServerRaw = withPort;                 // full portal (keeps /c/) for Stalker MACs
        currentServer = normalizeServer(withPort);   // origin for Xtream creds
        flushPendingMacs(currentServerRaw);          // bind any MAC seen earlier in this block
        return;
      }

      // Standalone `Port: 2095`. Applies to the host already seen in this
      // block, or is held for one that follows.
      const portMatch = line.match(PORT_LABEL_RE);
      if (portMatch) {
        const port = portMatch[1];
        if (currentServerRaw) {
          currentServerRaw = applyPort(currentServerRaw, port);
          currentServer = normalizeServer(currentServerRaw);
        } else {
          pendingPort = port;
        }
        return;
      }
    }

    // Priority 2: compact columnar format — `host:port  user:pass  <metadata>`.
    // Runs before the label and MAC checks because the line has no scheme and
    // none of the other patterns would match.
    if (urlsInLine.length === 0 && macsInLine.length === 0) {
      const compact = extractCompactXtream(line);
      if (compact) {
        const entry = {
          type: 'xtream',
          server: compact.server,
          username: compact.username,
          password: compact.password,
          raw: originalLine,
        };
        const key = dedupeKey(entry);
        if (!seen.has(key)) {
          seen.add(key);
          entries.push(entry);
        }
        return;
      }
    }

    // Priority 2.5: a bare `user:pass` / `user@pass` line, bound to the server
    // context (Default server field, or the last URL line). Lists often give
    // the server once and then one account per line.
    if (urlsInLine.length === 0 && macsInLine.length === 0 && !userPass) {
      const pair = extractBarePair(line);
      if (pair) {
        if (!currentServer || credsBeforeServer) {
          pendingCreds.push({ ...pair, line: index + 1, text: originalLine });
          return;
        }
        addXtream(currentServer, pair.username, pair.password, originalLine);
        return;
      }
      // `pro166178172   @ 0660:ebaf…`: an account with " @ " pasted into the
      // middle of it. Say so rather than skipping it silently.
      if (/\S\s+@\s+\S/.test(line) && extractBarePair(line.replace(/\s+@\s+/, ''))) {
        errors.push({
          line: index + 1,
          text: originalLine,
          reason: 'Looks like an account with " @ " pasted into the middle of it, so it was skipped. If it is one, remove the spaces and the @.',
        });
        return;
      }
    }

    // Priority 3: labeled Username/Password — binds to current or inline server.
    // Pairs can span multiple lines: `Username: X\n<metadata>\nPassword: Y`.
    if (userPass && (userPass.username || userPass.password)) {
      const inlineServer = nonXtreamUrls[0] ? normalizeServer(nonXtreamUrls[0]) : null;
      const server = inlineServer || currentServer;
      if (inlineServer) { currentServer = inlineServer; currentServerRaw = nonXtreamUrls[0]; }

      let { username, password } = userPass;

      // Consume a pending half of the opposite kind to complete the pair.
      if (!username && pendingHalf?.kind === 'username') {
        username = pendingHalf.value;
        pendingHalf = null;
      } else if (!password && pendingHalf?.kind === 'password') {
        password = pendingHalf.value;
        pendingHalf = null;
      }

      if (username && password) {
        // Complete pair. Any still-pending half of either kind is orphaned.
        if (pendingHalf) {
          errors.push({ line: pendingHalf.line, text: pendingHalf.text, reason: orphanReason(pendingHalf.kind) });
          pendingHalf = null;
        }
        if (!inlineServer && (!server || credsBeforeServer)) {
          pendingCreds.push({ username, password, line: index + 1, text: originalLine });
          return;
        }
        addXtream(server, username, password, originalLine);
        return;
      }

      // Still incomplete — stash this half. A new same-kind half replaces and
      // errors the old one (it never got its match).
      const newKind = username ? 'username' : 'password';
      const newValue = username || password;
      if (pendingHalf && pendingHalf.kind === newKind) {
        errors.push({ line: pendingHalf.line, text: pendingHalf.text, reason: orphanReason(pendingHalf.kind) });
      }
      pendingHalf = { kind: newKind, value: newValue, line: index + 1, text: originalLine };
      return;
    }

    // Priority 3: a MAC on the line — Stalker entry bound to current or inline portal.
    if (macsInLine.length > 0) {
      const inlineServer = nonXtreamUrls[0] || null;
      if (inlineServer) {
        currentServerRaw = inlineServer;
        currentServer = normalizeServer(inlineServer);
      }
      const portal = inlineServer || currentServerRaw || currentServer;
      if (!portal) {
        // No portal known yet — but in labeled-block dumps the Portal: line
        // often sits a few lines BELOW the MAC. Defer and bind on flush; if the
        // paste never yields a portal, this errors out at end-of-parse.
        pendingMacs.push({ macs: macsInLine, line: index + 1, text: originalLine });
        return;
      }
      macsInLine.forEach((mac) => addStalker(portal, mac, originalLine));
      return;
    }

    // Priority 4: a URL alone — remember it as the server context for the next
    // line, and bind any MAC that appeared before it in this block.
    if (nonXtreamUrls.length > 0) {
      currentServerRaw = nonXtreamUrls[0];
      currentServer = normalizeServer(nonXtreamUrls[0]);
      flushPendingMacs(currentServerRaw);
      return;
    }
  });

  // Pairs whose card never named a server: the last server seen, else an error.
  pendingCreds.forEach(({ username, password, line, text }) => {
    if (currentServer) { addXtream(currentServer, username, password, text); return; }
    errors.push({
      line,
      text,
      reason: 'Username/Password found without a server URL — put the server in the Default server field, or add a "Server: http://..." line',
    });
  });

  // Any MACs still waiting never found a portal anywhere in the paste.
  pendingMacs.forEach(({ line, text }) => {
    errors.push({
      line,
      text,
      reason: 'MAC found without a portal URL — set a default portal or include one on the line',
    });
  });

  // Any half-credential still waiting at the end never got matched.
  if (pendingHalf) {
    errors.push({ line: pendingHalf.line, text: pendingHalf.text, reason: orphanReason(pendingHalf.kind) });
  }

  return { entries, errors };
};

export const describeEntry = (entry) => {
  if (entry.type === 'xtream') {
    return `${entry.server} — ${entry.username}`;
  }
  return `${entry.server} — ${entry.mac}`;
};

export default parseBulkSources;
