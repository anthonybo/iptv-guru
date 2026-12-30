/** Which computer the TV list server is on, and who may change it (services/tvServer). No SSH: a made-up home on this computer. */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tvs-'));
process.env.HOME = home; // "this computer" is that folder; nothing is installed for real
const pg = require('../services/postgresService');
const tvServer = require('../services/tvServer');
const computer = require('../services/tvServer/computer');

const ME = 992831, OTHER = 992832;
const cleanup = async () => { await pg.query('DELETE FROM tv_server'); await pg.query('DELETE FROM users WHERE id = ANY($1)', [[ME, OTHER]]); };
const finished = async () => { let j; do { await new Promise((r) => { setTimeout(r, 50); }); j = (await tvServer.view(ME, { ask: false })).job; } while (j && !j.error); return j; };
before(async () => {
  await cleanup();
  await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'tvs1', 'tvs1@x.invalid', 'x'), ($2, 'tvs2', 'tvs2@x.invalid', 'x')", [ME, OTHER]);
  fs.mkdirSync(path.join(home, 'list-server/data'), { recursive: true });
  fs.writeFileSync(path.join(home, 'list-server/list-server.sh'), `case "$1" in
    status) echo installed=yes; echo running=yes; echo name=den; echo 'server={"channels":3,"ready":2}';;
    stop) echo stop >> ~/did;; uninstall) echo uninstall >> ~/did; rm -rf ~/list-server;; *) echo "no $1" >&2; exit 1;; esac`);
});
after(async () => { await cleanup(); await pg.pool.end(); fs.rmSync(home, { recursive: true }); });

test('an address can not smuggle in options or commands', async () => {
  for (const bad of ['-oProxyCommand=x@y', 'pi@host;ls', 'pi@-x', 'pi', 'pi@h ls', '$(x)@h', 'pi@h\nls']) {
    await assert.rejects(computer.run(bad, 'true'), /user@address/);
    assert.throws(() => tvServer.act(ME, 'install', { host: bad }), /user@address/);
  }
  assert.throws(() => tvServer.act(ME, 'install', { port: '80; ls' }), /port/);
  assert.throws(() => tvServer.act(ME, 'constructor'), /No such action/);
  assert.throws(() => tvServer.act(ME, 'off'), /no TV server yet/);
});

test('off stops it and the page goes back to this computer; removing it forgets it; another user can do neither', async () => {
  await pg.query("INSERT INTO tv_server (user_id, host, addresses) VALUES ($1, NULL, '{http://10.0.0.9:8090}')", [ME]);
  await tvServer.start();
  assert.deepEqual(tvServer.addressesFor(ME), ['http://10.0.0.9:8090']);
  const seen = await tvServer.view(ME);
  assert.deepEqual([seen.computer.running, seen.computer.name, seen.computer.server.ready], [true, 'den', 2]);
  const theirs = await tvServer.view(OTHER);
  assert.deepEqual([theirs.setUp, theirs.own, theirs.addresses], [true, false, undefined]);
  assert.throws(() => tvServer.act(OTHER, 'uninstall'), /Another user/);
  await assert.rejects(tvServer.log(OTHER), /no TV server/);

  tvServer.act(ME, 'off');
  assert.equal(await finished(), null);
  assert.deepEqual([tvServer.addressesFor(ME), tvServer.statusFor(ME)], [[], null]);
  tvServer.act(ME, 'on'); // the made-up one can't: it says why, and stays off
  assert.match((await finished()).error, /no start/);
  assert.deepEqual(tvServer.addressesFor(ME), []);
  tvServer.act(ME, 'uninstall');
  assert.equal(await finished(), null);
  assert.equal(fs.readFileSync(path.join(home, 'did'), 'utf8'), 'stop\nuninstall\n');
  assert.equal((await tvServer.view(ME)).setUp, false);
});
