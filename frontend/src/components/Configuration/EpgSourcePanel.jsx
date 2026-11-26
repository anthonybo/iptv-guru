import React from 'react';

/** EPG Sources tab: one URL field and the Load EPG Sources button. */
const EpgSourcePanel = ({ epgUrl, setEpgUrl, isLoading, handleEpgLoad }) => {
  const inputClasses = 'w-full rounded-xl border border-slate-800/80 bg-slate-900/70 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/60 disabled:cursor-not-allowed disabled:opacity-60';

  return (
    <div className="mt-8 space-y-8">
      <section className="space-y-3">
        <h3 className="text-lg font-semibold text-slate-100">EPG Source</h3>
        <label className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-slate-200">EPG URL</span>
          <input
            type="text"
            placeholder="https://example.com/guide.xml or .gz"
            value={epgUrl}
            onChange={(e) => setEpgUrl(e.target.value)}
            disabled={isLoading}
            className={inputClasses}
          />
          <p className="text-xs text-slate-400">
            Use a direct XMLTV or gzipped URL. You can refresh it any time without reloading channels.
          </p>
        </label>
      </section>

      <div className="flex justify-end">
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-sky-500 via-blue-500 to-blue-700 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-900/40 transition-all hover:shadow-xl hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={handleEpgLoad}
          disabled={isLoading}
        >
          {isLoading ? 'Processing…' : 'Load EPG Sources'}
        </button>
      </div>
    </div>
  );
};

export default EpgSourcePanel;
