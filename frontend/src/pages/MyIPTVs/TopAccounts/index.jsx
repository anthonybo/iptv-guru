import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import useTopAccounts from './useTopAccounts';
import WhyDrawer from './WhyDrawer';
import { scoreTone } from './signals';
import { CopyIcon, accountText, allText, useCopy } from './copy';

/**
 * Top accounts dock (2026-11-25, mock 5 "Dock and drawer"): the best accounts
 * right now, one per server, in a strip that stays at the top of My IPTV
 * Sources while the list scrolls. "Top N" opens what each score is made of.
 *
 * Ranked on the server (backend services/topAccountsService.js).
 */
export default function TopAccountsDock({ changeKey, onJump, getSource, onView }) {
  const { data, error, n, setN, reload } = useTopAccounts(changeKey);
  const [open, setOpen] = useState(false);
  const { copied, copy } = useCopy();
  const top = data?.top || [];
  // Copy needs the account's login, which the page already holds.
  const canCopy = typeof getSource === 'function';
  const copyOne = (a, i) => copy(a.id, accountText(getSource(a.id), i + 1, a.score));
  const copyAll = () => copy('all', allText(top, getSource));
  const v = data?.verifying;

  let body;
  if (error && !data) {
    body = (
      <span className="text-xs text-rose-300">
        Couldn't rank accounts: {error}
        <button type="button" onClick={reload} className="ml-2 text-cyan-300 hover:text-cyan-200 underline underline-offset-2">Try again</button>
      </span>
    );
  } else if (!data) {
    body = [0, 1, 2, 3, 4].map((i) => <span key={i} className="h-8 w-40 shrink-0 rounded-lg bg-slate-800/50 animate-pulse" />);
  } else if (!top.length) {
    body = <span className="text-xs text-slate-400">{v?.running ? 'Testing accounts to find the ones that play…' : 'No account has played in a test this week yet.'}</span>;
  } else {
    body = top.map((a, i) => (
      <span key={a.id} className="group/chip inline-flex h-8 shrink-0 items-center rounded-lg border border-transparent text-[12.5px] text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-900">
        <button
          type="button"
          onClick={() => onJump?.(a.id)}
          title={`${a.login || a.host} · ${a.known}% measured${a.siblings ? ` · +${a.siblings} more on this server` : ''} — go to this account`}
          className="inline-flex h-full items-center gap-2 rounded-lg pl-2 pr-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
        >
          <span className="w-3.5 text-right font-mono text-[11px] font-bold tabular-nums text-slate-500">{i + 1}</span>
          <span className={`font-mono text-sm font-extrabold tabular-nums ${scoreTone(a.score)}`}>{a.score}</span>
          <span className="max-w-[180px] truncate group-hover/chip:text-slate-100">{a.host}</span>
        </button>
        {onView && (
          <button
            type="button"
            onClick={() => onView(a.id)}
            aria-label={`View channels of ${a.login || a.host}`}
            title="View its channels"
            className="grid h-6 w-6 place-items-center rounded-md text-slate-600 transition-colors hover:bg-slate-800 hover:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3 w-3" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" /></svg>
          </button>
        )}
        {canCopy && (
          <button
            type="button"
            onClick={() => copyOne(a, i)}
            aria-label={`Copy login for ${a.login || a.host}`}
            title={copied === a.id ? 'Copied to clipboard' : 'Copy login info'}
            className={`mr-1 grid h-6 w-6 place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${copied === a.id ? 'bg-emerald-500/10 text-emerald-300' : 'text-slate-600 hover:bg-slate-800 hover:text-slate-200'}`}
          >
            <CopyIcon done={copied === a.id} className="h-3 w-3" />
          </button>
        )}
      </span>
    ));
  }

  return (
    <>
      <div className="-mx-1 flex items-center gap-1.5 border-b border-slate-800 bg-slate-950/90 px-1 py-2 backdrop-blur-md">
        {data ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            title="What each score is made of"
            className="mr-1 inline-flex h-7 pointer-coarse:h-10 shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.2em] text-cyan-400 transition-colors hover:bg-cyan-400/10 hover:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
          >
            Top {n}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3 w-3" aria-hidden="true"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        ) : (
          <span className="mr-1 shrink-0 px-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.2em] text-cyan-400">Top {n}</span>
        )}
        {/* Only the accounts scroll: the buttons on the right stay in reach with 10+ chips. */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)] [scrollbar-width:none]">
          {body}
        </div>
        {v?.running && (
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-slate-400" title="Testing the streams of accounts that could make this list. Only ones that play are shown.">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
            {v.total ? `Testing ${Math.min(v.done + 1, v.total)} of ${v.total}` : 'Testing'}{v.current ? ` · ${v.current}` : ''}
          </span>
        )}
        {canCopy && top.length > 0 && (
          <button
            type="button"
            onClick={copyAll}
            title={`Copy the login info of all ${top.length}`}
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${copied === 'all' ? 'bg-emerald-500/10 text-emerald-300' : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'}`}
          >
            <CopyIcon done={copied === 'all'} />
            {copied === 'all' ? `Copied ${top.length}` : 'Copy all'}
          </button>
        )}
      </div>
      {/* Portalled: inside the sticky dock (z-20) the drawer sat under anything above 20, like the test-run tab. */}
      {open && data && createPortal(
        <WhyDrawer
          data={data}
          n={n}
          onN={setN}
          onClose={() => setOpen(false)}
          onJump={(id) => { setOpen(false); onJump?.(id); }}
          onView={onView ? (id) => { setOpen(false); onView(id); } : null}
          onMore={n < 50 ? () => setN(Math.min(50, n + 5)) : null}
          copied={copied}
          onCopyOne={canCopy ? copyOne : null}
          onCopyAll={canCopy ? copyAll : null}
        />,
        document.body,
      )}
    </>
  );
}
