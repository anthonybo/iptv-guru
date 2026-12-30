/** How the EPG page says its numbers. */
export const count = (n) => (n == null ? '–' : n.toLocaleString('en-US'));
export const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1)} MB` : b ? `${Math.max(1, Math.round(b / 1024))} KB` : '–');
export const channels = (n) => `${count(n)} channel${n === 1 ? '' : 's'}`;

export function ago(t, now = Date.now()) {
  if (!t) return 'never';
  const min = Math.round((now - new Date(t)) / 6e4);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

export function until(t, now = Date.now()) {
  if (!t) return 'No listings yet';
  const d = new Date(t);
  if (d < now) return 'Its listings have run out';
  return `Listings until ${d - now < 6 * 864e5 ? d.toLocaleDateString('en-US', { weekday: 'long' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** The next seven days, and which of them the listings reach past the middle of. */
export function week(t, now = Date.now()) {
  const days = t ? (new Date(t) - now) / 864e5 : 0;
  return Array.from({ length: 7 }, (_, i) => ({ day: 'SMTWTFS'[new Date(now + i * 864e5).getDay()], covered: days > i + 0.3 }));
}

const HOSTS = { 'epgshare01.online': 'EPG Share', 'raw.githubusercontent.com': 'GitHub', 'iptv-epg.org': 'IPTV-EPG.org', 'www.open-epg.com': 'Open-EPG' };
export function from(url) { try { const { host } = new URL(url); return HOSTS[host] || host; } catch { return url; } }

/** What the sync now running is doing, with the name the page uses; and whether it is about this guide. */
export function doing(run, guides) {
  if (!run) return null;
  const step = run.step || 'Starting';
  const about = guides.filter((g) => step.endsWith(` ${g.name}`) || step.endsWith(`(${g.name})`)).sort((a, b) => b.name.length - a.name.length)[0];
  return { id: about?.id || null, text: about ? step.replace(about.name, about.title) : step, done: run.progress || 0 };
}

/** This guide's last updates, newest first. Checks that found nothing new are left out. */
export const history = (runs, guide) => (runs || []).flatMap((r) => (r.sources || []).filter((s) => s.name === guide.name && s.status !== 'unchanged')
  .map((s) => ({ at: r.finished_at || r.started_at, ok: s.status === 'loaded', text: s.status === 'loaded' ? `${count(s.programs)} listings loaded in ${s.seconds} s` : s.error || 'Failed' }))).slice(0, 5);
