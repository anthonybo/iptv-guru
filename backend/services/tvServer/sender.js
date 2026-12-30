/**
 * Keeps the list server (listServer/) up to date by itself: a change made on the TV Lists page is sent
 * at once, and a regular check picks up everything else (accounts added or gone, new matches). When it
 * can't be reached, it is tried again every minute until it can.
 */
const crypto = require('crypto');
const logger = require('../../config/logger');
const computer = require('./computer');

const MINUTE = 60e3;

/**
 * Whole or not at all: it is written beside the old file, then takes its place. Done once the list
 * server has read it (it writes taken.json), so "sent" means a TV gets it. `arrived()`: it is there.
 */
const COMMAND = `umask 077; cd ~/list-server/data && cat > lists.new && test -s lists.new && mv lists.new lists.json && echo here || exit 1
n=0; while [ $n -lt 40 ]; do [ taken.json -nt lists.json ] && exit 0; n=$((n+1)); sleep 0.5; done
echo "it has the lists, but the list server is not running there" >&2; exit 1`;
const send = (copy, host, arrived = () => {}) => computer.run(host, COMMAND, {
  input: JSON.stringify({ ...copy, made: new Date().toISOString() }), onOutput: arrived, timeout: 2 * MINUTE
});

/** `copy()` makes what is sent, `deliver(copy, arrived)` sends it. status.state: waiting, sending, starting, sent or failed. */
function sender({ copy, deliver, log = logger, wait = 1000, every = 10 * MINUTE, retry = MINUTE }) {
  const status = { state: 'waiting', at: null };
  let timer; let stopped = false; let working = false; let again = false; let last = null;
  const later = (ms) => { clearTimeout(timer); if (stopped) return; timer = setTimeout(work, ms); timer.unref(); };

  async function work() {
    if (working) { again = true; return; }
    working = true; again = false;
    const began = Date.now();
    let next = every;
    try {
      const made = await copy();
      const print = crypto.createHash('sha256').update(JSON.stringify(made)).digest('hex');
      if (print !== last) {
        if (status.state !== 'failed') status.state = 'sending';
        await deliver(made, () => { status.state = 'starting'; });
        last = print;
        log.info(`[tv-lists] sent to the list server: ${made.lists.length} lists, ${made.lists.reduce((n, l) => n + l.channels.length, 0)} channels`);
      }
      // Long lists take longer to read; the regular check stays a small part of the time.
      next = Math.max(every, 20 * (Date.now() - began));
      Object.assign(status, { state: 'sent', at: new Date().toISOString() });
    } catch (err) {
      if (status.state !== 'failed') log.warn(`[tv-lists] not sent to the list server, trying again every minute: ${err.message}`);
      status.state = 'failed';
      next = retry;
    }
    working = false;
    if (again) { status.state = 'waiting'; next = wait; }
    later(next);
  }

  return {
    status,
    /** Something was changed: send it once the changes stop for a moment. */
    changed() { if (status.state !== 'failed') status.state = 'waiting'; if (working) again = true; else later(wait); },
    start: later,
    stop: () => { stopped = true; clearTimeout(timer); }
  };
}

module.exports = { send, sender };
