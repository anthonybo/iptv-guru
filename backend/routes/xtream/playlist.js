/** get.php: the list as M3U. Built when asked, for the address it was asked on, so it never goes stale. */
const { ofList } = require('../../services/tvLists/channels');
const { guideIdOf } = require('./shape');

const attr = (s) => String(s || '').replace(/["\r\n]/g, ' ').trim();

module.exports = async function playlist(req, res) {
  const list = req.tvList;
  const base = `${req.protocol}://${req.get('host')}`;
  const login = `${encodeURIComponent(list.username)}/${encodeURIComponent(list.password)}`;
  const guide = `${base}/xmltv.php?username=${encodeURIComponent(list.username)}&password=${encodeURIComponent(list.password)}`;
  const lines = [`#EXTM3U url-tvg="${guide}" x-tvg-url="${guide}"`];
  for (const c of await ofList(list)) {
    lines.push(`#EXTINF:-1 tvg-id="${guideIdOf(c)}" tvg-chno="${c.number}" tvg-name="${attr(c.name)}" tvg-logo="${attr(c.logo)}" group-title="${attr(c.category)}",${attr(c.name)}`);
    lines.push(`${base}/live/${login}/${c.id}.ts`);
  }
  res.type('application/x-mpegurl').set('Content-Disposition', 'attachment; filename="playlist.m3u"').send(`${lines.join('\n')}\n`);
};
