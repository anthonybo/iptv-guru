/**
 * Small messages between the server's processes (streams, main, jobs), over Postgres
 * NOTIFY: "the user started something, stand back", "these rows were rebuilt".
 *
 * A message is also handled in the process that sends it, so one process alone (npm run dev,
 * the tests) works the same. They are hints: one missed while the listener reconnects must
 * only cost a delay, never a wrong result.
 */
const { EventEmitter } = require('events');
const { Client } = require('pg');
const pg = require('./postgresService');
const logger = require('../config/logger');

const CHANNEL = 'iptvguru_process_events';
const RECONNECT_MS = 5000;
const me = `${process.pid}-${Math.random().toString(36).slice(2)}`;
const events = new EventEmitter();
let client = null;
let stopped = true;
let timer = null;

function emit(type, data = {}) {
  events.emit(type, data);
  if (stopped) return; // one process: nobody else to tell
  pg.query('SELECT pg_notify($1, $2)', [CHANNEL, JSON.stringify({ from: me, type, data })])
    .catch((e) => logger.warn(`[process-events] ${type} not sent: ${e.message}`));
}

async function connect() {
  const { host, port, database, user, password, ssl } = pg.pool.options;
  const c = new Client({ host, port, database, user, password, ssl, keepAlive: true });
  client = c;
  let gone = false;
  const again = (why) => {
    if (gone) return;
    gone = true;
    c.end().catch(() => {});
    if (stopped) return;
    logger.warn(`[process-events] ${why}; listening again in ${RECONNECT_MS / 1000} s`);
    timer = setTimeout(connect, RECONNECT_MS);
  };
  c.on('error', (e) => again(e.message));
  c.on('end', () => again('connection ended'));
  c.on('notification', (msg) => {
    try {
      const { from, type, data } = JSON.parse(msg.payload);
      if (from !== me) events.emit(type, data);
    } catch (e) { logger.warn(`[process-events] unreadable message: ${e.message}`); }
  });
  try {
    await c.connect();
    await c.query(`LISTEN ${CHANNEL}`);
  } catch (e) { again(e.message); }
}

/** Called once by each process of a split server. */
function listen() {
  if (!stopped) return Promise.resolve();
  stopped = false;
  return connect();
}

async function close() {
  stopped = true;
  clearTimeout(timer);
  await client?.end().catch(() => {});
}

module.exports = { emit, on: (type, fn) => events.on(type, fn), listen, close };
