/** What a channel without listings shows: its own name, in 3-hour blocks, so no row in a TV's guide is blank. */
const HOUR = 3600e3;
const BLOCK = 3 * HOUR;

function placeholder(channel, from, to) {
  const out = [];
  for (let t = Math.floor(from / BLOCK) * BLOCK; t < to; t += BLOCK) {
    out.push({ title: channel.name, description: '', categories: [], start: new Date(t), stop: new Date(t + BLOCK), placeholder: true });
  }
  return out;
}

module.exports = { placeholder, HOUR };
