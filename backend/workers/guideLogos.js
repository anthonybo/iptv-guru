/**
 * The channel logos the EPG page shows for a guide source: a few that the user knows, each drawn once,
 * with whether it is light artwork that needs a dark plate. Worked out by the sync and kept with the
 * source, so the page asks for nothing extra.
 */
const { spawn } = require('child_process');

const SHOWN = 14;
const TRIED = 40;
const MOST_BYTES = 2e6;
const base = (name) => name.toLowerCase().replace(/\b(hd|fhd|uhd|sd|4k|east|west|pacific|\d+)\b|[^a-z0-9]+/g, ' ').trim();

/** Channels with a logo, those most of the user's accounts carry first; the regional copies of one network once. */
function pick(channels, feeds) {
  const seen = new Set();
  const once = (key) => key && !seen.has(key) && seen.add(key);
  return channels.filter((c) => /^https?:/.test(c.icon || ''))
    .sort((a, b) => (feeds.get(b.id) || 0) - (feeds.get(a.id) || 0))
    .filter((c) => { const fresh = !seen.has(c.icon) && once(base(c.name) || c.name); return fresh && once(c.icon); })
    .slice(0, TRIED);
}

/** Artwork with a see-through background: is what is drawn light? null = not a picture that can be shown. */
function isLight(picture) {
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', 'scale=48:48', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => p.kill('SIGKILL'), 8000);
    const out = [];
    p.stdout.on('data', (d) => out.push(d));
    p.on('error', () => { clearTimeout(timer); resolve(null); });
    p.stdin.on('error', () => {});
    p.on('close', () => {
      clearTimeout(timer);
      const px = Buffer.concat(out);
      let sum = 0; let drawn = 0;
      for (let i = 0; i + 3 < px.length; i += 4) if (px[i + 3] > 120) { drawn += 1; sum += (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255; }
      resolve(drawn ? drawn / (px.length / 4) < 0.93 && sum / drawn > 0.62 : null);
    });
    p.stdin.end(picture);
  });
}

async function look(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok || Number(res.headers.get('content-length')) > MOST_BYTES) { res.body?.cancel(); return null; }
    if (/svg/.test(res.headers.get('content-type') || '')) { res.body?.cancel(); return false; }
    return await isLight(Buffer.from(await res.arrayBuffer()));
  } catch { return null; }
}

/** [{ name, src, light }]. `feeds`: channel id -> how many of the user's feeds carry it. */
async function logosOf(channels, feeds, { looks = look } = {}) {
  const from = pick(channels, feeds);
  const out = [];
  for (let i = 0; i < from.length && out.length < SHOWN; i += 6) { // six at a time: other people's servers
    const some = from.slice(i, i + 6);
    const light = await Promise.all(some.map((c) => looks(c.icon)));
    some.forEach((c, n) => { if (light[n] !== null) out.push({ name: c.name, src: c.icon, light: light[n] }); });
  }
  return out.slice(0, SHOWN);
}

module.exports = { logosOf, pick, isLight };
