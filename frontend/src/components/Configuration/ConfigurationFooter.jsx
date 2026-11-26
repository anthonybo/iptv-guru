import React from 'react';

/** Getting Started steps and the EPG Summary button under the (non-embedded) Configuration card. */
const ConfigurationFooter = ({ isEpgOnly, isEpgAllowed, showSummaryButton, loadEpgSummary, isLoading }) => {
  const guidanceSteps = isEpgOnly
    ? [
        'Paste a new XMLTV or gzipped URL.',
        'Load the source to fetch the latest guide data.',
        'Use the summary panel to confirm imported sources.',
        'Return to Channels or Player to match listings.',
      ]
    : [
        'Enter Xtream/Stalker credentials or point to an M3U playlist.',
        'Load channels and let the progress screen finish.',
        'Open the EPG tab to add or refresh guide data.',
        'Match channels with guide entries and export what you need.',
      ];

  return (
    <footer className="mt-10 flex flex-col gap-6 lg:flex-row">
      <div className="flex-1 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-inner shadow-slate-950/30">
        <h3 className="text-lg font-semibold text-slate-100">Getting Started</h3>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm text-slate-400">
          {guidanceSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>

      {isEpgAllowed && showSummaryButton && (
        <button
          type="button"
          onClick={loadEpgSummary}
          disabled={isLoading}
          className="self-start rounded-2xl bg-gradient-to-r from-amber-500 via-amber-600 to-orange-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-amber-900/30 transition-all hover:shadow-xl hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
        >
          EPG Summary
        </button>
      )}
    </footer>
  );
};

export default ConfigurationFooter;
