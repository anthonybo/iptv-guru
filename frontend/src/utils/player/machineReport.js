/**
 * One line per page load saying what this browser decodes and draws video with. Pauses with
 * plenty loaded ahead mean the computer can't keep up, and this says why: a graphics name like
 * "SwiftShader" or "Basic Render" means the processor is doing the graphics card's work.
 */
let reported = false;

function graphicsName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return 'none (WebGL unavailable)';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch (e) { return `unknown (${e.message})`; }
}

async function hardwareDecoding() {
  try {
    const r = await navigator.mediaCapabilities.decodingInfo({
      type: 'media-source',
      video: { contentType: 'video/mp4; codecs="avc1.640020"', width: 1280, height: 720, bitrate: 3000000, framerate: 60 }
    });
    return `${r.powerEfficient ? 'yes' : 'no'}${r.smooth ? '' : ', not smooth'}`;
  } catch { return 'unknown'; }
}

/** Screen updates per second, and the share of time the page's own code held everything up. */
function measurePage(ms = 5000) {
  return new Promise((resolve) => {
    let busy = 0;
    let watcher = null;
    try {
      watcher = new PerformanceObserver((l) => l.getEntries().forEach((e) => { busy += e.duration; }));
      watcher.observe({ type: 'longtask' });
    } catch { watcher = null; }
    const from = performance.now();
    let n = 0;
    const step = () => {
      n += 1;
      const took = performance.now() - from;
      if (took < ms) { requestAnimationFrame(step); return; }
      watcher?.disconnect();
      resolve(`${Math.round((n * 1000) / took)} screen updates/s, page code busy ${Math.round((busy * 100) / took)}%`);
    };
    requestAnimationFrame(step);
  });
}

let rate = { at: 0, value: null };
/** Screen updates per second now, shared by the tiles: low means the whole page is held up. */
export function screenRate() {
  if (Date.now() - rate.at > 30000) rate = { at: Date.now(), value: measurePage(2000) };
  return rate.value;
}

export default async function reportMachine() {
  if (reported || document.hidden) return;
  reported = true;
  const [decoding, page] = await Promise.all([hardwareDecoding(), measurePage()]);
  console.info(`[machine] graphics: ${graphicsName()} | hardware video decoding: ${decoding} | ${page} | ${navigator.hardwareConcurrency} cores | ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio} | ${navigator.userAgent}`);
}
