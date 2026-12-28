/**
 * Free connection slots on the accounts that carry a title (2026-11-26).
 *
 * Provider accounts are shared: on 2026-11-25 lordstreams account 50 showed 2 of
 * its 2 connections in use by other people, and a movie played from it froze when
 * the provider starved the extra (third) connection. The account API reports
 * active_cons and max_connections, a light call (0.3-1.2 s), so the detail page
 * asks before choosing a copy and prefers accounts with a free slot.
 *
 * Xtream only (Stalker portals don't report connections). Cached briefly per
 * account; at most PARALLEL calls at once.
 */
const fetch = require('node-fetch');
const pg = require('./postgresService');

const TTL_MS = 20 * 1000;
const TIMEOUT_MS = 4000;
const PARALLEL = 6;
const cache = new Map(); // sourceId -> { at, slot }
const asking = new Map(); // sourceId -> Promise: callers at the same time share one call

const toInt = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

async function ask(s) {
    const base = String(s.url || '').trim().replace(/\/+$/, '');
    const url = `${base}/player_api.php?${new URLSearchParams({ username: s.username, password: s.password })}`;
    try {
        const r = await fetch(url, { headers: { 'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20' }, timeout: TIMEOUT_MS });
        const ui = (await r.json())?.user_info || {};
        const active = toInt(ui.active_cons);
        const max = toInt(ui.max_connections);
        if (String(ui.auth) === '0') return { state: 'refused' };
        return { active, max, state: active == null || !max ? 'unknown' : active >= max ? 'full' : 'free' };
    } catch (e) {
        return { state: 'unknown', error: e.message };
    }
}

/** { [sourceId]: { active, max, state: 'free' | 'full' | 'unknown' | 'refused' } } for the user's accounts. */
async function slotsFor(userId, sourceIds) {
    const ids = [...new Set(sourceIds.map(Number).filter(Number.isFinite))].slice(0, 24);
    if (!ids.length) return {};
    const r = await pg.query(`SELECT id, type, url, username, password FROM iptv_sources WHERE user_id = $1 AND id = ANY($2::int[])`, [userId, ids]);
    const out = {};
    const todo = [];
    for (const s of r.rows) {
        const hit = cache.get(s.id);
        if (hit && Date.now() - hit.at < TTL_MS) out[s.id] = hit.slot;
        else if (s.type === 'xtream' && s.username && s.password) todo.push(s);
        else out[s.id] = { state: 'unknown' };
    }
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, async () => {
        while (next < todo.length) {
            const s = todo[next++];
            let p = asking.get(s.id);
            if (!p) { p = ask(s).finally(() => asking.delete(s.id)); asking.set(s.id, p); }
            const slot = await p;
            cache.set(s.id, { at: Date.now(), slot });
            out[s.id] = slot;
        }
    }));
    return out;
}

module.exports = { slotsFor, _cache: cache };
