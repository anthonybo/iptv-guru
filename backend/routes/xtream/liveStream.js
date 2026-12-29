/** /live/<user>/<password>/<channel>.ts, and the same without /live or the ending, as some apps ask. */
const { feedsFor, freeFirst } = require('../../services/tvLists/feeds');
const { play } = require('../../services/tvLists/play');

module.exports = async function liveStream(req, res) {
  const found = await feedsFor(req.tvList, req.params.id);
  if (!found) return res.status(404).json({ error: 'That channel is not in this list' });
  if (req.method === 'HEAD') return res.type('video/mp2t').end(); // a look, not a viewer: opens no feed
  return play({ ...found, feeds: await freeFirst(req.tvList.user_id, found.feeds) }, res);
};
