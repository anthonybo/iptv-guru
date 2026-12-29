/**
 * The user's lists as TV apps read them (Xtream codes). Mounted at the root, where those apps look,
 * and at /api/xtream for addresses handed out before. The login is the list's own, in the address.
 */
const express = require('express');
const logger = require('../config/logger');
const { byLogin } = require('../services/tvLists/lists');

const router = express.Router();

const signedIn = (work) => async (req, res) => {
  try {
    const { username, password } = req.params.username ? req.params : req.query;
    req.tvList = await byLogin(username, password);
    if (!req.tvList) {
      logger.warn(`[tv] wrong login on ${req.route.path}`);
      // Apps read `auth`, not the status, to say "wrong password".
      return req.path.endsWith('player_api.php') ? res.json({ user_info: { auth: 0 } }) : res.status(403).send('Wrong username or password');
    }
    return await work(req, res);
  } catch (err) {
    logger.error(`[tv] ${req.route.path}: ${err.message}`);
    if (!res.headersSent) return res.status(500).json({ error: 'Something went wrong' });
    return res.end();
  }
};

const playerApi = signedIn(require('./xtream/playerApi'));
router.get('/player_api.php', playerApi);
router.post('/player_api.php', express.urlencoded({ extended: false }), (req, res) => { Object.assign(req.query, req.body); return playerApi(req, res); });
router.get('/get.php', signedIn(require('./xtream/playlist')));
router.get('/xmltv.php', signedIn(require('./xtream/xmltv')));
const liveStream = signedIn(require('./xtream/liveStream'));
router.get('/live/:username/:password/:id(\\d+).:ext?', liveStream);
router.get('/:username/:password/:id(\\d+).:ext?', (req, res, next) => (['api', 'stream'].includes(req.params.username) ? next() : liveStream(req, res)));

module.exports = router;
