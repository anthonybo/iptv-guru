import React from 'react';
import Icon from './icons';

const TONE = {
  works: 'bg-[#46d369]',
  fails: 'bg-rose-500/70',
  untested: 'bg-white/25',
};
export const stateOf = (playState) => (playState === 'works' ? 'works' : playState === 'fails' ? 'fails' : 'untested');
const STATE_TEXT = { works: 'Passed a stream test', fails: 'Failed its stream test', untested: 'Not tested yet' };

/** The squares at the top of the player: one per copy, the one playing outlined. */
export function CopySquares({ copies }) {
  const working = copies.filter((c) => c.state === 'works').length;
  return (
    <span className="hidden items-center gap-1 text-[13px] text-white/60 sm:flex" title="Copies of this, on your accounts">
      {copies.slice(0, 10).map((c) => (
        <i key={c.id} className={`h-[9px] w-[9px] rounded-[2px] ${TONE[c.state]} ${c.current ? 'outline outline-2 outline-offset-1 outline-white' : ''}`} />
      ))}
      {copies.length > 10 && <span className="ml-0.5">+{copies.length - 10}</span>}
      <span className="ml-1.5">{working === 1 ? '1 working copy' : `${working} working copies`}</span>
    </span>
  );
}

/**
 * The side panel: every copy (switch by hand), quality, VLC, and this season's
 * episodes. Opened from the layers button.
 */
export default function CopiesPanel({ open, onClose, heading, copies, onPickCopy, quality, onVlc, episodes }) {
  return (
    <aside
      aria-label="Copies and episodes"
      aria-hidden={!open}
      className={`absolute inset-y-0 right-0 z-[8] w-[min(400px,88vw)] overflow-y-auto bg-[#0e0e10]/[.97] p-5 shadow-[-12px_0_40px_rgba(0,0,0,.5)] transition-transform duration-[450ms] ease-[cubic-bezier(.16,1,.3,1)] ${open ? 'translate-x-0' : 'pointer-events-none translate-x-full'}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[16px] font-bold">{heading}</h2>
        <button type="button" onClick={onClose} tabIndex={open ? 0 : -1} className="grid h-10 w-10 place-items-center rounded-full hover:bg-white/10" aria-label="Close panel">
          <Icon name="close" className="h-5 w-5" />
        </button>
      </div>
      <ul className="space-y-1">
        {copies.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              disabled={c.current}
              onClick={() => onPickCopy(c.id)}
              className={`grid w-full grid-cols-[10px_1fr_auto] items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] transition ${c.current ? 'bg-white/[.08]' : 'hover:bg-white/[.05]'}`}
            >
              <i className={`h-2.5 w-2.5 rounded-full ${TONE[c.state]}`} />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{c.name}</span>
                <span className="block text-[12.5px] text-white/55">{[c.stale ? 'Not tested recently' : STATE_TEXT[c.state], c.detail].filter(Boolean).join(' · ')}</span>
              </span>
              {c.current ? <span className="flex items-center gap-1 text-[12.5px] text-white/70"><Icon name="check" className="h-4 w-4" />Playing</span> : <span className="text-[12.5px] font-semibold text-white/60">Switch</span>}
            </button>
          </li>
        ))}
      </ul>

      {(quality || onVlc) && (
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-white/10 pt-4">
          {quality}
          {onVlc && (
            <button type="button" tabIndex={open ? 0 : -1} onClick={onVlc} className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-[13.5px] font-semibold text-white/75 ring-1 ring-white/15 hover:bg-white/10 hover:text-white">
              <Icon name="external" className="h-4 w-4" />Open in VLC
            </button>
          )}
        </div>
      )}

      {episodes?.items?.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-[16px] font-bold">{episodes.heading}</h2>
          <ul className="space-y-1">
            {episodes.items.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  tabIndex={open ? 0 : -1}
                  onClick={e.onPlay}
                  disabled={e.current}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[14px] transition ${e.current ? 'bg-white/[.08]' : 'hover:bg-white/[.05]'}`}
                >
                  <span className="w-6 flex-none text-right tabular-nums text-white/45">{e.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{e.title}</span>
                    <span className="block text-[12.5px] text-white/55">{e.current ? 'Playing' : e.sub}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}
