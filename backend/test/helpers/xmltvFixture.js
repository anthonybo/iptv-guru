/**
 * XMLTV fixture builder for EPG ingestion tests.
 *
 * Writes small, deterministic XMLTV files to a temp dir so parser tests can run
 * without network access or a database.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

// XMLTV wants `YYYYMMDDHHmmss +ZZZZ`. Fixed base date keeps fixtures
// deterministic — the parsers don't filter on wall-clock time.
const BASE = Date.UTC(2026, 0, 15, 0, 0, 0);

function xmltvTime(minutesFromBase) {
  const d = new Date(BASE + minutesFromBase * 60000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`
  );
}

/**
 * Build an XMLTV document.
 *
 * All <channel> elements come first, then all <programme> elements — the
 * ordering real feeds use, and the ordering under which a correct parser must
 * classify zero programmes as orphans.
 *
 * @param {number} opts.channels            channel count
 * @param {number} opts.programsPerChannel  programmes per declared channel
 * @param {number} [opts.orphanPrograms]    programmes referencing an undeclared channel
 * @param {number} [opts.untitledPrograms]  programmes with an empty <title>
 * @param {number} [opts.namelessChannels]  channels with no <display-name>
 * @param {string} [opts.descPadding]       filler appended to each <desc> to grow the file
 */
function buildXmltv(opts) {
  const {
    channels,
    programsPerChannel,
    orphanPrograms = 0,
    untitledPrograms = 0,
    namelessChannels = 0,
    descPadding = ''
  } = opts;

  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>'];

  for (let c = 0; c < channels; c++) {
    out.push(`  <channel id="ch${c}.test">`);
    out.push(`    <display-name>Channel ${c}</display-name>`);
    out.push('    <icon src="http://example.invalid/icon.png" />');
    out.push('  </channel>');
  }
  // Channels the parser must reject (no display-name); their programmes then
  // legitimately count as orphans.
  for (let n = 0; n < namelessChannels; n++) {
    out.push(`  <channel id="nameless${n}.test">`);
    out.push('  </channel>');
  }

  let slot = 0;
  for (let c = 0; c < channels; c++) {
    for (let p = 0; p < programsPerChannel; p++) {
      const start = xmltvTime(slot * 30);
      const stop = xmltvTime(slot * 30 + 30);
      slot++;
      out.push(`  <programme start="${start}" stop="${stop}" channel="ch${c}.test">`);
      out.push(`    <title>Show ${c}-${p}</title>`);
      out.push(`    <desc>Description ${c}-${p}${descPadding}</desc>`);
      out.push('    <category>Sports</category>');
      out.push('  </programme>');
    }
  }

  for (let o = 0; o < orphanPrograms; o++) {
    const start = xmltvTime(slot * 30);
    const stop = xmltvTime(slot * 30 + 30);
    slot++;
    out.push(`  <programme start="${start}" stop="${stop}" channel="undeclared${o}.test">`);
    out.push(`    <title>Orphan ${o}</title>`);
    out.push('  </programme>');
  }

  for (let u = 0; u < untitledPrograms; u++) {
    const start = xmltvTime(slot * 30);
    const stop = xmltvTime(slot * 30 + 30);
    slot++;
    out.push(`  <programme start="${start}" stop="${stop}" channel="ch0.test">`);
    out.push('    <title></title>');
    out.push('  </programme>');
  }

  out.push('</tv>');
  return out.join('\n');
}

/** Write `xml` to a uniquely named temp file and return its path. */
function writeFixture(name, xml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epg-fixture-'));
  const file = path.join(dir, `${name}.xml`);
  fs.writeFileSync(file, xml, 'utf8');
  return file;
}

/** Build + write in one step. */
function makeFixture(name, opts) {
  return writeFixture(name, buildXmltv(opts));
}

module.exports = { buildXmltv, writeFixture, makeFixture, xmltvTime };
