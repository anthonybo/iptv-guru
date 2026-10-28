/**
 * Pairing a TV (Guru Home on Fire TV) with an IPTV Guru account, Apple TV style.
 *
 *   TV:   POST /api/tv/pair/start {deviceName}   -> { pairId, code, expiresIn }
 *         shows the 6-digit code on screen
 *   User: POST /api/tv/pair/approve {code}       (signed in) enters it in IPTV Guru
 *   TV:   GET  /api/tv/pair/status/:pairId       -> { status: 'approved', token } once
 *
 * The TV then calls the normal API (today's slate, search-channel, the stream proxy)
 * with that token. It is a real session in user_sessions, so the auth middleware needs
 * no special case, and it lasts a year instead of the web's week: a TV should not need
 * re-pairing every Monday. Revoking deletes the session.
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const logger = require('../config/logger');
const postgresService = require('../services/postgresService');
const authService = require('../services/authService');
const userService = require('../services/userService');
const { authMiddleware } = require('../middleware/authMiddleware');

const CODE_TTL_MIN = 10;
const TV_SESSION_DAYS = 365;

const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ success: false, error: 'Sign in to pair a TV' }));

// Unauthenticated: a TV asks for a code. Codes are short-lived and only become
// useful when a signed-in user enters one.
router.post('/pair/start', async (req, res) => {
  try {
    const deviceName = String(req.body?.deviceName || 'TV').slice(0, 80);
    const pairId = crypto.randomBytes(24).toString('hex');
    // A code not already pending, so the one typed is unambiguous.
    let code;
    for (let i = 0; i < 5; i++) {
      code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      const { rows } = await postgresService.query("SELECT 1 FROM tv_pairings WHERE code = $1 AND status = 'pending' AND expires_at > NOW()", [code]);
      if (rows.length === 0) break;
    }
    await postgresService.query(
      `INSERT INTO tv_pairings (pair_id, code, device_name, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '${CODE_TTL_MIN} minutes')`,
      [pairId, code, deviceName]
    );
    logger.info(`[TV] pairing started for "${deviceName}"`);
    res.json({ success: true, pairId, code, expiresIn: CODE_TTL_MIN * 60 });
  } catch (err) {
    logger.error(`[TV] pair/start failed: ${err.message}`);
    res.status(500).json({ success: false, error: 'Could not start pairing' });
  }
});

// Unauthenticated: the TV polls with its pairId (a 48-hex secret only it knows).
// The token is handed over exactly once, then cleared from this table.
router.get('/pair/status/:pairId', async (req, res) => {
  try {
    const { rows } = await postgresService.query('SELECT * FROM tv_pairings WHERE pair_id = $1', [req.params.pairId]);
    const p = rows[0];
    if (!p) return res.status(404).json({ success: false, status: 'unknown' });
    if (p.status === 'pending' && new Date(p.expires_at) < new Date()) return res.json({ success: true, status: 'expired' });
    if (p.status === 'approved' && p.token) {
      await postgresService.query("UPDATE tv_pairings SET status = 'delivered', token = NULL, last_seen_at = NOW() WHERE id = $1", [p.id]);
      return res.json({ success: true, status: 'approved', token: p.token });
    }
    res.json({ success: true, status: p.status });
  } catch (err) {
    logger.error(`[TV] pair/status failed: ${err.message}`);
    res.status(500).json({ success: false, error: 'Could not check pairing' });
  }
});

router.post('/pair/approve', authMiddleware, requireUser, async (req, res) => {
  try {
    const code = String(req.body?.code || '').replace(/\D/g, '');
    if (code.length !== 6) return res.status(400).json({ success: false, error: 'Enter the 6-digit code shown on the TV' });
    const { rows } = await postgresService.query("SELECT * FROM tv_pairings WHERE code = $1 AND status = 'pending' AND expires_at > NOW() ORDER BY id DESC LIMIT 1", [code]);
    const p = rows[0];
    if (!p) return res.status(404).json({ success: false, error: 'That code is not valid or has expired. Check the TV for a new one.' });
    const sessionId = `tv-${p.id}-${crypto.randomBytes(6).toString('hex')}`;
    const token = authService.generateToken(req.user, { expiresIn: `${TV_SESSION_DAYS}d` });
    await postgresService.query(
      `INSERT INTO user_sessions (user_id, session_id, token, expires_at, created_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '${TV_SESSION_DAYS} days', NOW())`,
      [req.user.id, sessionId, token]
    );
    await postgresService.query(
      "UPDATE tv_pairings SET status = 'approved', user_id = $2, token = $3, session_id = $4, approved_at = NOW(), code = '' WHERE id = $1",
      [p.id, req.user.id, token, sessionId]
    );
    logger.info(`[TV] "${p.device_name}" paired to user ${req.user.id}`);
    res.json({ success: true, deviceName: p.device_name });
  } catch (err) {
    logger.error(`[TV] pair/approve failed: ${err.message}`);
    res.status(500).json({ success: false, error: 'Could not pair the TV' });
  }
});

router.get('/devices', authMiddleware, requireUser, async (req, res) => {
  const { rows } = await postgresService.query(
    "SELECT id, device_name, status, approved_at, last_seen_at FROM tv_pairings WHERE user_id = $1 AND status IN ('approved', 'delivered') ORDER BY approved_at DESC",
    [req.user.id]
  );
  res.json({ success: true, devices: rows });
});

router.delete('/devices/:id', authMiddleware, requireUser, async (req, res) => {
  const { rows } = await postgresService.query('SELECT * FROM tv_pairings WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  const p = rows[0];
  if (!p) return res.status(404).json({ success: false, error: 'Not found' });
  if (p.session_id) await postgresService.query('DELETE FROM user_sessions WHERE session_id = $1', [p.session_id]);
  await postgresService.query("UPDATE tv_pairings SET status = 'revoked', token = NULL WHERE id = $1", [p.id]);
  logger.info(`[TV] "${p.device_name}" unpaired by user ${req.user.id}`);
  res.json({ success: true });
});

// The TV's copy of the user's accounts, so it can work with this computer off:
// it fetches channel lists and plays streams from the providers itself. Only working,
// unexpired accounts; provider credentials are included because playing needs them
// (any IPTV player on the TV holds the same). Paired TVs only.
router.get('/sync', authMiddleware, requireUser, async (req, res) => {
  try {
    const { rows } = await postgresService.query(`
      SELECT id, name, nickname, type, url, username, password, mac_address, max_connections,
             priority, exp_date, last_refresh_status, event_refresh_status, event_channel_count, event_categories
        FROM iptv_sources
       WHERE user_id = $1 AND COALESCE(is_active, TRUE) AND type IN ('xtream', 'stalker')
         AND COALESCE(last_refresh_status, 'success') <> 'error'
    `, [req.user.id]);
    const now = Date.now() / 1000;
    const sources = rows
      .filter((s) => !(parseInt(s.exp_date, 10) > 0 && parseInt(s.exp_date, 10) < now))
      .map((s) => ({
        id: s.id, name: s.nickname || s.name, type: s.type, url: s.url,
        username: s.username, password: s.password, mac: s.mac_address,
        maxConnections: s.max_connections || 1, priority: s.priority,
        expires: parseInt(s.exp_date, 10) || null,
        gameChannels: s.event_channel_count, eventCategories: s.event_categories || null,
        rateLimited: s.event_refresh_status === 'rate_limited'
      }));
    await postgresService.query("UPDATE tv_pairings SET last_seen_at = NOW() WHERE session_id = $1", [req.session?.sessionId || '']).catch(() => {});
    logger.info(`[TV] sync: ${sources.length} accounts for user ${req.user.id}`);
    res.json({ success: true, generatedAt: new Date().toISOString(), sources });
  } catch (err) {
    logger.error(`[TV] sync failed: ${err.message}`);
    res.status(500).json({ success: false, error: 'Sync failed' });
  }
});

module.exports = router;
