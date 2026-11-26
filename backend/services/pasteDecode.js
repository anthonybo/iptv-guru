/**
 * "Decode" in the Add IPTV Source window: undo the wrapping that account lists
 * are shared in, e.g. aHR0cHM6Ly9wYXN0ZS5zaC9NcUp2QnF2RiM0… (base64 of an
 * encrypted paste.sh link).
 *
 *  - decodeLayers: peels base64 (standard or URL-safe, padding optional), URL
 *    encoding and hex, as many layers deep as there are, keeping each step.
 *  - decryptPasteSh: fetches a paste.sh paste and decrypts it with the key after
 *    its `#`, which paste.sh never sees. The scheme is paste.sh's own client
 *    (github.com/dgl/paste.sh, paste.sh): GET /<id>.txt, whose first line is a
 *    server key and the rest OpenSSL `enc -aes-256-cbc -md sha512` output; the
 *    password is <id><server key><client key>https://paste.sh; v2/v3 derive the
 *    key with PBKDF2 (1 iteration), plain text with EVP_BytesToKey; v3 starts
 *    with a header block that ends at the first blank line.
 * Only paste.sh is ever fetched: the caller can't point this at another host.
 */
const crypto = require('crypto');
const fetch = require('node-fetch');

const MAX_LAYERS = 6;
const PASTE_SH = 'https://paste.sh';
const PASTE_SH_LINK = /https?:\/\/paste\.sh\/([A-Za-z0-9_-]+)(?:#([A-Za-z0-9_-]+))?/g;

/** Readable text: valid UTF-8, almost all printable, no NULs. */
function readable(buf) {
  const text = buf.toString('utf8');
  if (!text.length || text.includes('\u0000') || text.includes('�')) return null;
  const printable = [...text].filter((ch) => /[\p{L}\p{N}\p{P}\p{S}\p{Zs}\n\r\t]/u.test(ch)).length;
  return printable / [...text].length >= 0.95 ? text : null;
}

function fromBase64(s) {
  const compact = s.replace(/\s+/g, '');
  if (compact.length < 8 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return null;
  const std = compact.replace(/-/g, '+').replace(/_/g, '/');
  const padded = std + '='.repeat((4 - (std.length % 4)) % 4);
  return readable(Buffer.from(padded, 'base64'));
}

function fromUrlEncoding(s) {
  if (!/%[0-9A-Fa-f]{2}/.test(s)) return null;
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (_) { return null; }
}

function fromHex(s) {
  const compact = s.replace(/\s+/g, '');
  if (!/^(?:[0-9a-fA-F]{2}){8,}$/.test(compact)) return null;
  return readable(Buffer.from(compact, 'hex'));
}

const DECODERS = [['base64', fromBase64], ['url encoding', fromUrlEncoding], ['hex', fromHex]];

function peel(text) {
  for (const [kind, decode] of DECODERS) {
    const out = decode(text.trim());
    if (out != null && out.trim() && out !== text) return { kind, text: out };
  }
  return null;
}

// One block wrapped at a fixed width (openssl's 64, MIME's 76): every line but
// the last the same length. Decoding it line by line would cut the text up.
function isWrapped(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length > 1 && lines.slice(0, -1).every((l) => l.length === lines[0].length && l.length >= 60 && l.length % 4 === 0);
}

function peelLines(text) {
  const lines = text.split(/\r?\n/);
  const peeled = lines.map((l) => (l.trim() ? peel(l) : null));
  if (!peeled.some(Boolean)) return null;
  const kinds = [...new Set(peeled.filter(Boolean).map((p) => p.kind))];
  return { kind: `${kinds.join(', ')} (line by line)`, text: lines.map((l, j) => (peeled[j] ? peeled[j].text : l)).join('\n') };
}

/**
 * Peel every layer. Several lines are one wrapped block, or a list whose lines
 * were each encoded on their own: the second is peeled line by line (as one
 * block their pieces would run together).
 * @returns {{ steps: {kind:string, text:string}[], text: string }}
 */
function decodeLayers(input) {
  let text = String(input || '').trim();
  const steps = [];
  for (let i = 0; i < MAX_LAYERS; i += 1) {
    const list = text.includes('\n') && !isWrapped(text);
    const step = list ? (peelLines(text) || peel(text)) : peel(text);
    if (!step) break;
    steps.push(step);
    text = step.text.trim();
  }
  return { steps, text };
}

/** paste.sh links in `text`: { url, id, key }, each once. */
function pasteShLinks(text) {
  const seen = new Map();
  for (const m of String(text || '').matchAll(PASTE_SH_LINK)) {
    if (!seen.has(m[1])) seen.set(m[1], { url: m[0], id: m[1], key: m[2] || '' });
  }
  return [...seen.values()];
}

/** OpenSSL's EVP_BytesToKey with one round, as `openssl enc` without -iter. */
function evpBytesToKey(pass, salt, md, length) {
  const out = [];
  let prev = Buffer.alloc(0);
  let have = 0;
  while (have < length) {
    prev = crypto.createHash(md).update(Buffer.concat([prev, pass, salt])).digest();
    out.push(prev);
    have += prev.length;
  }
  return Buffer.concat(out).subarray(0, length);
}

/** Everything after v3's header block (it ends at the first blank line). */
function removeHeader(text) {
  const m = /\r?\n\r?\n/.exec(text);
  return m ? text.slice(m.index + m[0].length) : text;
}

/**
 * Fetch and decrypt one paste.sh paste. `origin` is for tests only; the route
 * never passes it.
 */
async function decryptPasteSh({ id, key }, { origin = PASTE_SH, timeoutMs = 15000 } = {}) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('not a paste.sh paste id');
  const res = await fetch(`${origin}/${id}.txt`, {
    headers: { Accept: 'text/plain, text/vnd.paste.sh-v2, text/vnd.paste.sh-v3' },
    timeout: timeoutMs,
  });
  if (res.status === 404) throw new Error('paste.sh has no such paste (deleted or expired)');
  if (!res.ok) throw new Error(`paste.sh answered HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  const body = await res.text();
  const nl = body.indexOf('\n');
  if (nl < 0) throw new Error('paste.sh sent something that is not a paste');
  const serverKey = body.slice(0, nl).trim();
  const raw = Buffer.from(body.slice(nl + 1).replace(/\s+/g, ''), 'base64');
  if (raw.length < 32 || raw.subarray(0, 8).toString('latin1') !== 'Salted__') throw new Error('paste.sh sent something that is not a paste');
  const pass = Buffer.from(`${id}${serverKey}${key || ''}https://paste.sh`);
  const salt = raw.subarray(8, 16);
  const keyIv = /text\/plain/i.test(type)
    ? evpBytesToKey(pass, salt, 'sha512', 48)
    : crypto.pbkdf2Sync(pass, salt, 1, 48, 'sha512');
  let text;
  try {
    const decipher = crypto.createDecipheriv('aes-256-cbc', keyIv.subarray(0, 32), keyIv.subarray(32, 48));
    text = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
  } catch (_) {
    throw new Error('could not decrypt it: the key after # is wrong or missing');
  }
  return /vnd\.paste\.sh-v3/i.test(type) ? removeHeader(text) : text;
}

/**
 * The whole tool: peel the layers, then decrypt any paste.sh links found in the
 * result (or the input). Never throws; a paste that can't be read says why.
 */
async function decode(input, opts = {}) {
  const { steps, text } = decodeLayers(input);
  const links = pasteShLinks(text);
  const pastes = [];
  for (const link of links) {
    try {
      pastes.push({ url: link.url, ok: true, text: await decryptPasteSh(link, opts) });
    } catch (e) {
      pastes.push({ url: link.url, ok: false, error: e.message });
    }
  }
  return { steps, text, pastes };
}

module.exports = { decode, decodeLayers, pasteShLinks, decryptPasteSh };
