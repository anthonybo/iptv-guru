import React from 'react';
import { shortenErr } from './breakingText';

/* ────────── Subcomponents ─────────────────────────────────────────── */

export const HelperBlock = ({ children }) => (
  <div className="mx-2 mt-2 px-3 py-3 rounded-lg bg-slate-900/40 ring-1 ring-slate-800/70 text-xs text-slate-400 leading-relaxed">
    {children}
  </div>
);

export const SpinnerBlock = ({ label, elapsedSec = 0, hint = null, sourceStatus = null, stage = null }) => (
  <div className="px-3 py-8 flex flex-col items-center gap-3 text-slate-400">
    <div className="relative w-10 h-10">
      <div className="absolute inset-0 rounded-full border-2 border-slate-800" />
      <div className="absolute inset-0 rounded-full border-2 border-t-transparent animate-spin border-cyan-400" />
    </div>
    <div className="flex items-baseline gap-2 text-xs font-mono tracking-tight text-slate-500">
      <span>{label}</span>
      {elapsedSec > 0 && (
        <span className="text-cyan-400/80 tabular-nums">{elapsedSec}s</span>
      )}
    </div>

    {/* Per-source progress — live updates as each upstream settles.
        Once the LLM stage starts, the source rows lock to their final
        state so the user can still see "Reddit ✓ 50 / GDELT ✗ 429" while
        the LLM is doing its thing. */}
    {sourceStatus && (
      <div className="w-full max-w-xs grid grid-cols-2 gap-1.5 mt-1">
        <SourceProgressRow label="Reddit" status={sourceStatus.reddit} />
        <SourceProgressRow label="GDELT"  status={sourceStatus.gdelt}  />
        {sourceStatus.grounding && (
          <div className="col-span-2">
            <SourceProgressRow label="AI Web Search" status={sourceStatus.grounding} />
          </div>
        )}
      </div>
    )}
    {stage && stage !== 'sources' && (
      <div className="flex items-center gap-1.5 mt-0.5">
        <PipelineStageDot label="Sources"   active={stage === 'sources'}   done={stage !== 'sources'} />
        <PipelineConnector />
        <PipelineStageDot label="Synthesis" active={stage === 'synthesis'} done={stage === 'matching' || stage === 'done'} />
        <PipelineConnector />
        <PipelineStageDot label="Channels"  active={stage === 'matching'}  done={stage === 'done'} />
      </div>
    )}

    {hint && (
      <p className="max-w-xs text-center text-[10.5px] leading-snug text-slate-500/80 px-2">
        {hint}
      </p>
    )}
  </div>
);

export const SourceProgressRow = ({ label, status }) => {
  const state = status?.state || 'pending';
  const tone =
    state === 'ok'      ? 'text-emerald-300 ring-emerald-500/30 bg-emerald-500/5' :
    state === 'err'     ? 'text-rose-300    ring-rose-500/30    bg-rose-500/5'    :
    state === 'loading' ? 'text-amber-300   ring-amber-500/30   bg-amber-500/5'   :
                          'text-slate-500   ring-slate-800/80   bg-slate-900/40';
  const trailing =
    state === 'ok'      ? <span className="font-mono tabular-nums">{status.count} <span className="text-slate-500">· {Math.round((status.ms || 0) / 100) / 10}s</span></span> :
    state === 'err'     ? <span className="font-mono truncate max-w-[80px]" title={status.error}>{shortenErr(status.error)}</span> :
    state === 'loading' ? <DotSpinner /> :
                          <span className="font-mono text-slate-600">pending</span>;
  return (
    <div className={`flex items-center justify-between gap-2 h-6 px-2 rounded-sm ring-1 ${tone}`}>
      <span className="font-mono text-[9.5px] uppercase tracking-[0.18em]">{label}</span>
      <span className="text-[10px] leading-none">{trailing}</span>
    </div>
  );
};

const PipelineStageDot = ({ label, active, done }) => (
  <span className={`inline-flex items-center gap-1 font-mono text-[8.5px] uppercase tracking-[0.16em] ${
    active ? 'text-cyan-200' : done ? 'text-emerald-300' : 'text-slate-600'
  }`}>
    <span className={`w-1 h-1 rounded-full ${
      active ? 'bg-cyan-300 animate-pulse' : done ? 'bg-emerald-400' : 'bg-slate-700'
    }`} />
    {label}
  </span>
);

const PipelineConnector = () => (
  <span aria-hidden className="w-3 h-px bg-slate-800" />
);

export const DotSpinner = () => (
  <span className="inline-block w-2 h-2 rounded-full bg-amber-300 animate-pulse" />
);
