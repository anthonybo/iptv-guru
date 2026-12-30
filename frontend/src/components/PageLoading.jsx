import React from 'react';

/** The app's first page on its way. Between pages nothing like this shows: the old page stays until the new one is ready. */
export default function PageLoading() {
  return (
    <div role="status" aria-label="Loading" className="load-late flex min-h-[46vh] items-center justify-center">
      <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-slate-700 border-t-cyan-400" />
    </div>
  );
}

/** A page was chosen and is taking a moment: a thin line along the top of the one still showing. */
export const PageOnItsWay = () => (
  <div role="progressbar" aria-label="Opening the page" className="load-late pointer-events-none sticky top-0 z-50 h-0">
    <div className="h-0.5 overflow-hidden"><div className="page-line h-full w-1/3 bg-cyan-400" /></div>
  </div>
);
