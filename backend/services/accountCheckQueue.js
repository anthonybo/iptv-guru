/**
 * One request at a time per provider host, HOST_GAP_MS apart, and none for HOST_COOLDOWN_MS after
 * HOST_REFUSALS refusals in a row. Why: see accountCheckService.js.
 */
const processEvents = require('./processEvents');

const envMs = (name, fallback) => {
  const n = parseInt(process.env[name], 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const HOST_GAP_MS = envMs('ACCOUNT_CHECK_HOST_GAP_MS', 1000);
const HOST_REFUSALS = Math.max(1, envMs('ACCOUNT_CHECK_HOST_REFUSALS', 3));
const HOST_COOLDOWN_MS = envMs('ACCOUNT_CHECK_HOST_COOLDOWN_MS', 10 * 60 * 1000);

// host -> { host, busy, waiting: [], lastEnd, refusals, coolUntil }
const hostStates = new Map();

class HostRefusing extends Error {
  constructor(h) {
    const min = Math.max(1, Math.ceil((h.coolUntil - Date.now()) / 60000));
    super(`${h.host} started refusing requests, probably rate-limiting this connection. Try again in about ${min} min.`);
    this.name = 'HostRefusing';
  }
}

const cancelledError = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
const coolingDown = (h) => h.coolUntil > Date.now();

function hostState(host) {
  let h = hostStates.get(host);
  if (!h) {
    // Forget hosts long idle with nothing to remember (no streak, no cooldown).
    const now = Date.now();
    hostStates.forEach((s, k) => {
      if (!s.busy && !s.waiting.length && !s.refusals && s.coolUntil <= now && now - s.lastEnd > 60000) hostStates.delete(k);
    });
    h = { host, busy: false, waiting: [], lastEnd: 0, refusals: 0, coolUntil: 0 };
    hostStates.set(host, h);
  }
  return h;
}

/** Hand the host to the next waiting check. (During a cooldown its first request throws at once.) */
function grant(h) {
  if (h.busy) return;
  const w = h.waiting.shift();
  if (!w) return;
  h.busy = true;
  w.resolve();
}

/** Wait until this check has the host to itself (first come, first served). */
function acquire(h, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const i = h.waiting.indexOf(waiter);
      if (i !== -1) { h.waiting.splice(i, 1); reject(cancelledError()); }
    };
    const done = (fn) => (v) => { if (signal) signal.removeEventListener('abort', onAbort); fn(v); };
    const waiter = { resolve: done(resolve), reject: done(reject) };
    if (signal?.aborted) { reject(cancelledError()); return; }
    if (signal) signal.addEventListener('abort', onAbort);
    h.waiting.push(waiter);
    grant(h);
  });
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const onAbort = () => { clearTimeout(timer); reject(cancelledError()); };
  const timer = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
});

/** What a provider refusing us looks like: HTTP 403/429/5xx, connection refused or reset, or no answer in time. */
function isRefusal(outcome) {
  if (typeof outcome === 'number') return outcome === 403 || outcome === 429 || outcome >= 500;
  if (!outcome) return false;
  return ['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(outcome.code)
    || outcome.type === 'request-timeout' || outcome.name === 'AbortError';
}

function noteOutcome(h, outcome) {
  if (outcome === undefined) return; // nothing came back to judge by
  if (!isRefusal(outcome)) { h.refusals = 0; return; }
  h.refusals += 1;
  if (h.refusals >= HOST_REFUSALS) {
    h.refusals = 0;
    h.coolUntil = Date.now() + HOST_COOLDOWN_MS;
    processEvents.emit('host-cooling', { host: h.host, until: h.coolUntil });
  }
}

// Bulk add checks in the main server, the sweep in the jobs process: a provider refusing one
// is refusing this computer.
processEvents.on('host-cooling', ({ host, until }) => {
  const h = hostState(host);
  h.coolUntil = Math.max(h.coolUntil, Number(until) || 0);
});

/**
 * ONE request to a host this check holds: HOST_GAP_MS after the previous
 * request to it ended, and never during a cooldown. fn(note) makes the request
 * and calls note() with the HTTP status, or the error when nothing came back.
 */
async function request(h, signal, fn) {
  // Only this check's own requests reach the host while it holds it, so a
  // cooldown can't start during the wait below.
  if (coolingDown(h)) throw new HostRefusing(h);
  const wait = h.lastEnd + HOST_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait, signal);
  if (signal?.aborted) throw cancelledError();
  let outcome;
  const note = (o) => { if (outcome === undefined) outcome = o; };
  try {
    return await fn(note);
  } catch (e) {
    if (e && typeof e === 'object' && isRefusal(outcome)) e.refused = true;
    throw e;
  } finally {
    h.lastEnd = Date.now();
    if (!signal?.aborted) noteOutcome(h, outcome);
  }
}

/** Run one check with the host to itself; `work` gets req(fn) for each request it makes. */
async function onHost(host, signal, work) {
  const h = hostState(host);
  await acquire(h, signal);
  try {
    return await work((fn) => request(h, signal, fn));
  } finally {
    h.busy = false;
    grant(h);
  }
}

module.exports = { onHost, coolingDown, cancelledError, HostRefusing, hostStates };
