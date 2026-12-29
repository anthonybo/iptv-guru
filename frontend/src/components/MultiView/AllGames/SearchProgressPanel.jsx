import React from 'react';
import { FONT_DISPLAY, FONT_BODY, FONT_MONO } from '../slateFonts';
import { formatClock, remainingEstimate } from '../slateData';

const PROGRESS_INK = {
  text: '#e2e8f0',
  dim: '#94a3b8',
  rule: 'rgba(148,163,184,0.18)',
  well: 'rgba(2,6,23,0.55)',
  found: '#4ade80',
  failed: '#f87171',
  cancelled: '#94a3b8'
};

const ROUTE = [
  { key: 'guide', label: 'TV guide' },
  { key: 'find', label: 'Channels' },
  { key: 'test', label: 'Streams' }
];

const PROGRESS_KEYFRAMES = `
@keyframes slateStopPulse { 0% { box-shadow: 0 0 0 0 var(--accent-a); } 100% { box-shadow: 0 0 0 7px transparent; } }
@keyframes slateCellSweep { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
@keyframes slateOutcomeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .slate-progress * { animation: none !important; transition: none !important; }
}`;

function StopIcon({ state, color }) {
  if (state === 'done') {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <circle cx="6" cy="6" r="6" fill={color} />
        <path d="M3.4 6.2 5.2 8l3.4-3.6" fill="none" stroke="#020617" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{
        width: 12,
        height: 12,
        borderRadius: '50%',
        border: `2px solid ${state === 'active' ? color : 'rgba(148,163,184,0.35)'}`,
        background: state === 'active' ? color : 'transparent',
        display: 'inline-block',
        animation: state === 'active' ? 'slateStopPulse 1.4s cubic-bezier(0.16, 1, 0.3, 1) infinite' : 'none'
      }}
    />
  );
}

function OutcomeIcon({ kind, color }) {
  const path = kind === 'found'
    ? <path d="M5 10.5 8.5 14 15 7" />
    : kind === 'failed'
      ? <path d="M6.5 6.5l7 7M13.5 6.5l-7 7" />
      : <path d="M6 10h8" />;
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="9" fill="none" stroke={color} strokeWidth="1.5" />
      <g fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{path}</g>
    </svg>
  );
}

export default function SearchProgressPanel({ progress, now, accent, onDismiss, onRetry }) {
  const r = progress.result;
  const done = Boolean(r);
  const elapsed = (progress.finishedAt || now) - progress.startedAt;
  const maxBatches = progress.maxBatches || 10;
  const batch = progress.batch || 0;
  const tested = (r && r.tested) ?? progress.tested ?? 0;
  const left = done ? null : remainingEstimate(progress, now);
  const outcome = !done ? null : r.success ? 'found' : r.cancelled ? 'cancelled' : 'failed';
  const tone = outcome ? PROGRESS_INK[outcome] : accent;

  // Route: a stop is done once the search has moved past it. Channels and
  // Streams alternate every batch; both count as done once testing begins.
  const order = { starting: -1, guide: 0, find: 1, test: 2 };
  const at = order[progress.step] ?? -1;
  const stopState = (i) => {
    if (outcome === 'found') return 'done';
    if (done) return i <= at ? 'done' : 'idle';
    if (i === 0 && progress.epgFirst === false && at > 0) return 'done';
    return i < at ? 'done' : i === at ? 'active' : 'idle';
  };

  // One cell per batch the search may fetch. The active cell fills with the
  // share of its candidates already handed to the prober.
  const cellFill = (i) => {
    if (i < batch - 1) return 1;
    if (i > batch - 1 || batch === 0) return 0;
    if (done) return outcome === 'found' ? 1 : (progress.batchTotal ? Math.min(1, (progress.position + (progress.probing?.length || 0)) / progress.batchTotal) : 0.25);
    if (progress.step === 'find') return 0.08;
    return progress.batchTotal ? Math.min(1, progress.position / progress.batchTotal) : 0.08;
  };

  const probing = progress.probing || [];
  const liveText = done
    ? outcome === 'found'
      ? `Found ${r.channelName || 'a stream'}. ${tested} streams tested.`
      : outcome === 'cancelled' ? 'Search cancelled.' : `${r.message || 'No working stream found'}.`
    : progress.step === 'guide' ? 'Checking the TV guide.'
    : progress.step === 'find' ? `Finding channels, batch ${batch || 1} of ${maxBatches}.`
    : progress.step === 'test' ? `Testing streams, batch ${batch || 1} of ${maxBatches}.`
    : 'Starting search.';

  return (
    <div className="slate-progress pl-6 pr-4 pb-4" style={{ '--accent-a': `${accent}66` }}>
      <style>{PROGRESS_KEYFRAMES}</style>
      <div role="status" aria-live="polite" className="sr-only">{liveText}</div>
      <div
        style={{
          background: PROGRESS_INK.well,
          border: `1px solid ${done ? `${tone}55` : PROGRESS_INK.rule}`,
          borderRadius: '2px',
          padding: '12px 14px 12px',
          boxShadow: '0 6px 18px -10px rgba(0,0,0,0.7)',
          transition: 'border-color 300ms cubic-bezier(0.16, 1, 0.3, 1)'
        }}
      >
        {/* Top: route or outcome on the left, scoreboard clock on the right.
            Wraps so a narrow drawer moves the clock under the route instead
            of breaking the route across lines. */}
        <div className="flex items-start justify-between flex-wrap" style={{ gap: '10px 16px' }}>
          {!done ? (
            <ol className="flex items-center" style={{ gap: 0, margin: 0, padding: 0, listStyle: 'none', flexWrap: 'nowrap', minHeight: 26 }} aria-label="Search steps">
              {ROUTE.map((stop, i) => {
                const st = stopState(i);
                return (
                  <li key={stop.key} className="flex items-center">
                    {i > 0 && (
                      <span
                        aria-hidden="true"
                        style={{
                          width: 18,
                          height: 1,
                          margin: '0 6px',
                          background: st === 'idle' ? PROGRESS_INK.rule : accent,
                          transition: 'background 300ms ease'
                        }}
                      />
                    )}
                    <span className="flex items-center gap-1.5" aria-current={st === 'active' ? 'step' : undefined}>
                      <StopIcon state={st} color={accent} />
                      <span
                        style={{
                          fontFamily: FONT_BODY,
                          fontSize: '12px',
                          fontWeight: st === 'active' ? 700 : 500,
                          color: st === 'idle' ? PROGRESS_INK.dim : PROGRESS_INK.text,
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {stop.label}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="flex items-start gap-2.5 min-w-0" style={{ animation: 'slateOutcomeIn 420ms cubic-bezier(0.16, 1, 0.3, 1)' }}>
              <span style={{ marginTop: 2, flexShrink: 0 }}><OutcomeIcon kind={outcome} color={tone} /></span>
              <div className="min-w-0">
                <div style={{ fontFamily: FONT_DISPLAY, fontSize: '15px', letterSpacing: '0.12em', color: tone, lineHeight: 1.2 }}>
                  {outcome === 'found' ? 'STREAM FOUND' : outcome === 'cancelled' ? 'SEARCH CANCELLED' : 'NO WORKING STREAM'}
                </div>
                {outcome === 'found' && (
                  <div
                    style={{ fontFamily: FONT_BODY, fontSize: '14px', fontWeight: 600, color: PROGRESS_INK.text, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    title={r.channelName || ''}
                  >
                    {r.channelName ? String(r.channelName).trim() : 'Added to Multi-View'}
                    {r.quality ? <span style={{ color: PROGRESS_INK.dim, fontWeight: 500 }}>{`  ·  ${r.quality}p`}</span> : null}
                  </div>
                )}
                {outcome === 'failed' && (
                  <div style={{ fontFamily: FONT_BODY, fontSize: '13px', color: '#fecaca', marginTop: 3, lineHeight: 1.45 }}>
                    {r.message || 'None of the candidate streams played.'}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 flex-shrink-0" style={{ marginLeft: 'auto' }}>
            <div className="text-right">
              <div
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: '26px',
                  lineHeight: 1,
                  letterSpacing: '0.04em',
                  color: done ? tone : PROGRESS_INK.text,
                  fontVariantNumeric: 'tabular-nums'
                }}
                aria-label={`${formatClock(elapsed)} elapsed`}
              >
                {formatClock(elapsed)}
              </div>
              <div style={{ fontFamily: FONT_MONO, fontSize: '10px', letterSpacing: '0.16em', color: PROGRESS_INK.dim, marginTop: 4 }}>
                {done ? 'TOTAL' : 'ELAPSED'}
              </div>
            </div>
            {done && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Dismiss search result"
                className="transition"
                style={{ color: PROGRESS_INK.dim, padding: 4, marginTop: -2, borderRadius: '2px' }}
                onMouseEnter={(ev) => { ev.currentTarget.style.color = PROGRESS_INK.text; }}
                onMouseLeave={(ev) => { ev.currentTarget.style.color = PROGRESS_INK.dim; }}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Batch meter: one cell per batch the search may fetch */}
        <div className="flex items-center gap-3" style={{ marginTop: 12 }}>
          <div className="flex flex-1" style={{ gap: 3 }} aria-hidden="true">
            {Array.from({ length: maxBatches }, (_, i) => {
              const fill = cellFill(i);
              const active = !done && i === batch - 1;
              const cellColor = done ? tone : accent;
              return (
                <span
                  key={i}
                  style={{
                    position: 'relative',
                    flex: 1,
                    height: 6,
                    background: 'rgba(148,163,184,0.14)',
                    borderRadius: '1px',
                    overflow: 'hidden'
                  }}
                >
                  <span
                    style={{
                      position: 'absolute',
                      inset: 0,
                      transform: `scaleX(${fill})`,
                      transformOrigin: 'left center',
                      background: cellColor,
                      opacity: i < batch - 1 && !done ? 0.75 : 1,
                      transition: 'transform 500ms cubic-bezier(0.16, 1, 0.3, 1)'
                    }}
                  />
                  {active && (
                    <span
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: `linear-gradient(90deg, transparent, ${accent}88, transparent)`,
                        animation: 'slateCellSweep 1.6s cubic-bezier(0.16, 1, 0.3, 1) infinite'
                      }}
                    />
                  )}
                </span>
              );
            })}
          </div>
        </div>

        {/* Figures */}
        <div
          className="flex items-center flex-wrap"
          style={{ gap: '4px 16px', marginTop: 8, fontFamily: FONT_MONO, fontSize: '11px', color: PROGRESS_INK.dim, fontVariantNumeric: 'tabular-nums' }}
        >
          <span>
            BATCH <span style={{ color: PROGRESS_INK.text }}>{batch || '–'}</span>/{maxBatches}
          </span>
          <span>
            <span style={{ color: PROGRESS_INK.text }}>{tested}</span> {tested === 1 ? 'STREAM' : 'STREAMS'} TESTED
          </span>
          {left != null && (
            <span title="Upper bound: the search stops at the first working stream">
              ≤ <span style={{ color: PROGRESS_INK.text }}>{formatClock(left)}</span> LEFT
            </span>
          )}
          {!done && progress.step === 'guide' && <span>UP TO 0:08 ON THE GUIDE</span>}
        </div>

        {/* What is happening right now */}
        {!done && progress.step === 'test' && probing.length > 0 && (
          <div
            className="flex items-baseline gap-2 min-w-0"
            style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${PROGRESS_INK.rule}` }}
          >
            <span style={{ fontFamily: FONT_BODY, fontSize: '12px', color: PROGRESS_INK.dim, whiteSpace: 'nowrap' }}>Testing now</span>
            <span
              key={probing.join('|')}
              style={{
                fontFamily: FONT_BODY,
                fontSize: '13px',
                fontWeight: 600,
                color: PROGRESS_INK.text,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                animation: 'slateOutcomeIn 320ms cubic-bezier(0.16, 1, 0.3, 1)'
              }}
              title={probing.join('\n')}
            >
              {probing[0]}
              {probing.length > 1 && <span style={{ color: PROGRESS_INK.dim, fontWeight: 500 }}>{`  +${probing.length - 1} more`}</span>}
            </span>
          </div>
        )}
        {!done && progress.step === 'find' && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${PROGRESS_INK.rule}`, fontFamily: FONT_BODY, fontSize: '12px', color: PROGRESS_INK.dim }}>
            Looking up the next {batch > 1 ? 'batch of ' : ''}channels that match this game…
          </div>
        )}
        {!done && progress.step === 'guide' && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${PROGRESS_INK.rule}`, fontFamily: FONT_BODY, fontSize: '12px', color: PROGRESS_INK.dim }}>
            {probing.length > 0 ? `Trying ${probing[0]} — the guide says it is airing this game` : 'Checking which channels the TV guide says are airing this game…'}
          </div>
        )}

        {done && outcome !== 'found' && onRetry && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${PROGRESS_INK.rule}` }}>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 transition"
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: '12px',
                letterSpacing: '0.14em',
                color: '#bae6fd',
                padding: '6px 12px',
                background: '#0c2a4a',
                border: '1px solid #1d4ed8',
                borderRadius: '2px'
              }}
              onMouseEnter={(ev) => { ev.currentTarget.style.background = '#1e3a8a'; }}
              onMouseLeave={(ev) => { ev.currentTarget.style.background = '#0c2a4a'; }}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M10 6a4 4 0 1 1-1.2-2.85M10 1.5v2.2H7.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              SEARCH AGAIN
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
