/**
 * services/pasteDecode.js: Add IPTV Source's "Decode". The paste.sh part is
 * checked against the real `openssl enc` that paste.sh's own client uses
 * (github.com/dgl/paste.sh), served from a fake paste.sh on localhost.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { decode, decodeLayers, pasteShLinks, decryptPasteSh } = require('../services/pasteDecode');

const b64 = (s) => Buffer.from(s).toString('base64');
const LIST = 'http://srv.tv:8080/get.php?username=alice&password=hunter2&type=m3u_plus\nbob:sw0rdf1sh';

// A paste as paste.sh stores it: server key line, then `openssl enc` output.
function pasteShBody(id, serverKey, clientKey, plaintext, { legacy = false } = {}) {
  const pass = `${id}${serverKey}${clientKey}https://paste.sh`;
  const args = ['enc', '-aes-256-cbc', '-md', 'sha512', '-pass', `pass:${pass}`, '-base64', ...(legacy ? [] : ['-iter', '1'])];
  return `${serverKey}\n${execFileSync('openssl', args, { input: plaintext }).toString()}`;
}

const pastes = {};
let server;
let origin;
before(async () => {
  pastes.V3 = { type: 'text/vnd.paste.sh-v3', body: pasteShBody('V3', 'srvkey3', 'client3', `Date: today\nTitle: lines\n\n${LIST}`) };
  pastes.V2 = { type: 'text/vnd.paste.sh-v2', body: pasteShBody('V2', 'srvkey2', 'client2', LIST) };
  pastes.OLD = { type: 'text/plain', body: pasteShBody('OLD', 'srvkeyo', 'cliento', LIST, { legacy: true }) };
  server = http.createServer((req, res) => {
    const id = (/^\/([A-Za-z0-9_-]+)\.txt$/.exec(req.url) || [])[1];
    const p = id && pastes[id];
    if (!p) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': p.type });
    return res.end(p.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("the user's string: one base64 layer, then a paste.sh link with its key", () => {
  const { steps, text } = decodeLayers('aHR0cHM6Ly9wYXN0ZS5zaC9NcUp2QnF2RiM0U2RXY25iVzh2Nzg0YlNnczlZUWY4ZUQ');
  assert.deepStrictEqual(steps.map((s) => s.kind), ['base64']);
  assert.strictEqual(text, 'https://paste.sh/MqJvBqvF#4SdWcnbW8v784bSgs9YQf8eD');
  assert.deepStrictEqual(pasteShLinks(text), [{ url: text, id: 'MqJvBqvF', key: '4SdWcnbW8v784bSgs9YQf8eD' }]);
});

test('layers come off one at a time: base64 of base64, URL-safe without padding, hex, URL encoding', () => {
  assert.deepStrictEqual(decodeLayers(b64(b64(LIST))).steps.map((s) => s.kind), ['base64', 'base64']);
  assert.strictEqual(decodeLayers(b64(b64(LIST))).text, LIST);
  const urlSafe = b64('https://x.tv/?a=1&b=~~~').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.strictEqual(decodeLayers(urlSafe).text, 'https://x.tv/?a=1&b=~~~');
  assert.strictEqual(decodeLayers(Buffer.from('alice:hunter2 on srv.tv').toString('hex')).text, 'alice:hunter2 on srv.tv');
  assert.strictEqual(decodeLayers('http%3A%2F%2Fsrv.tv%2Fget.php%3Fusername%3Dalice').text, 'http://srv.tv/get.php?username=alice');
});

test('a list of encoded lines is decoded line by line, not run together', () => {
  const { steps, text } = decodeLayers(`${b64('alice:one')}\n${b64('bob:two')}`);
  assert.strictEqual(steps.length, 1);
  assert.strictEqual(text, 'alice:one\nbob:two');
});

test('one encoded block wrapped at 64 columns is decoded as one', () => {
  const long = Array.from({ length: 8 }, (_, i) => `http://srv.tv:8080/get.php?username=user${i}&password=pw${i}`).join('\n');
  const wrapped = b64(long).match(/.{1,64}/g).join('\n');
  assert.ok(wrapped.split('\n').length > 2);
  assert.strictEqual(decodeLayers(wrapped).text, long);
});

test('plain text is left alone: an account line, a word that happens to be base64 letters', () => {
  assert.deepStrictEqual(decodeLayers('cvr472482842747:58259d27r769').steps, []);
  assert.deepStrictEqual(decodeLayers('cvr472482842747').steps, []);
  assert.deepStrictEqual(decodeLayers('http://srv.tv:8080').steps, []);
});

test("paste.sh's three formats decrypt: v3 (its header dropped), v2, and the old plain-text one", async () => {
  assert.strictEqual(await decryptPasteSh({ id: 'V3', key: 'client3' }, { origin }), LIST);
  assert.strictEqual(await decryptPasteSh({ id: 'V2', key: 'client2' }, { origin }), LIST);
  assert.strictEqual(await decryptPasteSh({ id: 'OLD', key: 'cliento' }, { origin }), LIST);
});

test('a wrong key, or a paste that is gone, says so', async () => {
  await assert.rejects(decryptPasteSh({ id: 'V2', key: 'nope' }, { origin }), /key after # is wrong or missing/);
  await assert.rejects(decryptPasteSh({ id: 'GONE', key: 'x' }, { origin }), /no such paste/);
});

test('the whole tool: base64 of a paste.sh link comes back as the paste\'s text', async () => {
  const r = await decode(b64('see https://paste.sh/V3#client3 for the list'), { origin });
  assert.deepStrictEqual(r.steps.map((s) => s.kind), ['base64']);
  assert.deepStrictEqual(r.pastes, [{ url: 'https://paste.sh/V3#client3', ok: true, text: LIST }]);
});
