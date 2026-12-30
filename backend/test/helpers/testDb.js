// The database a test file may use: iptvguru_test, or the copy of it that scripts/testAll.js
// gives each lane, so files run side by side without seeing each other's rows. Never the live one.
const name = process.env.TEST_DB || 'iptvguru_test';
if (!/^iptvguru_test(_[2-9])?$/.test(name)) throw new Error(`refusing to run tests against "${name}"`);
module.exports = name;

// After a save the app holds a connection a while longer, for the EPG sync to see. A test program
// can't end until it lets go, which cost up to 30 s a file.
process.env.SAVE_FLAG_LINGER_MS ||= '250';

// An idle pooled connection keeps the program alive until it times out (30 s), and node:test only
// ends, and runs its `after` hooks, once nothing does. So each file sat there for up to 30 s.
const pg = require('pg');
const { Pool } = pg;
pg.Pool = class extends Pool { constructor(options) { super({ ...options, allowExitOnIdle: true }); } };
