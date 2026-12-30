import React from 'react';

/** Getting Started steps under the (non-embedded) Configuration card. */
const ConfigurationFooter = () => {
  const guidanceSteps = [
    'Enter Xtream/Stalker credentials or point to an M3U playlist.',
    'Load channels and let the progress screen finish.',
    'Add or update TV guides on the EPG page.',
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
    </footer>
  );
};

export default ConfigurationFooter;
