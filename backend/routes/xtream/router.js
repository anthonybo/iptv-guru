/**
 * What a TV app asks an Xtream server for. `data` is where the answers come from: the database here
 * (routes/xtream.js), or a copy of the lists on a small computer (listServer/).
 *   byLogin(username, password) -> list or null    ofList(list) -> its channels in order
 *   programsFor(channels, from, to) -> Map of channel id to programs    live(req, res)    log
 */
const express = require('express');
const playerApiOf = require('./playerApi');
const playlistOf = require('./playlist');
const xmltvOf = require('./xmltv');

module.exports = function xtreamRouter(data) {
  const { byLogin, live, log } = data;
  const router = express.Router();

  const signedIn = (work) => async (req, res) => {
    try {
      const { username, password } = req.params.username ? req.params : req.query;
      req.tvList = await byLogin(username, password);
      if (!req.tvList) {
        log.warn(`[tv] wrong login on ${req.route.path}`);
        // Apps read `auth`, not the status, to say "wrong password".
        return req.path.endsWith('player_api.php') ? res.json({ user_info: { auth: 0 } }) : res.status(403).send('Wrong username or password');
      }
      return await work(req, res);
    } catch (err) {
      log.error(`[tv] ${req.route.path}: ${err.message}`);
      if (!res.headersSent) return res.status(500).json({ error: 'Something went wrong' });
      return res.end();
    }
  };

  const playerApi = signedIn(playerApiOf(data));
  router.get('/player_api.php', playerApi);
  router.post('/player_api.php', express.urlencoded({ extended: false }), (req, res) => { Object.assign(req.query, req.body); return playerApi(req, res); });
  router.get('/get.php', signedIn(playlistOf(data)));
  router.get('/xmltv.php', signedIn(xmltvOf(data)));
  const liveStream = signedIn(live);
  router.get('/live/:username/:password/:id(\\d+).:ext?', liveStream);
  router.get('/:username/:password/:id(\\d+).:ext?', (req, res, next) => (['api', 'stream'].includes(req.params.username) ? next() : liveStream(req, res)));
  return router;
};
