/** Changes to the lists reach the list server by themselves (services/tvServer/sender.js). No database, no SSH. */
const { test } = require('node:test');
const assert = require('node:assert');
const { sender } = require('../services/tvServer/sender');

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const log = { info() {}, warn() {} };
function setUp(more = {}) {
  const s = { now: { lists: [{ channels: [1] }] }, sent: [], reads: 0, broken: false };
  s.it = sender({
    copy: async () => { s.reads += 1; await pause(s.slow || 0); return structuredClone(s.now); },
    deliver: async (c, arrived) => { s.states?.push(s.it.status.state); arrived(); s.states?.push(s.it.status.state); if (s.broken) throw new Error('no route'); s.sent.push(c.lists[0].channels.length); },
    log, wait: 20, every: 10e3, retry: 30, ...more
  });
  return s;
}

test('several changes in a row are sent once, and nothing is sent when nothing is different', async () => {
  const s = setUp();
  for (let i = 0; i < 5; i++) { s.now.lists[0].channels.push(i); s.it.changed(); await pause(3); }
  assert.equal(s.it.status.state, 'waiting');
  s.states = [];
  await pause(80);
  assert.deepEqual(s.states, ['sending', 'starting']); // what the page shows on the way
  assert.deepEqual(s.sent, [6]);
  assert.equal(s.it.status.state, 'sent');
  s.it.changed();
  await pause(80);
  assert.deepEqual([s.sent.length, s.reads, s.it.status.state], [1, 2, 'sent']);
  s.it.stop();
});

test('a change made while one is being sent goes out right after', async () => {
  const s = setUp(); s.slow = 40;
  s.it.changed();
  await pause(35);
  s.now = { lists: [{ channels: [1, 2] }] }; s.it.changed();
  await pause(30);
  assert.equal(s.it.status.state, 'waiting');
  await pause(120);
  assert.equal(s.sent.at(-1), 2);
  assert.equal(s.it.status.state, 'sent');
  s.it.stop();
});

test('out of reach: it keeps trying and gets there without another change', async () => {
  const s = setUp(); s.broken = true;
  s.it.changed();
  await pause(120);
  assert.equal(s.it.status.state, 'failed');
  assert.ok(s.reads >= 2);
  s.broken = false;
  await pause(80);
  assert.deepEqual([s.sent, s.it.status.state], [[1], 'sent']);
  s.it.stop();
});

test('accounts and matches change without a click here: the regular check sends them', async () => {
  const s = setUp({ every: 40 });
  s.it.start(1);
  await pause(25);
  s.now = { lists: [{ channels: [1, 2, 3] }] };
  await pause(120);
  assert.deepEqual(s.sent, [1, 3]);
  s.it.stop();
});
