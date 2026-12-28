import React from 'react';
import SortMenu from '../SortMenu';
import RefreshBank from './RefreshBank';

// Page header: title, Sort all, the refresh bank and Add IPTV Source.
const PageHeader = ({
  globalSortKey,
  setGlobalSortKey,
  domainSortKeys,
  resetAllDomainSortOverrides,
  refreshBank,
  setShowAddModal,
}) => (
  <header className="flex flex-wrap items-start justify-between gap-4">
    <div>
      <h2 className="text-3xl font-semibold text-slate-100 mb-2">My IPTV Sources</h2>
      <p className="text-sm text-slate-400">
        Manage your IPTV sources and click on one to view its channels
      </p>
    </div>
    {/* Wraps rather than overflowing: the refresh bank grew a scope label,
        and this cluster (sort + refresh + add) is ~970px on its own. Without
        wrapping it pushes the whole page sideways on a narrow window. */}
    <div className="flex w-full flex-wrap items-center justify-start gap-3 sm:w-auto sm:justify-end">
      <SortMenu
        label="Sort all"
        value={globalSortKey}
        onChange={(k) => setGlobalSortKey(k)}
        onResetOverrides={
          Object.keys(domainSortKeys).length > 0 ? resetAllDomainSortOverrides : null
        }
      />
      <RefreshBank {...refreshBank} />
      <button
        onClick={() => setShowAddModal(true)}
        className="inline-flex items-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/20 px-4 py-2.5 text-sm font-semibold text-blue-100 hover:bg-blue-500/30 hover:border-blue-500/60 transition-all shadow-lg shadow-blue-900/20"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
        </svg>
        Add IPTV Source
      </button>
    </div>
  </header>
);

export default PageHeader;
