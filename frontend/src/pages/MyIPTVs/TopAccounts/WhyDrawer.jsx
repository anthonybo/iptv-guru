import React, { useEffect, useMemo, useRef } from 'react';
import { CopyIcon } from './copy';
import Hint from './Hint';
import useTheme from './useTheme';
import { THEMES, themeById } from './themes';
import { makeGrader } from './themes/grades';
import { Mark, TEXT } from './themes/parts';

const LEFT_OUT = [['expired', 'expired'], ['noVideo', 'no video on the last test'], ['serverFailing', 'on a server that failed a newer test'], ['inactive', 'not active at the provider'], ['disabled', 'disabled']];

export default function WhyDrawer({ data, n, onN, onClose, onJump, onView, onMore, copied, onCopyOne, onCopyAll }) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const [themeId, setTheme] = useTheme();
  const theme = themeById(themeId);
  const grade = useMemo(() => makeGrader(data.top), [data.top]);
  const ctx = { onJump, onView, onCopyOne, copied, grade, index: (a) => data.top.indexOf(a) };
  const Theme = theme.Component;

  const leftOut = LEFT_OUT.filter(([k]) => data.leftOut?.[k]).map(([k, say]) => `${data.leftOut[k]} ${say}`);

  return (
    <div className="fixed inset-0 z-[60]">
      <div className="absolute inset-0 bg-slate-950/50 animate-[scrimIn_160ms_ease-out]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Top ${data.top.length} accounts`}
        className={`absolute inset-y-0 right-0 flex w-full ${theme.wide ? 'max-w-[680px]' : 'max-w-[460px]'} flex-col border-l border-slate-700/80 bg-[#0b1222] shadow-[-30px_0_60px_rgba(0,0,0,0.5)] animate-[drawerIn_220ms_cubic-bezier(.2,.8,.2,1)]`}
      >
        <header className="flex items-center gap-2 max-sm:gap-1 whitespace-nowrap border-b border-slate-800 px-[18px] max-sm:px-2.5 py-2.5">
          <h3 className="shrink-0 text-[15px] font-extrabold text-slate-100">Top {data.top.length} accounts</h3>
          <Hint
            className="shrink-0"
            text="The best account on each server that played in a stream test this week, scored out of 100. Hover any reading under an account to see what it means; the bar shows what each one added."
          >
            <span aria-label="How these are picked" className="grid h-5 w-5 place-items-center rounded-full border border-slate-600 font-mono text-[10px] font-bold text-slate-400 hover:border-slate-400 hover:text-slate-100">?</span>
          </Hint>
          <span className="flex-1" />
          {onCopyAll && (
            <button
              type="button"
              onClick={onCopyAll}
              title={`Copy the login info of all ${data.top.length}`}
              className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${copied === 'all' ? 'bg-emerald-500/10 text-emerald-300' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'}`}
            >
              <CopyIcon done={copied === 'all'} />
              {copied === 'all' ? 'Copied' : 'Copy all'}
            </button>
          )}
          <div className="inline-flex shrink-0 overflow-hidden rounded-md border border-slate-700" role="group" aria-label="How many">
            {[5, 10].map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={n === v}
                onClick={() => onN(v)}
                className={`h-7 px-2.5 font-mono text-[10px] font-bold ${n === v ? 'bg-cyan-400/10 text-cyan-200' : 'text-slate-500 hover:text-slate-300'}`}
              >{v}</button>
            ))}
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
          </button>
        </header>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-800 px-[18px] py-2.5">
          <label className="flex items-center gap-2 text-[13px] font-semibold text-slate-300">
            Theme
            <select
              value={theme.id}
              onChange={(e) => setTheme(e.target.value)}
              className="h-8 rounded-md border border-slate-600 bg-slate-900 px-2 text-[13px] font-semibold text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
            >
              {THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-slate-400">{theme.blurb}</span>
          {theme.id !== 'classic' && (
            <ul className="flex w-full flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-300" aria-label="Colour key">
              {[['best', 'Best in list'], ['good', 'Good'], ['ok', 'So-so'], ['weak', 'Weak'], ['unk', 'Not reported']].map(([g, l]) => (
                <li key={g} className="flex items-center gap-1.5"><span className={TEXT[g]}><Mark grade={g} className="h-3 w-3" /></span>{l}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex-1 overflow-y-auto pb-6">
          <Theme accounts={data.top} weights={data.weights} ctx={ctx} />

          {onMore && data.ranked > data.top.length && (
            <button
              type="button"
              onClick={onMore}
              className="mx-[18px] mt-3 flex h-9 w-[calc(100%-36px)] items-center justify-center rounded-lg border border-slate-700 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-slate-300 hover:border-slate-600 hover:bg-slate-800/60 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
            >Show 5 more</button>
          )}
          <div className="space-y-3 px-[18px] pt-4 text-xs leading-relaxed text-slate-400">
            <p>
              Only accounts that played in a stream test this week are listed. Accounts that could rank are tested
              automatically, and ones that fail stay out. {data.ranked} qualify now. Points available: plays 30, picture 15, start 10, connections 15,
              time left 15, USA 10, location 5.
              {leftOut.length > 0 && <> Left out: {leftOut.join(', ')}.</>}
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
