import React from 'react';
import { SIGNALS, testAgeDays, unknownWhy } from '../signals';
import Hint from '../Hint';
import { AccountHead, Row } from './parts';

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
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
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
                {/* Readings are short phrases, not code: the UI sans at 13px reads at a glance (2026-12-11:
                    11px mono with an underline on every line was hard to read). The dotted underline that
                    says "hover for more" shows on hover or focus only. */}
                <span className={`group/r flex min-w-0 cursor-help items-start gap-2 font-sans text-[13px] leading-5 tabular-nums ${unknown ? 'text-slate-400' : 'text-slate-200'}`}>
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-[2px]" style={unknown ? { boxShadow: 'inset 0 0 0 1px #64748b' } : { background: s.color }} />
                  <span className="min-w-0 [overflow-wrap:anywhere] decoration-slate-500 decoration-dotted underline-offset-[3px] group-hover/r:underline group-focus-within/hint:underline">{unknown ? s.unknown : label}</span>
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
export function trimNote(a) {
  const parts = SIGNALS.filter((s) => a.signals[s.key] == null).map((s) => unknownWhy(s.key, !!a.readings?.tested));
  const age = testAgeDays(a);
  if (age > 14) parts.push(`stream test ${age} days old`);
  return `${[...new Set(parts)].join(', ')} · score trimmed ${100 - a.known}% for it`;
}

/** Classic: a card per account with the score bar and its seven readings (the original drawer). */
export default function Classic({ accounts, weights, ctx }) {
  return accounts.map((a, i) => (
    <Row key={a.id} a={a} ctx={ctx} className="px-[18px] py-3.5">
      <AccountHead a={a} i={i} ctx={ctx} />
      <Breakdown account={a} weights={weights} />
      {a.known < 100 && <p className="mt-2.5 text-xs leading-5 text-amber-200/90">{trimNote(a)}</p>}
      {a.siblings > 0 && <p className="mt-1 text-xs leading-5 text-slate-400">+{a.siblings} more account{a.siblings === 1 ? '' : 's'} on {a.host}, ranked below it</p>}
    </Row>
  ));
}
