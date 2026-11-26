const dns = require('dns').promises;

/**
 * Hosts that don't resolve (NXDOMAIN). A lookup that fails any other way, or
 * takes over 4 s, keeps the host, so a DNS hiccup never drops a working
 * account. Used by the guide links (workers/guideLinks.js) and the source
 * refresh job, which retried dead hosts' accounts on every run.
 */
async function deadHosts(list) {
  const dead = new Set();
  await Promise.all(list.map(async (h) => {
    if (!h || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return;
    try {
      await Promise.race([dns.lookup(h), new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), 4000))]);
    } catch (e) {
      if (e.code === 'ENOTFOUND') dead.add(h);
    }
  }));
  return dead;
}

module.exports = { deadHosts };
