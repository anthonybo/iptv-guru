import React from 'react';
import { hostOf, HEALTH_THEME } from './sourceRanking';

/**
 * SourceHealthNotice — says why a stream is unlikely to play *before* the
 * user hits Play. Previously the only signal was the <video> element's own
 * "Source not supported" after the request had already failed, which reads
 * as a bug in the app rather than a dead subscription upstream.
 *
 * Shown only when the active account is expired / throttled / failing /
 * unstable. When a healthier account carries the same title, the notice
 * doubles as the one-click fix.
 */
const SourceHealthNotice = ({ health, alternate, onUseAlternate }) => {
  const theme = HEALTH_THEME[health?.status];
  if (!theme || !health?.label) return null;
  const dead = theme.tone === 'bad';
  const altHost = alternate
    ? (alternate.source_nickname || hostOf(alternate.source_name) || 'another account')
    : null;

  return (
    <div
      role="status"
      className={`mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2.5 py-2 ring-1 ${theme.bg} ${theme.ring}`}
    >
      <span className={`font-mono text-[9px] uppercase tracking-[0.16em] ${theme.text}`}>
        {dead ? 'Will not play' : 'May not play'}
      </span>
      <span className="text-slate-700">·</span>
      <span className="flex-1 min-w-[12rem] text-[11.5px] leading-snug text-slate-300">
        {health.reason || 'This account is not in a healthy state.'}
      </span>
      {altHost && (
        <button
          type="button"
          onClick={onUseAlternate}
          className="flex-shrink-0 rounded px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-200 bg-slate-800/80 ring-1 ring-slate-700 hover:bg-slate-700 hover:text-white transition"
        >
          Use {altHost}
        </button>
      )}
    </div>
  );
};

export default SourceHealthNotice;
