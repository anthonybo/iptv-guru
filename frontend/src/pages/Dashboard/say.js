/** The dashboard's words and small sums. */
import { size } from '../Storage/measure';

export { size };
export const DAY = 864e5;
export const HOUR = 36e5;
export const STATES = [['good', 'Working'], ['part', 'Some channels fail'], ['bad', 'Failed its test'], ['over', 'Expired'], ['none', 'Not tested']];
export const nameOf = (state) => STATES.find(([id]) => id === state)[1];
export const num = (n) => Math.round(n).toLocaleString();
export const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : num(n));
export const some = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const day = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
export function ago(t, now) {
  const s = Math.max(0, now - t) / 1000;
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return some(Math.round(s / 3600), 'hour') + ' ago';
  return some(Math.round(s / 86400), 'day') + ' ago';
}
export function lasted(s) {
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : some(Math.floor(m / 1440), 'day');
}

export const usable = ({ accounts: { states } }) => states.good + states.part;
export const split = (games) => ({ live: (games || []).filter((g) => g.live), next: (games || []).filter((g) => !g.live && !g.over && g.at > Date.now() - HOUR) });
export function inShort(data) {
  const { live, next } = split(data.games);
  const games = !data.games ? '' : live.length ? ` ${some(live.length, 'game is', 'games are')} on now, ${next.length} more to come.` : next.length ? ` ${some(next.length, 'game')} to come, the first at ${clock(next[0].at)}.` : ' No games today.';
  return `${num(usable(data))} of ${some(data.accounts.total, 'account')} ${data.accounts.total === 1 ? 'is' : 'are'} working.${games}`;
}

/** What asks for a hand, most pressing first: [{ id, state, title, more, go }]. go is a list to open here, or a page. */
export function needs({ accounts: a, guide, storage }) {
  const out = [];
  const add = (id, state, title, more, go) => out.push({ id, state, title, more, go });
  if (a.soon) add('soon', 'part', `${some(a.soon, 'account expires', 'accounts expire')} this week`, `First: ${a.first.name}, ${day(a.first.ends)}`, { list: 'soon' });
  if (a.states.over) add('over', 'bad', `${some(a.states.over, 'account has', 'accounts have')} expired`, 'Their channels are cleared 14 days after they end', { list: 'over' });
  if (a.states.bad) add('bad', 'bad', `${some(a.states.bad, 'account')} failed the last test`, 'None of the channels tried would play', { list: 'bad' });
  if (a.refused) add('refused', 'part', `${some(a.refused, 'account')} couldn’t be updated`, 'Their channel lists are from an earlier update', { list: 'refused' });
  const failed = guide?.guides.filter((g) => g.failed) || [];
  if (failed.length) add('guide', 'part', `${some(failed.length, 'TV guide')} couldn’t be updated`, failed.slice(0, 2).map((g) => g.name).join(', '), { page: 'epg' });
  if (storage && storage.free < storage.disk.bytes * 0.1) add('disk', storage.free < 1e10 ? 'bad' : 'part', `${size(storage.free)} free on this computer`, storage.leftovers > 5e7 ? `${size(storage.leftovers)} of leftovers can be cleaned up` : `IPTV Guru uses ${size(storage.bytes)}`, { page: 'storage' });
  return out;
}

/** Up to three games to show large: those on now, then the ones on the biggest channels. */
export function top(games, n = 3) {
  const { live, next } = split(games);
  const weight = (g) => (g.home.logo && g.away.logo ? 2 : 0) + (g.on ? 1 : 0) + (/^(NFL|NBA|NHL|MLB|NCAAF|Premier League|UEFA Champions League)$/.test(g.league) ? 2 : 0);
  return [...live.sort((a, b) => weight(b) - weight(a)), ...[...next].sort((a, b) => weight(b) - weight(a) || a.at - b.at)].slice(0, n);
}

const PAGES = { myiptvs: 'My IPTVs', epg: 'EPG', channels: 'Channels', guide: 'Guide', liveevents: 'Live Events', player: 'Player', multiview: 'Multi-View', movies: 'Movies', series: 'TV Shows', dashboard: 'Dashboard', tvlists: 'TV Lists', storage: 'Storage' };
export const pageName = (id) => PAGES[id] || id;
export const JOBS = { guide: 'Updating the TV guide', accounts: 'Updating accounts' };
export const KINDS = { movie: 'Movie', episode: 'TV show', xtream_api: 'On a TV' };
