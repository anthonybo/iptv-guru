/**
 * Tests for the ingestion pre-flight guard in epgParserService.
 *
 * parseEpgSource deletes a source's existing channels and programmes before
 * streaming the new ones in. Without a guard, a URL that begins serving an HTML
 * error page, a login redirect or an empty body wipes good EPG data and leaves
 * the guide blank for that source — the failure only surfaces afterwards, as
 * "0 channels". assertIngestableXmltv turns that into a clean failure with the
 * existing rows intact.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const { assertIngestableXmltv } = require('../services/epgParserService');
const { buildXmltv } = require('./helpers/xmltvFixture');

function tmpFile(name, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epg-preflight-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, contents);
  return file;
}

test('accepts a normal XMLTV feed', async () => {
  const file = tmpFile('good.xml', buildXmltv({ channels: 3, programsPerChannel: 2 }));
  await assertIngestableXmltv(file, 'Good Feed');
});

test('accepts a gzipped XMLTV feed', async () => {
  const xml = buildXmltv({ channels: 2, programsPerChannel: 2 });
  const file = tmpFile('good.xml.gz', zlib.gzipSync(Buffer.from(xml, 'utf8')));
  await assertIngestableXmltv(file, 'Gzipped Feed');
});

test('accepts a feed whose head holds only channels', async () => {
  // Channel-only files are valid; programmes may legitimately be absent.
  const file = tmpFile('chonly.xml', buildXmltv({ channels: 5, programsPerChannel: 0 }));
  await assertIngestableXmltv(file, 'Channels Only');
});

test('accepts a large feed by inspecting only its head', async () => {
  // Guard must not depend on reading the whole file — real feeds reach 1.8GB.
  const file = tmpFile('big.xml', buildXmltv({
    channels: 40,
    programsPerChannel: 40,
    descPadding: ' '.repeat(500)
  }));
  const bytes = fs.statSync(file).size;
  assert.ok(bytes > 512 * 1024, `fixture should exceed the head window (was ${bytes} bytes)`);
  await assertIngestableXmltv(file, 'Big Feed');
});

test('rejects an HTML error page', async () => {
  const file = tmpFile('error.html', '<!DOCTYPE html><html><body><h1>404 Not Found</h1></body></html>');
  await assert.rejects(
    () => assertIngestableXmltv(file, 'Dead Feed'),
    /is not XMLTV \(no <tv> root\)/
  );
});

test('rejects a login redirect page', async () => {
  const file = tmpFile('login.html', '<html><head><title>Sign in</title></head><body>Please log in</body></html>');
  await assert.rejects(
    () => assertIngestableXmltv(file, 'Expired Feed'),
    /Existing EPG data left untouched/
  );
});

test('rejects an empty file', async () => {
  const file = tmpFile('empty.xml', '');
  await assert.rejects(() => assertIngestableXmltv(file, 'Empty Feed'), /is not XMLTV/);
});

test('rejects a well-formed but contentless XMLTV document', async () => {
  // Valid XML with a <tv> root but nothing in it: ingesting would replace real
  // programmes with nothing, which is exactly the outcome to avoid.
  const file = tmpFile('bare.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<tv></tv>');
  await assert.rejects(
    () => assertIngestableXmltv(file, 'Bare Feed'),
    /contains no channels or programmes/
  );
});

test('reports a helpful error for a missing file', async () => {
  await assert.rejects(
    () => assertIngestableXmltv(path.join(os.tmpdir(), 'does-not-exist-xyz.xml'), 'Ghost Feed'),
    /Could not read downloaded EPG file for Ghost Feed/
  );
});

test('error message includes a preview of what arrived instead', async () => {
  const file = tmpFile('weird.txt', 'ERROR: account suspended, contact support');
  await assert.rejects(
    () => assertIngestableXmltv(file, 'Suspended Feed'),
    /account suspended/
  );
});
