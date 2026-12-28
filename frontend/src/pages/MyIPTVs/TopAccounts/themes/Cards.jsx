import React from 'react';
import { DETAILS, HEADLINE, ORDER, place } from './grades';
import { AccountHead, Icon, Mark, Row, SOLID, TEXT, TINT, say } from './parts';

/** Status tiles: six tinted tiles per account, always in the same order, icon and mark on each. */
export function Tiles({ accounts, ctx }) {
  return accounts.map((a, i) => (
    <Row key={a.id} a={a} ctx={ctx} className="px-[18px] pb-4 pt-3.5">
      <AccountHead a={a} i={i} ctx={ctx} size="lg" />
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {ORDER.map((k) => {
          const g = ctx.grade(k, a);
          return (
            <div key={k} title={say(k, a, g)} aria-label={say(k, a, g)} className={`rounded-lg px-2.5 py-2 ${TINT[g]}`}>
              <div className="flex items-center gap-2">
                <span className={TEXT[g]}><Icon name={k} /></span>
                <span className={`flex-1 whitespace-nowrap text-[19px] font-extrabold tabular-nums ${g === 'unk' ? 'text-slate-500' : 'text-slate-50'}`}>{DETAILS[k].text(a.readings)}</span>
                <span className={TEXT[g]}><Mark grade={g} /></span>
              </div>
              <div className="mt-0.5 pl-[26px] text-[12px] text-slate-400">{DETAILS[k].long}</div>
            </div>
          );
        })}
      </div>
    </Row>
  ));
}

/** Hero numbers: the three checked most, huge, with a grade bar over each; the rest as tinted pills. */
export function Heroes({ accounts, ctx }) {
  return accounts.map((a, i) => (
    <Row key={a.id} a={a} ctx={ctx} className="px-[18px] pb-4 pt-3.5">
      <AccountHead a={a} i={i} ctx={ctx} size="lg" />
      <div className="mt-3 grid grid-cols-3 gap-3">
        {HEADLINE.map((k) => {
          const g = ctx.grade(k, a);
          return (
            <div key={k} title={say(k, a, g)} aria-label={say(k, a, g)} className={`border-t-4 border-current pt-1.5 ${TEXT[g]}`}>
              <div className="flex items-center gap-1.5 text-[32px] font-extrabold leading-none tabular-nums tracking-tight">
                {DETAILS[k].text(a.readings)}<Mark grade={g} />
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[13px] text-slate-400"><Icon name={k} className="h-4 w-4" />{DETAILS[k].long}</div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {['played', 'picture', 'usa', 'where'].map((k) => {
          const g = ctx.grade(k, a);
          const text = k === 'where' ? (place(a.readings) || 'Location unknown') : `${DETAILS[k].text(a.readings)} ${DETAILS[k].long}`;
          return (
            <span key={k} title={say(k, a, g)} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-bold ${TINT[g]} ${g === 'unk' ? 'text-slate-400' : 'text-slate-100'}`}>
              <span className={TEXT[g]}><Icon name={k} className="h-4 w-4" /></span>{text}
            </span>
          );
        })}
      </div>
    </Row>
  ));
}

const SEVERITY = { weak: 0, unk: 1, ok: 2 };

/** Only what's wrong: good readings go quiet, problems shout (red first), best-in-list gets a purple badge. */
export function Problems({ accounts, ctx }) {
  return accounts.map((a, i) => {
    const r = a.readings;
    const problems = [...ORDER, 'where'].map((k) => [k, ctx.grade(k, a)]).filter(([, g]) => g in SEVERITY)
      .sort((x, y) => SEVERITY[x[1]] - SEVERITY[y[1]]);
    const stars = ORDER.filter((k) => ctx.grade(k, a) === 'best');
    const line = (k, g) => (g === 'unk' ? `${DETAILS[k].name}: not reported`
      : k === 'where' ? `Server in ${place(r)}` : `${DETAILS[k].text(r)} ${DETAILS[k].long}`);
    return (
      <Row key={a.id} a={a} ctx={ctx} className="px-[18px] pb-4 pt-3.5">
        <AccountHead a={a} i={i} ctx={ctx} size="lg" />
        {stars.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {stars.map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5 rounded-full bg-purple-400/20 px-2.5 py-1 text-[13px] font-bold text-purple-100">
                <span className="text-purple-300"><Mark grade="best" /></span>{DETAILS[k].text(r)} {DETAILS[k].long} · best
              </span>
            ))}
          </div>
        )}
        {problems.length ? problems.slice(0, 3).map(([k, g]) => (
          <div key={k} className={`mt-2 flex items-center gap-2.5 rounded-lg px-3 py-2 text-[15px] font-bold ${g === 'weak' ? SOLID.weak : g === 'ok' ? 'bg-amber-400/15 text-amber-100 ring-1 ring-inset ring-amber-400/60' : 'text-slate-300 ring-1 ring-inset ring-slate-600'}`}>
            <Icon name={k} />{line(k, g)}<span className="ml-auto"><Mark grade={g} /></span>
          </div>
        )) : (
          <div className="mt-2.5 inline-flex items-center gap-2 rounded-lg bg-emerald-400/15 px-3 py-1.5 text-[15px] font-bold text-emerald-100">
            <span className="text-emerald-300"><Mark grade="good" /></span>Nothing weak
          </div>
        )}
        <p className="mt-2 text-[13.5px] text-slate-400">
          {DETAILS.streams.text(r)} streams · starts {DETAILS.start.text(r)} · {DETAILS.left.text(r)} left · {DETAILS.played.text(r)} played
        </p>
      </Row>
    );
  });
}

/** Big board: three giant blocks per row (streams, start, time left), readable from across the room. */
export function Board({ accounts, ctx }) {
  const { onJump } = ctx;
  return (
    <>
      <div className="sticky top-0 z-10 grid grid-cols-[20px_minmax(0,1fr)_78px_78px_78px] items-center gap-2 border-b border-slate-800 bg-[#111a2e] px-4 py-2.5">
        <span />
        <span className="text-[13px] font-bold text-slate-200">Account</span>
        {HEADLINE.map((k) => (
          <span key={k} className="flex items-center justify-center gap-1.5 text-[13px] font-bold text-slate-200"><Icon name={k} className="h-4 w-4" />{DETAILS[k].name}</span>
        ))}
      </div>
      {accounts.map((a, i) => {
        const r = a.readings;
        return (
          <Row key={a.id} a={a} ctx={ctx} className="grid grid-cols-[20px_minmax(0,1fr)_78px_78px_78px] items-center gap-2 px-4 py-2.5">
            <span className="font-mono text-[13px] font-bold tabular-nums text-slate-500">{i + 1}</span>
            <button type="button" onClick={(e) => { e.stopPropagation(); onJump(a.id); }} title="Go to this account"
              className="min-w-0 rounded text-left leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60">
              <b className="block truncate text-[16px] font-bold text-slate-50">{a.host}</b>
              <span className="block truncate font-mono text-[12.5px] text-slate-400">{a.login || '—'}</span>
            </button>
            {HEADLINE.map((k) => {
              const g = ctx.grade(k, a);
              return (
                <div key={k} title={say(k, a, g)} aria-label={say(k, a, g)}
                  className={`relative grid h-14 place-items-center rounded-[10px] pb-2 text-[24px] font-extrabold leading-none tabular-nums ${SOLID[g]} ${g === 'unk' ? 'text-[15px]' : ''}`}>
                  {DETAILS[k].text(r)}
                  <Mark grade={g} className="absolute bottom-1 left-1/2 h-3 w-3 -translate-x-1/2 opacity-90" />
                </div>
              );
            })}
            <div className="col-start-2 col-end-[-1] -mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-slate-400">
              <span className="font-mono font-extrabold text-slate-200">{a.score}<span className="text-slate-500">/100</span></span>
              <span><b className={TEXT[ctx.grade('played', a)]}>{DETAILS.played.text(r)}</b> played</span>
              <b className="text-slate-200">{DETAILS.picture.text(r)}</b>
              <span><b className="text-slate-200">{(r.usaChannels || 0).toLocaleString()}</b> USA</span>
              <span>{place(r) || 'location unknown'}</span>
              <span className="ml-auto flex items-center gap-1">
                {ctx.onView && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); ctx.onView(a.id); }} aria-label={`View channels of ${a.login || a.host}`}
                    className="rounded px-1.5 text-[13px] font-bold text-cyan-300 hover:bg-cyan-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60">View</button>
                )}
                {ctx.onCopyOne && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); ctx.onCopyOne(a, i); }} aria-label={`Copy login for ${a.login || a.host}`}
                    className={`rounded px-1.5 text-[13px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${ctx.copied === a.id ? 'text-emerald-300' : 'text-slate-400 hover:text-slate-100'}`}>
                    {ctx.copied === a.id ? 'Copied' : 'Copy'}
                  </button>
                )}
              </span>
            </div>
          </Row>
        );
      })}
    </>
  );
}
