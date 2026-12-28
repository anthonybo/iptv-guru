import React from 'react';
import { CopyIcon } from '../copy';
import { DETAILS, ORDER } from './grades';
import { Icon, Mark, SOLID, TEXT, Score, say } from './parts';

/** Name cell for the table themes: server and login (goes to it), with View and Copy under. */
function NameCell({ a, ctx }) {
  const { onJump, onView, onCopyOne, copied } = ctx;
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onJump(a.id); }}
        title="Go to this account"
        className="block max-w-full rounded text-left leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
      >
        <b className="block truncate text-[15px] font-bold text-slate-50">{a.host}</b>
        <span className="block truncate font-mono text-[12px] text-slate-400">{a.login || '—'}</span>
      </button>
      <span className="mt-1 flex items-center gap-1">
        {onView && (
          <button type="button" onClick={(e) => { e.stopPropagation(); onView(a.id); }} aria-label={`View channels of ${a.login || a.host}`}
            className="rounded px-1 text-[12px] font-bold text-cyan-300 hover:bg-cyan-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60">View</button>
        )}
        {onCopyOne && (
          <button type="button" onClick={(e) => { e.stopPropagation(); onCopyOne(a, ctx.index(a)); }} aria-label={`Copy login for ${a.login || a.host}`}
            title={copied === a.id ? 'Copied to clipboard' : 'Copy login info'}
            className={`grid h-6 w-6 place-items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${copied === a.id ? 'text-emerald-300' : 'text-slate-500 hover:text-slate-200'}`}>
            <CopyIcon done={copied === a.id} className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
    </div>
  );
}

function Head({ children }) {
  return (
    <thead>
      <tr className="sticky top-0 z-10 bg-[#111a2e]">
        <th scope="col" className="py-2.5 pl-4 pr-2 text-left text-[12px] font-bold text-slate-300">Account</th>
        {ORDER.map((k) => (
          <th key={k} scope="col" className="px-1 py-2.5 text-center text-[12px] font-bold text-slate-300">
            <Icon name={k} className="mx-auto mb-1 h-[18px] w-[18px] text-slate-400" />{DETAILS[k].name}
          </th>
        ))}
        {children}
      </tr>
    </thead>
  );
}

/**
 * Timing tower (after an F1 timing screen): one row per account, one column
 * per reading, every cell filled with its grade. A weak cell is the only solid
 * red on the page, so it is found from across the room.
 */
export function Tower({ accounts, ctx }) {
  return (
    <table className="w-full border-separate border-spacing-y-1 px-2">
      <Head><th scope="col" className="px-2 py-2.5 text-[12px] font-bold text-slate-300">Score</th></Head>
      <tbody>
        {accounts.map((a) => (
          <tr key={a.id} onClick={() => ctx.onJump(a.id)} className="cursor-pointer">
            <td className="max-w-[170px] rounded-l-lg bg-[#111a2e] py-2 pl-3 pr-2">
              <NameCell a={a} ctx={ctx} />
            </td>
            {ORDER.map((k) => {
              const g = ctx.grade(k, a);
              return (
                <td key={k} className="px-0.5">
                  <div title={say(k, a, g)} aria-label={say(k, a, g)}
                    className={`relative grid h-[54px] min-w-[60px] place-items-center rounded-md pb-2 text-[17px] font-extrabold tabular-nums ${SOLID[g]}`}>
                    {DETAILS[k].text(a.readings)}
                    <Mark grade={g} className="absolute bottom-1 left-1/2 h-3 w-3 -translate-x-1/2 opacity-90" />
                  </div>
                </td>
              );
            })}
            <td className="rounded-r-lg bg-[#111a2e] px-3 text-center"><Score value={a.score} className="text-[22px]" /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A circle that fills up the better the reading is (Consumer Reports style), readable even without colour. */
function Ball({ grade }) {
  const fill = { best: 1, good: 0.75, ok: 0.5, weak: 0.15, unk: 0 }[grade];
  const ang = fill * 2 * Math.PI;
  const x = 15 + 12 * Math.sin(ang);
  const y = 15 - 12 * Math.cos(ang);
  return (
    <svg viewBox="0 0 30 30" className={`mx-auto block h-[30px] w-[30px] ${TEXT[grade]}`} aria-hidden="true">
      <circle cx="15" cy="15" r="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray={grade === 'unk' ? '3 3' : undefined} />
      {fill >= 1 && <circle cx="15" cy="15" r="12" fill="currentColor" />}
      {fill > 0 && fill < 1 && <path d={`M15 15 L15 3 A12 12 0 ${fill > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`} fill="currentColor" />}
    </svg>
  );
}

/** Ratings: filled circles per reading, the number underneath. */
export function Ratings({ accounts, ctx }) {
  return (
    <table className="w-full border-collapse">
      <Head><th scope="col" className="px-3 py-2.5 text-[12px] font-bold text-slate-300">Score</th></Head>
      <tbody>
        {accounts.map((a) => (
          <tr key={a.id} onClick={() => ctx.onJump(a.id)} className="cursor-pointer border-b border-slate-800 hover:bg-cyan-400/[0.04]">
            <td className="max-w-[170px] py-2.5 pl-4 pr-2"><NameCell a={a} ctx={ctx} /></td>
            {ORDER.map((k) => {
              const g = ctx.grade(k, a);
              return (
                <td key={k} className="px-0.5 py-2.5 text-center" title={say(k, a, g)} aria-label={say(k, a, g)}>
                  <Ball grade={g} />
                  <span className="mt-1 block text-[12.5px] font-bold tabular-nums text-slate-200">{DETAILS[k].text(a.readings)}</span>
                </td>
              );
            })}
            <td className="px-3 text-center"><Score value={a.score} className="text-[20px]" /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
