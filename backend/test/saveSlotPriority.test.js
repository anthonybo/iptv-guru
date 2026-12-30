/**
 * The save slot puts accounts being added ahead of background saves (2026-12-10). During
 * a bulk add of 7, the live-event name refresh held the one slot for 85-233 s per save
 * and added accounts waited 3.5 min behind it. Slot logic only, no database.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.BACKGROUND_QUIET_MS = '300';
process.env.BACKGROUND_POLL_MS = '20';
require('dotenv').config({ quiet: true });
const { test } = require('node:test');
const assert = require('node:assert');
const { _acquireSaveSlot, _releaseSaveSlot } = require('../services/postgres/channelSave');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('an account waiting to be saved goes before a background save that asked first', async () => {
    const order = [];
    await _acquireSaveSlot(); // account 1 saving
    const bg = _acquireSaveSlot(null, { background: true }).then(() => order.push('background'));
    await sleep(50);
    const fg = _acquireSaveSlot().then(() => order.push('account 2'));
    _releaseSaveSlot();
    await fg;
    assert.deepStrictEqual(order, ['account 2']);
    _releaseSaveSlot();
    await bg;
    assert.deepStrictEqual(order, ['account 2', 'background']);
    _releaseSaveSlot({ background: true });
});

test('a background save waits out the gap between two accounts of a bulk add', async () => {
    await _acquireSaveSlot();
    _releaseSaveSlot(); // account 1 done; the next is still fetching its channels
    const t0 = Date.now();
    let started = 0;
    const bg = _acquireSaveSlot(null, { background: true }).then(() => { started = Date.now(); });
    await sleep(100);
    assert.strictEqual(started, 0, 'background save started in the gap');
    await _acquireSaveSlot(); // account 2 arrives inside the quiet period and gets the slot
    assert.strictEqual(started, 0);
    _releaseSaveSlot();
    await bg;
    assert.ok(started - t0 >= 300, `background started ${started - t0} ms in, before the quiet period after account 2`);
    _releaseSaveSlot({ background: true });
});

test('with no account being added, a background save starts once the slot has been quiet', async () => {
    await sleep(350);
    const t0 = Date.now();
    await _acquireSaveSlot(null, { background: true });
    assert.ok(Date.now() - t0 < 100);
    _releaseSaveSlot({ background: true });
});
