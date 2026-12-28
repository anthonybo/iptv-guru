import { lazy } from 'react';

const FLAG = 'lazyPage-reloaded';

/**
 * React.lazy for a page, with recovery (review, 2026-11-26). A page's code is fetched the first
 * time it opens; if that fails (a rebuild renamed the files while this tab was open, or the
 * network blipped) it tries again after a second, then reloads the app once to get the new file
 * names. Without this the whole app fell to the error screen. A failure right after that reload
 * is real and reaches the error boundary.
 */
export default function lazyPage(load, { wait = 1000, reload = () => window.location.reload() } = {}) {
  return lazy(() => load()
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
}
