/** Names shared by the three things a TV app downloads, so its channels and its guide always link up. */

/** Its own per channel: two channels can share one guide, and a placeholder has none. */
const guideIdOf = (channel) => `guru.${channel.id}`;

/** Category name to id, in the order the list first uses them. */
const categoriesOf = (channels) => {
  const ids = new Map();
  for (const c of channels) if (!ids.has(c.category)) ids.set(c.category, String(ids.size + 1));
  return ids;
};

const xml = (s) => String(s ?? '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

module.exports = { guideIdOf, categoriesOf, xml };
