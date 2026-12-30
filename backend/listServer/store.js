/**
 * What the list server keeps on disk:
 *   lists.json  the lists, their channels' feeds and the accounts' logins, sent by the main app
 *   guide.json  listings, downloaded here (guide.js)
 *   taken.json  written once lists.json has been read
 *   seen.json   which feeds played when last tried (health.js)
 * Written whole to a temporary name first, so a power cut leaves the old file, not half of one.
 */
const fs = require('fs');
const path = require('path');

function read(file, empty) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`${path.basename(file)} can't be read (${err.message}); starting without it`);
    return empty;
  }
}

function write(file, data) {
  const next = `${file}.new`;
  fs.writeFileSync(next, JSON.stringify(data), { mode: 0o600 }); // it holds logins
  fs.renameSync(next, file);
}

function store(dir) {
  const at = (name) => path.join(dir, `${name}.json`);
  const me = {
    lists: [], accounts: {}, guides: [], guide: { programs: {} }, seen: {}, made: null,
    /** Takes in lists.json as it is now. A broken or empty one changes nothing. */
    reload() {
      const sent = read(at('lists'), null);
      if (!Array.isArray(sent?.lists)) return false;
      Object.assign(me, { lists: sent.lists, accounts: sent.accounts || {}, guides: sent.guides || [], made: sent.made });
      return true;
    },
    /** Tells the main app, which waits for it, that TVs get the lists as sent. */
    took: () => write(at('taken'), { made: me.made }),
    save: (name) => write(at(name), me[name]),
    sentAt: () => { try { return fs.statSync(at('lists')).mtimeMs; } catch { return 0; } },
    channels: () => me.lists.flatMap((l) => l.channels)
  };
  me.reload();
  me.guide = read(at('guide'), me.guide);
  me.seen = read(at('seen'), me.seen);
  return me;
}

module.exports = { store };
