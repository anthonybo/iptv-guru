import { describe, it, expect } from 'vitest';
import { parseBulkSources } from './bulkSourceParser';

// The parser echoes the source line back as `entry.raw` / `error.text`. That's
// incidental to what we're asserting (the parsed meaning), so strip it to keep
// expectations focused and readable.
const clean = (result) => ({
  entries: result.entries.map(({ raw, ...rest }) => rest),
  errors: result.errors.map(({ text, ...rest }) => rest),
});

const stalker = (server, mac) => ({ type: 'stalker', server, mac });
const xtream = (server, username, password) => ({ type: 'xtream', server, username, password });

describe('parseBulkSources — Xtream', () => {
  it('parses a full get.php M3U URL', () => {
    const r = clean(parseBulkSources('http://srv.tv:8080/get.php?username=u1&password=p1&type=m3u_plus'));
    expect(r.entries).toEqual([xtream('http://srv.tv:8080', 'u1', 'p1')]);
    expect(r.errors).toEqual([]);
  });

  it('parses multiple get.php URLs on separate lines', () => {
    const r = clean(parseBulkSources(
      'http://a.tv/get.php?username=u1&password=p1\nhttp://b.tv/get.php?username=u2&password=p2'
    ));
    expect(r.entries).toEqual([
      xtream('http://a.tv', 'u1', 'p1'),
      xtream('http://b.tv', 'u2', 'p2'),
    ]);
  });

  it('parses labeled Username/Password on one line, bound to a labeled SERVER', () => {
    const r = clean(parseBulkSources('SERVER: http://xt.tv:8080\nUsername: bob | Password: secret'));
    expect(r.entries).toEqual([xtream('http://xt.tv:8080', 'bob', 'secret')]);
  });

  it('pairs Username/Password split across lines with metadata between', () => {
    const r = clean(parseBulkSources(
      'SERVER: http://xt.tv:8080\nUsername: bob\nExpires: 2027\nPassword: secret'
    ));
    expect(r.entries).toEqual([xtream('http://xt.tv:8080', 'bob', 'secret')]);
  });

  it('parses the compact columnar format (host  user:pass  metadata)', () => {
    const r = clean(parseBulkSources('xt.tv:8080   bob:secret   Active 2027'));
    expect(r.entries).toEqual([xtream('http://xt.tv:8080', 'bob', 'secret')]);
  });

  it('does NOT treat an embedded-auth URL as separate credentials', () => {
    const r = clean(parseBulkSources('http://john:doe@embed.tv:8080/get.php?username=u9&password=p9'));
    expect(r.entries).toEqual([xtream('http://embed.tv:8080', 'u9', 'p9')]);
  });

  it('normalizes a bare-URL server context (with a path) down to its origin', () => {
    // A bare URL sets the server context; the Xtream server field must be the
    // origin only — a path would break player_api.php / get.php calls.
    const r = clean(parseBulkSources('http://ctx.tv:8080/xmltv.php\nuser=alice pass=wonderland'));
    expect(r.entries).toEqual([xtream('http://ctx.tv:8080', 'alice', 'wonderland')]);
  });
});

describe('parseBulkSources — Stalker / MAC', () => {
  it('binds MACs to a preceding labeled PORTAL and KEEPS the /c/ path', () => {
    // Regression: the portal path is required — Stalker auth hits
    // `${portal}/portal.php`, so stripping /c/ would break the handshake.
    const r = clean(parseBulkSources(
      'PORTAL: http://p.tv:8080/c/\nMAC: 00:1A:79:00:00:01\nMAC: 00:1A:79:00:00:02'
    ));
    expect(r.entries).toEqual([
      stalker('http://p.tv:8080/c/', '00:1A:79:00:00:01'),
      stalker('http://p.tv:8080/c/', '00:1A:79:00:00:02'),
    ]);
    expect(r.errors).toEqual([]);
  });

  it('accepts a bare host[:port] portal and MAC', () => {
    const r = clean(parseBulkSources('SERVER: p.tv:8080\nMAC: 00:1A:79:00:00:03'));
    expect(r.entries).toEqual([stalker('http://p.tv:8080', '00:1A:79:00:00:03')]);
  });

  it('binds a MAC to an inline portal on the same line', () => {
    const r = clean(parseBulkSources('00:1A:79:00:00:04  http://inline.tv:8080/c/'));
    expect(r.entries).toEqual([stalker('http://inline.tv:8080/c/', '00:1A:79:00:00:04')]);
  });

  it('binds bare MACs to the default portal option', () => {
    const r = clean(parseBulkSources('MAC: 00:1A:79:00:00:06', { defaultPortal: 'http://z1mac.com:8080/c/' }));
    expect(r.entries).toEqual([stalker('http://z1mac.com:8080/c/', '00:1A:79:00:00:06')]);
  });
});

describe('parseBulkSources — labeled block (order-independent portal)', () => {
  it('binds a MAC that appears ABOVE its PORTAL (the reported failure)', () => {
    // MAC : <mac>, a few metadata lines, then PORTAL : <url>. The forward-only
    // scan cannot see the portal when it hits the MAC, so the MAC is deferred
    // and bound once the PORTAL line arrives. This is the exact paste that used
    // to produce "MAC found without a portal URL" and zero entries.
    const input = [
      'MAC : 00:1A:79:00:00:0C',
      'STATUS : ACTIVE',
      'EXPIRATION : 28/03/2027 2:41 AM',
      'PORTAL : http://goldenfrance.xyz:80/c/',
      'TIMEZONE : UTC',
      'COUNTRY : United Kingdom',
      'ISP : UK-2 Limited',
      'SCANTYPE : MAC SCANNER',
    ].join('\n');
    const r = clean(parseBulkSources(input));
    expect(r.entries).toEqual([stalker('http://goldenfrance.xyz:80/c/', '00:1A:79:00:00:0C')]);
    expect(r.errors).toEqual([]);
  });

  it('handles lowercase labels and tab separators', () => {
    const r = clean(parseBulkSources('mac\t:\t00:1A:79:00:00:11\nportal\t:\thttp://low.tv:8080/c/'));
    expect(r.entries).toEqual([stalker('http://low.tv:8080/c/', '00:1A:79:00:00:11')]);
  });

  it('does not mistake "SCANTYPE : MAC SCANNER" for a MAC address', () => {
    const r = clean(parseBulkSources('SCANTYPE : MAC SCANNER'));
    expect(r.entries).toEqual([]);
    expect(r.errors).toEqual([]);
  });
});

describe('parseBulkSources — dedup', () => {
  it('dedupes identical Xtream URLs', () => {
    const r = clean(parseBulkSources(
      'http://a.tv/get.php?username=u1&password=p1\nhttp://a.tv/get.php?username=u1&password=p1'
    ));
    expect(r.entries).toEqual([xtream('http://a.tv', 'u1', 'p1')]);
  });

  it('dedupes the same MAC under the same portal', () => {
    const r = clean(parseBulkSources('PORTAL: http://p.tv/c/\nMAC: 00:1A:79:00:00:07\nMAC: 00:1A:79:00:00:07'));
    expect(r.entries).toEqual([stalker('http://p.tv/c/', '00:1A:79:00:00:07')]);
  });
});

describe('parseBulkSources — mixed input', () => {
  it('parses Xtream and Stalker entries in one paste', () => {
    const r = clean(parseBulkSources(
      'http://a.tv/get.php?username=u1&password=p1\nPORTAL: http://p.tv:8080/c/\nMAC: 00:1A:79:00:00:08'
    ));
    expect(r.entries).toEqual([
      xtream('http://a.tv', 'u1', 'p1'),
      stalker('http://p.tv:8080/c/', '00:1A:79:00:00:08'),
    ]);
  });
});

describe('parseBulkSources — errors & no-ops', () => {
  it('errors on a MAC with no portal anywhere and no default portal', () => {
    const r = clean(parseBulkSources('MAC: 00:1A:79:AA:BB:CC'));
    expect(r.entries).toEqual([]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].line).toBe(1);
    expect(r.errors[0].reason).toMatch(/without a portal URL/i);
  });

  it('errors on an orphan Username with no matching Password', () => {
    const r = clean(parseBulkSources('SERVER: http://x.tv\nUsername: lonely'));
    expect(r.entries).toEqual([]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].reason).toMatch(/without matching Password/i);
  });

  it('ignores pure-metadata lines', () => {
    const r = clean(parseBulkSources('STATUS: ACTIVE\nTIMEZONE: UTC\nSCANTYPE: MAC SCANNER'));
    expect(r).toEqual({ entries: [], errors: [] });
  });

  it('returns empty for empty / whitespace input', () => {
    expect(clean(parseBulkSources(''))).toEqual({ entries: [], errors: [] });
    expect(clean(parseBulkSources('   \n\t\n'))).toEqual({ entries: [], errors: [] });
  });
});

describe('parseBulkSources — known limitation (documented, not a bug to fix silently)', () => {
  it('two MAC-first blocks with different portals + no default portal: MACs bind to the FIRST portal', () => {
    // With no server context yet, both MACs defer; the first PORTAL flushes
    // BOTH. This is strictly better than the old behavior (which errored on
    // every MAC-first block), and the Preview lets the user catch it. If a
    // future change makes each MAC bind to its own block's portal, update this
    // expectation deliberately.
    const r = clean(parseBulkSources(
      'MAC: 00:1A:79:00:00:AA\nPORTAL: http://one.tv:8080/c/\nMAC: 00:1A:79:00:00:BB\nPORTAL: http://two.tv:8080/c/'
    ));
    expect(r.entries).toEqual([
      stalker('http://one.tv:8080/c/', '00:1A:79:00:00:AA'),
      stalker('http://one.tv:8080/c/', '00:1A:79:00:00:BB'),
    ]);
  });

  it('portal-first blocks separated by a blank line bind correctly (the recommended format)', () => {
    const r = clean(parseBulkSources(
      'PORTAL: http://one.tv:8080/c/\nMAC: 00:1A:79:00:00:CC\n\nPORTAL: http://two.tv:8080/c/\nMAC: 00:1A:79:00:00:DD'
    ));
    expect(r.entries).toEqual([
      stalker('http://one.tv:8080/c/', '00:1A:79:00:00:CC'),
      stalker('http://two.tv:8080/c/', '00:1A:79:00:00:DD'),
    ]);
  });
});

describe('parseBulkSources — decorated labels and split host/port', () => {
  // Pastes forwarded from Telegram/WhatsApp put an emoji on every field. The
  // server label was anchored with `^\s*`, and an emoji is not whitespace, so
  // the Host line never matched and the whole block failed with
  // "Username/Password found without a server URL".
  it('parses a block whose labels are prefixed with emoji', () => {
    const r = clean(parseBulkSources(
      '\u{1F310} Host: lotus.example\n\u{1F6AA} Port: 2095\n\u{1F464} User: ttydwuvfqy\n\u{1F511} Password: JdmSK3rgdZ'
    ));
    expect(r.errors).toEqual([]);
    expect(r.entries).toEqual([xtream('http://lotus.example:2095', 'ttydwuvfqy', 'JdmSK3rgdZ')]);
  });

  it('other common ornaments are tolerated too', () => {
    for (const bullet of ['- ', '* ', '• ', '> ', '| ']) {
      const r = clean(parseBulkSources(
        `${bullet}Host: a.tv\n${bullet}Port: 8080\n${bullet}User: u\n${bullet}Pass: p`
      ));
      expect(r.entries, `bullet ${JSON.stringify(bullet)}`).toEqual([xtream('http://a.tv:8080', 'u', 'p')]);
    }
  });

  // Previously this parsed "successfully" as http://lotus.example with the port
  // silently dropped — a wrong server is worse than a reported failure.
  it('applies a standalone Port: line to the host', () => {
    const r = clean(parseBulkSources('Host: lotus.example\nPort: 2095\nUser: u\nPassword: p'));
    expect(r.entries).toEqual([xtream('http://lotus.example:2095', 'u', 'p')]);
  });

  it('applies a Port: line that appears ABOVE its host', () => {
    const r = clean(parseBulkSources('Port: 2095\nHost: lotus.example\nUser: u\nPassword: p'));
    expect(r.entries).toEqual([xtream('http://lotus.example:2095', 'u', 'p')]);
  });

  it('an explicit port on the host line wins over a separate Port: line', () => {
    const r = clean(parseBulkSources('Host: lotus.example:9000\nPort: 2095\nUser: u\nPassword: p'));
    expect(r.entries).toEqual([xtream('http://lotus.example:9000', 'u', 'p')]);
  });

  it('a Port: line does not invent a server when there is no host at all', () => {
    const r = clean(parseBulkSources('Port: 2095\nUser: u\nPassword: p'));
    expect(r.entries).toEqual([]);
    expect(r.errors.length).toBe(1);
  });

  it('keeps a Stalker portal path when a separate Port: line is applied', () => {
    const r = clean(parseBulkSources('Portal: http://one.tv/c/\nPort: 8080\nMAC: 00:1A:79:00:00:AA'));
    expect(r.entries).toEqual([stalker('http://one.tv:8080/c/', '00:1A:79:00:00:AA')]);
  });
});

describe('parseBulkSources — account cards (Telegram style)', () => {
  // Pasted 2026-10-27: small-capital labels, emoji bullets, SERVER after the credentials.
  const card = (user, pass, server) => [
    `├● 👑 ᴜꜱᴇʀ : ${user}`,
    `├● 🔐 ᴘᴀꜱꜱ : ${pass}`,
    '├● ✅ ꜱᴛᴀᴛᴜꜱ : Active',
    '├● 📶 ᴀᴄᴛɪᴠᴇ : 2',
    '├● 📡 ᴍᴀx   : 2',
    '├● ⏰ ᴄʀᴇᴀᴛᴇᴅ    : 25/05/2025',
    '├● 📅 ᴇxᴘɪʀᴀᴛɪᴏɴ : 27/05/2027',
    `├● 🌐 ꜱᴇʀᴠᴇʀ : ${server}`,
    '├● 🕰 ᴛɪᴍᴇᴢᴏɴᴇ : America/New_York',
  ].join('\n');

  it('reads small-capital labels with the server listed after the credentials', () => {
    const r = clean(parseBulkSources(card('Pxhtmm833', 'Pxhtmm833', 'http://cards.example:80')));
    expect(r.entries).toEqual([xtream('http://cards.example', 'Pxhtmm833', 'Pxhtmm833')]);
    expect(r.errors).toEqual([]);
  });

  it('binds each card to its own server when several cards are pasted', () => {
    const r = clean(parseBulkSources(`${card('a1', 'p1', 'http://one.tv:8080')}\n\n${card('b2', 'p2', 'http://two.tv:2095')}`));
    expect(r.entries).toEqual([xtream('http://one.tv:8080', 'a1', 'p1'), xtream('http://two.tv:2095', 'b2', 'p2')]);
    expect(r.errors).toEqual([]);
  });

  it('reads math-bold and fullwidth labels', () => {
    const r = clean(parseBulkSources('𝐒𝐄𝐑𝐕𝐄𝐑: http://xt.tv:8080\n𝐔𝐒𝐄𝐑: bob\nＰＡＳＳ: secret'));
    expect(r.entries).toEqual([xtream('http://xt.tv:8080', 'bob', 'secret')]);
  });

  it('reads labels written with look-alike letters from other alphabets', () => {
    // ᴩ is a Greek small-capital rho, ѕ Cyrillic dze, р Cyrillic er, ᵁˢᴱᴿ superscripts.
    const r = clean(parseBulkSources(
      '├● 👑 ᵁˢᴱᴿ : Pxhtmm833\n├● 🔐 ᴩᴀѕѕ : Pxhtmm833\n├● 🌐 ѕеrvеr : http://cards.example:80'));
    expect(r.entries).toEqual([xtream('http://cards.example', 'Pxhtmm833', 'Pxhtmm833')]);
    expect(r.errors).toEqual([]);
    const greek = clean(parseBulkSources('ᴜꜱᴇʀ : a1\nΡΑЅЅ : p1\nꜱᴇʀᴠᴇʀ : http://x.tv:8080'));
    expect(greek.entries).toEqual([xtream('http://x.tv:8080', 'a1', 'p1')]);
  });

  it('never folds the value: a password keeps its own characters', () => {
    const r = clean(parseBulkSources('SERVER: http://x.tv\nᴜꜱᴇʀ : bob\nᴘᴀꜱꜱ : пароль1ᴘ'));
    expect(r.entries).toEqual([xtream('http://x.tv', 'bob', 'пароль1ᴘ')]);
  });

  it('reads cards with arrows between label and value, and "link" as the server', () => {
    // As pasted 2026-10-29: small-capital labels, emoji, "➝" separators.
    const card = [
      '📟 link ➝ http://alpha.example:80', '🌐 Uꜱᴇʀ ➝ Ccjcdp6', '🔒 Pᴀꜱꜱ ➝ Gwvtat8', '',
      '📟 link → http://bravo.example:80', '🌐 USER -> Dayuy8', '🔒 PASS => Qxtyu896', '',
      '📟 link ➜ http://charlie.example:80', '🌐 Uꜱᴇʀ ➝ Ehewvrs265', '🔒 Pᴀꜱꜱ ➝ Ehewvrs265',
    ].join('\n');
    const { entries, errors } = parseBulkSources(card);
    expect(errors).toEqual([]);
    expect(entries.map((e) => [e.server, e.username, e.password])).toEqual([
      ['http://alpha.example', 'Ccjcdp6', 'Gwvtat8'],
      ['http://bravo.example', 'Dayuy8', 'Qxtyu896'],
      ['http://charlie.example', 'Ehewvrs265', 'Ehewvrs265'],
    ]);
  });

  it('leaves an arrow inside a value alone', () => {
    const { entries } = parseBulkSources('Server: http://a.example.com:8080\nUser: bob\nPass: x->y');
    expect(entries[0].password).toBe('x->y');
  });

  it('still errors when no card names a server', () => {
    const r = clean(parseBulkSources('ᴜꜱᴇʀ : bob\nᴘᴀꜱꜱ : secret'));
    expect(r.entries).toEqual([]);
    expect(r.errors).toHaveLength(1);
  });
});

describe('parseBulkSources — one server, a list of user:pass lines', () => {
  it('binds bare user:pass lines to the Default server field', () => {
    const r = clean(parseBulkSources(
      'cvr472482842747:58259d27r769\nnxz8738974587722:847v7238n3gd',
      { defaultPortal: 'http://delta.example:8080' },
    ));
    expect(r.entries).toEqual([
      xtream('http://delta.example:8080', 'cvr472482842747', '58259d27r769'),
      xtream('http://delta.example:8080', 'nxz8738974587722', '847v7238n3gd'),
    ]);
    expect(r.errors).toEqual([]);
  });

  it('accepts user@pass too, and a server URL on its own line above the list', () => {
    const r = clean(parseBulkSources('http://srv.tv:8080\nalice@hunter2\nbob:sw0rd'));
    expect(r.entries).toEqual([
      xtream('http://srv.tv:8080', 'alice', 'hunter2'),
      xtream('http://srv.tv:8080', 'bob', 'sw0rd'),
    ]);
  });

  it('keeps an email username on a user:pass line', () => {
    const r = clean(parseBulkSources('me@mail.com:secret', { defaultPortal: 'http://srv.tv' }));
    expect(r.entries).toEqual([xtream('http://srv.tv', 'me@mail.com', 'secret')]);
  });

  it('reports an account with " @ " pasted into it instead of skipping it silently', () => {
    const r = clean(parseBulkSources(
      'pro166178172   @ 0660:pxmk7474b7t9\nrce8684557566567:pxmk7474b7t9',
      { defaultPortal: 'http://delta.example:8080' },
    ));
    expect(r.entries).toEqual([xtream('http://delta.example:8080', 'rce8684557566567', 'pxmk7474b7t9')]);
    expect(r.errors).toEqual([{ line: 1, reason: expect.stringMatching(/" @ " pasted into the middle/) }]);
  });

  it('does not take card metadata or a host:port for an account', () => {
    const r = clean(parseBulkSources(
      'Status:Active\nMax:2\nExp:2027-01-01\nTelegram:@sellerbot\nsrv.tv:8080\nalice:hunter2',
      { defaultPortal: 'http://srv.tv:8080' },
    ));
    expect(r.entries).toEqual([xtream('http://srv.tv:8080', 'alice', 'hunter2')]);
  });

  it('reads "User X" / "Pass X" labels written with a space, one block per account', () => {
    // 2026-12-09: a seller's list used "User abc" and "Pass xyz" (no colon), three blocks under the same server.
    const r = clean(parseBulkSources(
      'http://srv.tv:2086\nUser alice\nPass hunter2\n\nhttp://srv.tv:2086\nUser Trial\nPass Trial123\n\nhttp://srv.tv:2086\nUsername e7sn2ps4\nPassword 0000',
    ));
    expect(r.entries).toEqual([
      xtream('http://srv.tv:2086', 'alice', 'hunter2'),
      xtream('http://srv.tv:2086', 'Trial', 'Trial123'),
      xtream('http://srv.tv:2086', 'e7sn2ps4', '0000'),
    ]);
    expect(r.errors).toEqual([]);
  });

  it('does not read a sentence that starts with "user" as a login', () => {
    const r = clean(parseBulkSources('http://srv.tv:2086\nUser accounts expire monthly\nPass it on'));
    expect(r.entries).toEqual([]);
  });

  it('says where to put the server when a list of accounts has none', () => {
    const r = clean(parseBulkSources('alice:hunter2'));
    expect(r.entries).toEqual([]);
    expect(r.errors).toEqual([{ line: 1, reason: expect.stringMatching(/Default server field/) }]);
  });
});
