import React from 'react';
import { formatRelativeTime, formatAbsoluteTime } from '../utils';
import { Placeholder, testPillMeta } from './parts';

// Col 6 — Streams (pill + optional "tested ago").
// Carries the hairline that visually separates the data block
// from the action strip — anchored on this cell's right edge
// so the divider sits at a fixed x (right edge of the 6.25rem
// Streams track) in both the header and every row.
const StreamsCell = ({ source, testResult, onShowDiagnostics }) => (
  <div className="hidden md:flex md:flex-col md:justify-center min-w-0 leading-none md:self-stretch md:pr-3 md:border-r md:border-slate-800/60">
    {(() => {
      if (!testResult) return <Placeholder />;
      const testedRel = formatRelativeTime(testResult.testedAt);
      const testedAbs = formatAbsoluteTime(testResult.testedAt);
      const pillBase = 'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none';
      const pillMeta = testPillMeta[testResult.status] || testPillMeta.failed;
      return (
        <>
          {testResult.status === 'testing' ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-blue-300 leading-none">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse" />
              Testing…
            </span>
          ) : testResult.status === 'error' ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); }}
              title={`${testResult.error || 'Test failed'}${testedAbs ? ` · ${testedAbs}` : ''}`}
              className={`${pillBase} self-start ${testPillMeta.error.tone}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${testPillMeta.error.dot}`} />
              Error
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (onShowDiagnostics && testResult.diagnostics) {
                  onShowDiagnostics(source, testResult.diagnostics);
                }
              }}
              title={`${testResult.passed}/${testResult.tested} streams passed${testedAbs ? ` · tested ${testedAbs}` : ''} — click for details`}
              className={`${pillBase} self-start tabular-nums transition-colors hover:brightness-110 ${pillMeta.tone}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${pillMeta.dot}`} />
              {testResult.passed}/{testResult.tested}
            </button>
          )}
          {testResult.status !== 'testing' && testedRel && (
            <span
              className="mt-1 text-[10px] text-slate-600 font-mono tabular-nums truncate"
              title={testedAbs || undefined}
            >
              {testedRel}
            </span>
          )}
        </>
      );
    })()}
  </div>
);

export default StreamsCell;
