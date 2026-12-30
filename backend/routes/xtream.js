/**
 * The user's lists as TV apps read them (Xtream codes). Mounted at the root, where those apps look,
 * and at /api/xtream for addresses handed out before. The login is the list's own, in the address.
 */
const { byLogin } = require('../services/tvLists/lists');
const { ofList } = require('../services/tvLists/channels');
const { programsFor } = require('../services/tvLists/programs');

module.exports = require('./xtream/router')({
  byLogin, ofList, programsFor, live: require('./xtream/liveStream'), log: require('../config/logger')
});
