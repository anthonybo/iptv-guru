/**
 * Streaming XMLTV reader for the background EPG sync (workers/epgSync.js).
 *
 * Two reads of the same file, both streamed (never the whole file in memory):
 *   readChannels    — the <channel> list. XMLTV puts channels first, so this
 *                     stops at the first <programme> and costs about a second
 *                     even on the 2 GB EPG Share file.
 *   readProgrammes  — programmes for the channels the caller keeps, inside a
 *                     time window, handed over in batches. The stream pauses
 *                     while a batch is written, so memory stays flat.
 *
 * Compared with services/xmltvParser.js this also keeps sub-title, episode,
 * icon and the new / live / premiere flags. Files may be gzipped or not
 * (servers sometimes gzip the transfer of a .xml); the magic bytes decide.
 */
const fs = require('fs');
const zlib = require('zlib');
const sax = require('sax');

function open(file) {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(2);
  fs.readSync(fd, head, 0, 2, 0);
  fs.closeSync(fd);
  const src = fs.createReadStream(file, { highWaterMark: 1 << 20 });
  const gz = head[0] === 0x1f && head[1] === 0x8b;
  const stream = gz ? src.pipe(zlib.createGunzip()) : src;
  stream.setEncoding('utf8');
  return { src, stream, size: fs.statSync(file).size };
}

/** "20261027020000 +0000" → Date (UTC), or null. */
function parseTime(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/.exec((s || '').trim());
  if (!m) return null;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) {
    const sign = m[7][0] === '+' ? -1 : 1;
    t += sign * (parseInt(m[7].slice(1, 3), 10) * 60 + parseInt(m[7].slice(3, 5), 10)) * 60000;
  }
  return new Date(t);
}

/**
 * Episode label from <episode-num>: "S2 E5" when the season and episode are
 * known, else the feed's on-screen text. xmltv_ns is zero-based ("1.4.0/1").
 */
function episodeLabel(nums) {
  const ns = nums.find(n => n.system === 'xmltv_ns');
  if (ns) {
    const [s, e] = ns.text.split('.').map(x => parseInt((x || '').split('/')[0], 10));
    if (Number.isFinite(s) && Number.isFinite(e)) return `S${s + 1} E${e + 1}`;
    if (Number.isFinite(e)) return `E${e + 1}`;
  }
  const on = nums.find(n => n.system === 'onscreen') || nums.find(n => n.system !== 'dd_progid');
  if (!on) return null;
  const se = /S(\d+)\s*E(\d+)/i.exec(on.text);
  if (se) return `S${+se[1]} E${+se[2]}`;
  return on.text.slice(0, 40) || null;
}

/**
 * Drive a sax parser over the file. `handlers.programme` may return a promise
 * (a batch write); the stream pauses until it settles.
 */
function run(file, handlers, { stopAtProgramme = false, onBytes = null } = {}) {
  return new Promise((resolve, reject) => {
    const { src, stream } = open(file);
    const parser = sax.parser(false, { lowercase: true, trim: false, normalize: false });
    let channel = null, prog = null, field = null, text = '', attrs = null;
    let pending = null, stopped = false, errors = 0, bytes = 0;

    const finish = (err) => {
      if (stopped) return;
      stopped = true;
      src.destroy();
      if (stream !== src) stream.destroy();
      Promise.resolve(pending).then(() => (err ? reject(err) : resolve()), reject);
    };

    parser.onerror = () => {
      // Scraped feeds have stray '&' and broken tags; skip and carry on, but
      // give up on a file that is not XML at all.
      if (++errors > 5000) return finish(new Error('too many XML errors'));
      parser.error = null;
      parser.resume();
    };
    parser.onopentag = (node) => {
      const a = node.attributes;
      switch (node.name) {
        case 'channel': channel = { id: a.id || '', names: [], icon: null }; break;
        case 'programme':
          if (stopAtProgramme) { finish(); return; }
          prog = { channel: a.channel || '', start: a.start, stop: a.stop, title: null, subTitle: null, desc: null,
                   categories: [], episodes: [], icon: null, isNew: false, isLive: false, isPremiere: false };
          break;
        case 'icon':
          if (prog) prog.icon = prog.icon || a.src || null;
          else if (channel) channel.icon = channel.icon || a.src || null;
          break;
        case 'new': if (prog) prog.isNew = true; break;
        case 'live': if (prog) prog.isLive = true; break;
        case 'premiere': if (prog) prog.isPremiere = true; break;
        default:
          field = node.name; text = ''; attrs = a;
      }
    };
    parser.ontext = (t) => { if (field) text += t; };
    parser.oncdata = (t) => { if (field) text += t; };
    parser.onclosetag = (name) => {
      if (name === field) {
        const v = text.trim();
        if (channel && name === 'display-name' && v) channel.names.push(v);
        if (prog && v) {
          if (name === 'title' && !prog.title) prog.title = v;
          else if (name === 'sub-title' && !prog.subTitle) prog.subTitle = v;
          else if (name === 'desc' && !prog.desc) prog.desc = v;
          else if (name === 'category') prog.categories.push(v);
          else if (name === 'episode-num') prog.episodes.push({ system: (attrs && attrs.system) || '', text: v });
        }
        field = null;
      }
      if (name === 'channel' && channel) {
        if (channel.id) handlers.channel && handlers.channel(channel);
        channel = null;
      } else if (name === 'programme' && prog) {
        const p = prog; prog = null;
        const out = handlers.programme && handlers.programme(p);
        if (out && typeof out.then === 'function') {
          pending = out;
          stream.pause();
          out.then(() => { pending = null; if (!stopped) stream.resume(); }, finish);
        }
      }
    };

    stream.on('data', (chunk) => {
      if (stopped) return;
      bytes += chunk.length;
      try { parser.write(chunk); } catch (err) { return finish(err); }
      if (onBytes) onBytes(src.bytesRead);
    });
    stream.on('end', () => { try { parser.close(); } catch (_) {} finish(); });
    stream.on('error', (err) => finish(stopAtProgramme && bytes > 0 ? null : err));
    src.on('error', finish);
  });
}

/** Every <channel> in the file: [{ id, name, icon }]. */
async function readChannels(file) {
  const seen = new Map();
  await run(file, {
    channel: (c) => { if (!seen.has(c.id)) seen.set(c.id, { id: c.id, name: c.names[0] || c.id, icon: c.icon }); }
  }, { stopAtProgramme: true });
  return [...seen.values()];
}

/**
 * Programmes for channels where keep(id) is true and that overlap
 * [from, to]. onBatch(rows) is awaited for every `batchSize` rows.
 * @returns {Promise<{seen:number, kept:number}>}
 */
async function readProgrammes(file, { keep, from, to, batchSize = 5000, onBatch, onBytes }) {
  let batch = [];
  let seen = 0, kept = 0;
  await run(file, {
    programme: (p) => {
      seen++;
      if (!p.title || !keep(p.channel)) return null;
      const start = parseTime(p.start), stop = parseTime(p.stop);
      if (!start || !stop || stop <= from || start >= to) return null;
      kept++;
      batch.push({
        channel: p.channel, title: p.title, subTitle: p.subTitle, desc: p.desc,
        categories: p.categories, episode: episodeLabel(p.episodes), icon: p.icon,
        isNew: p.isNew, isLive: p.isLive, isPremiere: p.isPremiere, start, stop
      });
      if (batch.length < batchSize) return null;
      const rows = batch; batch = [];
      return onBatch(rows);
    }
  }, { onBytes });
  if (batch.length) await onBatch(batch);
  return { seen, kept };
}

module.exports = { readChannels, readProgrammes, parseTime, episodeLabel };
