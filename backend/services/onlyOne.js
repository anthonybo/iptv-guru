/**
 * Resolves once this process is the only one holding `name`, however long that takes. The lock is
 * Postgres' and lives on its own connection, so it goes with the process, also after a crash.
 */
const { Client } = require('pg');
const pg = require('./postgresService');
const logger = require('../config/logger');

const RETRY_MS = 5000;

module.exports = async function onlyOne(name, { retryMs = RETRY_MS } = {}) {
  let told = false;
  for (;;) {
    const { host, port, database, user, password, ssl } = pg.pool.options;
    const client = new Client({ host, port, database, user, password, ssl, keepAlive: true });
    try {
      let held = false;
      client.on('error', (e) => {
        if (!held) return;
        // The lock went with the connection. Another copy may take over: end, and start again in line.
        logger.error(`[${name}] lost its lock (${e.message}); starting again`);
        process.exit(1);
      });
      await client.connect();
      const { rows } = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [name]);
      if (rows[0].ok) { held = true; return client; }
      if (!told) logger.warn(`[${name}] another copy is running; waiting for it to end`);
      told = true;
    } catch (e) { logger.warn(`[${name}] ${e.message}`); }
    await client.end().catch(() => {});
    await new Promise((r) => { setTimeout(r, retryMs); });
  }
};
