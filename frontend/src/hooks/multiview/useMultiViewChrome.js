import { useCallback, useEffect, useState } from 'react';

/**
 * How much room the Multi-View page's chrome takes, section by section.
 *
 *   rail    'open' | 'tab'          — the Multi-View tool rail, or a thin edge tab
 *   topBar  'open' | 'strip'        — presets bar, or a slim search-first strip
 *   shelf   'rows' | 'row' | 'bar'  — the Lineup shelf: three rows, one tabbed
 *                                     row, or a thin "Live now" bar
 *
 * Every section collapses on its own; collapseAll folds them all (and the
 * app sidebar) to their slimmest form for more picture without theatre mode,
 * and restoreAll puts back exactly what was open before. Persisted per
 * browser, so the wall comes back the way it was left.
 */
const STORAGE_KEY = 'mv.chrome.v1';
const DEFAULTS = { rail: 'open', topBar: 'open', shelf: 'rows', collapsedAll: false, beforeAll: null };
const SLIMMEST = { rail: 'tab', topBar: 'strip', shelf: 'bar' };

function load() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return DEFAULTS;
  }
}

// Phone-width screens start every section in its compact form; the
// viewer can still open any of them for the visit (not persisted, so the
// desktop arrangement is never overwritten by a phone session).
const NARROW_QUERY = '(max-width: 640px)';
const NARROW_DEFAULTS = { rail: 'tab', topBar: 'strip', shelf: 'row' };

function useIsNarrow() {
  const [narrow, setNarrow] = useState(() => {
    try { return window.matchMedia(NARROW_QUERY).matches; } catch { return false; }
  });
  useEffect(() => {
    let mq;
    try { mq = window.matchMedia(NARROW_QUERY); } catch { return undefined; }
    const onChange = (e) => setNarrow(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return narrow;
}

export function useMultiViewChrome({ showSidebar, setShowSidebar } = {}) {
  const [chrome, setChrome] = useState(load);
  const isNarrow = useIsNarrow();
  const [narrowState, setNarrowState] = useState(NARROW_DEFAULTS);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(chrome));
    } catch { /* private mode / storage blocked: the state just isn't kept */ }
  }, [chrome]);

  // Touching any one section ends "collapsed all": the viewer is now
  // arranging by hand, and restoring would undo what they just chose.
  const setSection = useCallback((key, value) => {
    setChrome((c) => ({ ...c, [key]: value, collapsedAll: false, beforeAll: null }));
  }, []);

  // On a phone, opening any one section ends "collapsed all" (as on desktop)
  // but leaves the stored desktop arrangement as it was before.
  const endCollapseKeepingDesktop = useCallback(() => {
    setChrome((c) => (c.collapsedAll
      ? { ...c, ...(c.beforeAll ? { rail: c.beforeAll.rail, topBar: c.beforeAll.topBar, shelf: c.beforeAll.shelf } : {}), collapsedAll: false, beforeAll: null }
      : c));
  }, []);

  const toggleRail = useCallback(() => {
    if (isNarrow) { endCollapseKeepingDesktop(); setNarrowState((n) => ({ ...n, rail: n.rail === 'open' ? 'tab' : 'open' })); return; }
    setChrome((c) => ({ ...c, rail: c.rail === 'open' ? 'tab' : 'open', collapsedAll: false, beforeAll: null }));
  }, [isNarrow, endCollapseKeepingDesktop]);
  const toggleTopBar = useCallback(() => {
    if (isNarrow) { endCollapseKeepingDesktop(); setNarrowState((n) => ({ ...n, topBar: n.topBar === 'open' ? 'strip' : 'open' })); return; }
    setChrome((c) => ({ ...c, topBar: c.topBar === 'open' ? 'strip' : 'open', collapsedAll: false, beforeAll: null }));
  }, [isNarrow, endCollapseKeepingDesktop]);
  const setShelf = useCallback((mode) => {
    if (isNarrow) { endCollapseKeepingDesktop(); setNarrowState((n) => ({ ...n, shelf: mode })); return; }
    setSection('shelf', mode);
  }, [isNarrow, setSection, endCollapseKeepingDesktop]);

  const collapseAll = useCallback(() => {
    setChrome((c) => (c.collapsedAll ? c : {
      ...c,
      ...SLIMMEST,
      collapsedAll: true,
      beforeAll: { rail: c.rail, topBar: c.topBar, shelf: c.shelf, sidebar: showSidebar !== false }
    }));
    setShowSidebar?.(false);
  }, [showSidebar, setShowSidebar]);

  const restoreAll = useCallback(() => {
    const prev = chrome.beforeAll || { rail: 'open', topBar: 'open', shelf: 'rows', sidebar: true };
    if (prev.sidebar) setShowSidebar?.(true);
    setChrome((c) => ({ ...c, rail: prev.rail, topBar: prev.topBar, shelf: prev.shelf, collapsedAll: false, beforeAll: null }));
  }, [chrome.beforeAll, setShowSidebar]);

  const toggleAll = useCallback(() => {
    if (chrome.collapsedAll) restoreAll();
    else collapseAll();
  }, [chrome.collapsedAll, collapseAll, restoreAll]);

  // "\" toggles collapse-all, unless the viewer is typing somewhere.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '\\' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      toggleAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleAll]);

  const view = isNarrow && !chrome.collapsedAll ? narrowState : chrome;
  return {
    isNarrow,
    rail: view.rail,
    topBar: view.topBar,
    shelf: view.shelf,
    collapsedAll: chrome.collapsedAll,
    toggleRail,
    toggleTopBar,
    setShelf,
    collapseAll,
    restoreAll,
    toggleAll
  };
}
