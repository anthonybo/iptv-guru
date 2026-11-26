import React from 'react';

// Refreshing banner — unmissable status strip directly below
// the row body. Replaces the "tiny rotating SVG inside a
// hover-hidden button" feedback that left users wondering if
// the refresh was even running. The animated stripe + live
// elapsed-time counter gives a constant visual cue that the
// backend is doing work.
const RefreshingBanner = ({ source, refreshElapsedMs }) => (
  <div
    className="relative flex items-center gap-3 px-5 py-2 bg-blue-500/[0.07] border-t border-blue-500/20 overflow-hidden"
    aria-live="polite"
  >
    {/* Indeterminate progress stripe — diagonal bands that
        translate continuously, the universal "still working"
        signal. Pointer-events:none so the row clicks land. */}
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 opacity-30 mv-refresh-stripe"
      style={{
        backgroundImage:
          'repeating-linear-gradient(-45deg, rgba(59,130,246,0.35) 0 12px, transparent 12px 24px)',
        backgroundSize: '34px 100%'
      }}
    />
    {/* Pulsing LED */}
    <span className="relative inline-flex items-center justify-center flex-shrink-0">
      <span className="absolute inline-flex h-3 w-3 rounded-full bg-blue-400 opacity-60 animate-ping" />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-blue-300 shadow-[0_0_8px_rgba(59,130,246,0.8)]" />
    </span>
    <span className="relative font-mono text-[11px] uppercase tracking-[0.2em] text-blue-200 font-semibold">
      Refreshing
    </span>
    <span className="relative font-mono text-[11px] text-blue-300/80 truncate">
      Fetching channels &amp; categories from {source.type === 'stalker' ? 'Stalker portal' : 'Xtream API'}…
    </span>
    <span className="relative ml-auto font-mono text-[11px] tabular-nums text-blue-200 flex-shrink-0">
      {(refreshElapsedMs / 1000).toFixed(1)}s
    </span>
  </div>
);

export default RefreshingBanner;
