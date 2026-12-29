/** xmltv.php: the list's guide, for every channel in it. */
const zlib = require('zlib');
const { ofList } = require('../../services/tvLists/channels');
const { programsFor, HOUR } = require('../../services/tvLists/programs');
const { guideIdOf, xml } = require('./shape');

const time = (d) => `${new Date(d).toISOString().replace(/\D/g, '').slice(0, 14)} +0000`;

module.exports = async function xmltv(req, res) {
  const channels = await ofList(req.tvList);
  const now = Date.now();
  const programs = await programsFor(channels, now - 3 * HOUR, now + 72 * HOUR);
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv generator-info-name="IPTV Guru">'];
  for (const c of channels) {
    out.push(`<channel id="${guideIdOf(c)}"><display-name>${xml(c.name)}</display-name>${c.logo ? `<icon src="${xml(c.logo)}"/>` : ''}</channel>`);
  }
  for (const c of channels) {
    for (const p of programs.get(c.id)) {
      out.push(`<programme start="${time(p.start)}" stop="${time(p.stop)}" channel="${guideIdOf(c)}"><title>${xml(p.title)}</title>${
        p.sub_title ? `<sub-title>${xml(p.sub_title)}</sub-title>` : ''}${p.description ? `<desc>${xml(p.description)}</desc>` : ''}${
        (p.categories || []).map((g) => `<category>${xml(g)}</category>`).join('')}${p.icon ? `<icon src="${xml(p.icon)}"/>` : ''}</programme>`);
    }
  }
  out.push('</tv>');
  res.type('application/xml');
  const body = Buffer.from(out.join('\n'));
  if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return res.send(body);
  return zlib.gzip(body, (err, small) => (err ? res.send(body) : res.set('Content-Encoding', 'gzip').send(small)));
};
