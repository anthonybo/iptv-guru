import React from 'react';

/** Tab bar of the Add IPTV Source window: Xtream Login · MAG/Stalker · Bulk Add · EPG Sources. */
const ConfigurationTabs = ({
  activeTab, setActiveTab, isLoading, embedded,
  isXtreamAllowed, isStalkerAllowed, isBulkAllowed, isEpgAllowed
}) => {
  const tabButtonClasses = (tab) => {
    const isActive = activeTab === tab;
    return [
      'flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-150',
      'focus:outline-none focus:ring-2 focus:ring-blue-500/70 focus:ring-offset-2 focus:ring-offset-slate-950',
      isActive
        ? 'bg-blue-500/20 text-blue-100 shadow-inner ring-1 ring-inset ring-blue-400/60'
        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70',
      isLoading && !isActive ? 'cursor-not-allowed opacity-60' : '',
    ].join(' ');
  };

  return (
    <div className={`${embedded ? 'mt-2' : 'mt-8'} flex items-center gap-2 max-sm:gap-0 overflow-x-auto whitespace-nowrap border-b border-slate-800/70 pb-2`}>

      {isXtreamAllowed && (
        <button
          type="button"
          className={tabButtonClasses('xtream')}
          onClick={() => setActiveTab('xtream')}
          disabled={isLoading && activeTab !== 'xtream'}
        >
          Xtream Login
        </button>
      )}
      {isStalkerAllowed && (
        <button
          type="button"
          className={tabButtonClasses('stalker')}
          onClick={() => setActiveTab('stalker')}
          disabled={isLoading && activeTab !== 'stalker'}
        >
          MAG/Stalker
        </button>
      )}
      {isBulkAllowed && (
        <button
          type="button"
          className={tabButtonClasses('bulk')}
          onClick={() => setActiveTab('bulk')}
          disabled={isLoading && activeTab !== 'bulk'}
        >
          Bulk Add
        </button>
      )}
      {isEpgAllowed && (
        <button
          type="button"
          className={tabButtonClasses('epg')}
          onClick={() => setActiveTab('epg')}
          disabled={isLoading && activeTab !== 'epg'}
        >
          EPG Sources
        </button>
      )}
    </div>
  );
};

export default ConfigurationTabs;
