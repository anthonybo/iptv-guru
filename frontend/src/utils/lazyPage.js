import { createElement, lazy, useState } from 'react';

const FLAG = 'lazyPage-reloaded';

/**
 * React.lazy for a page, with recovery (review, 2026-11-26). A page's code is fetched the first
 * time it opens; if that fails (a rebuild renamed the files while this tab was open, or the
 * network blipped) it tries again after a second, then reloads the app once to get the new file
 * names. Without this the whole app fell to the error screen. A failure right after that reload
 * is real and reaches the error boundary.
 */
export default function lazyPage(load, { wait = 1000, reload = () => window.location.reload() } = {}) {
  const Page = lazy(() => load()
    .catch(() => new Promise((r) => setTimeout(r, wait)).then(load))
    .then((m) => {
      try { sessionStorage.removeItem(FLAG); } catch (_) { /* storage off: fine */ }
      return m;
    })
    .catch((e) => {
      let again = false;
      try { again = sessionStorage.getItem(FLAG) === '1'; sessionStorage.setItem(FLAG, '1'); } catch (_) { again = true; }
      if (again) throw e;
      reload();
      return new Promise(() => {}); // the page is going away
    }));
  // Fetched ahead, it is shown directly: going through lazy, React would put the placeholder up even
  // for code that is there, and keep it for 300 ms.
  let ready = null;
  const Shown = (props) => { const [C] = useState(() => ready || Page); return createElement(C, props); };
  Shown.preload = () => load().then((m) => { ready = m.default; }).catch(() => {}); // failing is for when it is opened
  return Shown;
}

/**
 * Fetches pages before they are opened, one at a time while the browser has nothing to do, so the
 * first click on one doesn't wait for its code. After the start, not part of it: that is why each
 * page is its own file. Returns a function that stops it.
 */
export function preloadPages(pages, { after = 2500, idle = window.requestIdleCallback || ((f) => setTimeout(f, 300)) } = {}) {
  if (navigator.connection?.saveData) return () => {};
  let stopped = false;
  const next = ([page, ...rest]) => { if (page && !stopped) idle(() => { if (!stopped) page.preload().then(() => next(rest)); }); };
  const timer = setTimeout(() => next(pages), after);
  return () => { stopped = true; clearTimeout(timer); };
}
