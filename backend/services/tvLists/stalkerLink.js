/** A MAC portal's play address works once: ask the portal for a fresh one. Others are used as they are. */
const fetch = require('node-fetch');

const STB_AGENT = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';
const cookieFor = (mac) => `mac=${mac || '00:1A:79:00:00:00'}; stb_lang=en; timezone=America/New_York`;

async function playableUrl(feed, { signal } = {}) {
  const url = feed.stream_url;
  if (!url.includes('portal.php') || !url.includes('action=create_link')) return url;
  const res = await fetch(url, {
    headers: { 'User-Agent': STB_AGENT, 'X-User-Agent': 'Model: MAG250; Link: WiFi', Cookie: cookieFor(feed.source_mac) },
    timeout: 6000, signal
  });
  if (!res.ok) throw new Error(`portal answered ${res.status}`);
  const cmd = (await res.json())?.js?.cmd || '';
  let link = (/ffmpeg\s+(.+)/.exec(cmd) || [])[1];
  if (!link) throw new Error('portal gave no address');
  // Some portals leave the channel out of the fresh address; the stored one names it.
  const asked = /stream=([^&]+)/.exec(decodeURIComponent((/cmd=([^&]+)/.exec(url) || [])[1] || ''))?.[1];
  if (asked) link = link.replace(/stream=(&|$)/, (_, end) => `stream=${asked}${end}`);
  const { protocol, host } = new URL(url);
  return link.replace(/http:\/\/localhost/g, `${protocol}//${host}`);
}

module.exports = { playableUrl, STB_AGENT, cookieFor };
