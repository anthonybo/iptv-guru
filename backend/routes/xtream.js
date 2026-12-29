// routes/xtream.js
/**
 * Xtream Routes - handles Xtream API compatibility
 * Implements XTREAM API for generated credentials stored in database
 */
const express = require('express');
const router = express.Router();
const playerApi = require('./xtream/playerApi');
const playlist = require('./xtream/playlist');
const xmltv = require('./xtream/xmltv');
const liveStream = require('./xtream/liveStream');
const channelStream = require('./xtream/channelStream');

// The clients are external players: no sign-in token, each handler checks the username and password itself.
router.get('/player_api.php', playerApi);
router.get('/get.php', playlist);
router.get('/xmltv.php', xmltv);
router.get('/live/:username/:password/:streamFile', liveStream);
router.get('/stream/:channelId', channelStream);

module.exports = router;
