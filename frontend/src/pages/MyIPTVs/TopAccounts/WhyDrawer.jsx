import React, { useEffect, useRef } from 'react';
import { SIGNALS, scoreTone, testAgeDays, unknownWhy } from './signals';
import { CopyIcon } from './copy';
import Hint from './Hint';

const LEFT_OUT = [['expired', 'expired'], ['noVideo', 'no video on the last test'], ['serverFailing', 'on a server that failed a newer test'], ['inactive', 'not active at the provider'], ['disabled', 'disabled']];

/** The score as the sum of what each signal added: a piece's width is its share of 100. */
function Breakdown({ account, weights }) {
  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 100;
  return (
    <>
      <div className="mt-3 mb-2 flex h-2.5 overflow-hidden rounded-[3px] bg-slate-800/80" aria-hidden="true">
        {SIGNALS.map((s) => {
          const v = account.signals[s.key];
          if (v == null || !weights[s.key]) return null;
          return <i key={s.key} className="h-full border-r border-slate-900" style={{ width: `${(weights[s.key] * v * 100) / total}%`, background: s.color }} />;
        })}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        {SIGNALS.map((s, i) => {
          const label = s.label(account.readings);
          const unknown = account.signals[s.key] == null || label == null;
          return (
            // Clicking a reading shows its explanation; it doesn't jump to the account.
            <li key={s.key} className="min-w-0" onClick={(e) => e.stopPropagation()}>
              <Hint
                align={i % 2 ? 'end' : 'start'}
                className="block"
                text={<>{s.about(account.readings)} <span className="text-slate-500">Worth up to {weights[s.key]} of the 100 points.</span></>}
              >
                <span className={`flex min-w-0 cursor-help items-center gap-1.5 font-mono text-[11px] ${unknown ? 'text-slate-500' : 'text-slate-300'}`}>
                  <span className="h-2 w-2 shrink-0 rounded-[2px]" style={unknown ? { boxShadow: 'inset 0 0 0 1px #475569' } : { background: s.color }} />
                  <span className="truncate underline decoration-slate-600 decoration-dotted underline-offset-[3px]">{unknown ? s.unknown : label}</span>
                </span>
              </Hint>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Why a score was trimmed: what was never measured, and a test old enough to count less. */
function trimNote(a) {
  const parts = SIGNALS.filter((s) => a.signals[s.key] == null).map((s) => unknownWhy(s.key));
  const age = testAgeDays(a);
  if (age > 14) parts.push(`stream test ${age} days old`);
  return `${[...new Set(parts)].join(', ')} · score trimmed ${100 - a.known}% for it`;
}

export default function WhyDrawer({ data, n, onN, onClose, onJump, onView, onMore, copied, onCopyOne, onCopyAll }) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const leftOut = LEFT_OUT.filter(([k]) => data.leftOut?.[k]).map(([k, say]) => `${data.leftOut[k]} ${say}`);

  return (
    <div className="fixed inset-0 z-[60]">
      <div className="absolute inset-0 bg-slate-950/50 animate-[scrimIn_160ms_ease-out]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Top ${data.top.length} accounts`}
        className="absolute inset-y-0 right-0 flex w-full max-w-[440px] flex-col border-l border-slate-700/80 bg-[#0b1222] shadow-[-30px_0_60px_rgba(0,0,0,0.5)] animate-[drawerIn_220ms_cubic-bezier(.2,.8,.2,1)]"
      >
        <header className="flex items-center gap-2 whitespace-nowrap border-b border-slate-800 px-[18px] py-2.5">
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

        <div className="flex-1 overflow-y-auto pb-6">
          {data.top.map((a, i) => (
            <div
              key={a.id}
              onClick={() => onJump(a.id)}
              className="cursor-pointer border-b border-slate-800 px-[18px] py-3.5 transition-colors hover:bg-cyan-400/[0.04] focus-within:bg-cyan-400/[0.04]"
            >
              <div className="flex items-center gap-3">
                <span className="w-4 font-mono text-[11px] font-bold tabular-nums text-slate-500">{i + 1}</span>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onJump(a.id); }}
                  title="Go to this account"
                  className="min-w-0 flex-1 rounded text-left leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
                >
                  <b className="block truncate font-semibold text-slate-100">{a.host}</b>
                  <span className="block truncate font-mono text-xs text-slate-400">{a.login || '—'}</span>
                </button>
                {onView && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onView(a.id); }}
                    aria-label={`View channels of ${a.login || a.host}`}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-400/10 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
                  >View<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3 w-3" aria-hidden="true"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
                )}
                {onCopyOne && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onCopyOne(a, i); }}
                    aria-label={`Copy login for ${a.login || a.host}`}
                    title={copied === a.id ? 'Copied to clipboard' : 'Copy login info'}
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${copied === a.id ? 'bg-emerald-500/10 text-emerald-300' : 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'}`}
                  >
                    <CopyIcon done={copied === a.id} />
                  </button>
                )}
                <span className={`font-mono text-xl font-extrabold tabular-nums tracking-tight ${scoreTone(a.score)}`}>
                  {a.score}<small className="ml-0.5 text-[9.5px] font-semibold tracking-wider text-slate-500">/100</small>
                </span>
              </div>
              <Breakdown account={a} weights={data.weights} />
              {a.known < 100 && (
                <p className="mt-2 font-mono text-[10.5px] text-amber-300/90">{trimNote(a)}</p>
              )}
              {a.siblings > 0 && (
                <p className="mt-1.5 font-mono text-[10.5px] text-slate-500">+{a.siblings} more account{a.siblings === 1 ? '' : 's'} on {a.host}, ranked below it</p>
              )}
            </div>
          ))}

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
