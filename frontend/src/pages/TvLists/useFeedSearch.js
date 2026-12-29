import { useEffect, useState } from 'react';
import catalog from '../../services/channelCatalogService';
import { errorText } from './api';

/** Any feed of the user's accounts by name, for channels the Guide does not have. */
export function useFeedSearch(text, sourceIds) {
  const [found, setFound] = useState({ rows: [], state: 'idle' });
  const query = text.trim();
  const sources = (sourceIds || []).join(',');
  useEffect(() => {
    if (query.length < 2) { setFound({ rows: [], state: 'idle' }); return undefined; }
    const ctrl = new AbortController();
    setFound((f) => ({ ...f, state: 'loading' }));
    const timer = setTimeout(() => {
      catalog.list({ search: query, categories: [], sources: sources ? sources.split(',').map(Number) : [], guide: null, health: [], sort: null, dir: 'asc' }, { page: 1, limit: 40, signal: ctrl.signal })
        .then((r) => setFound({ rows: r.rows, state: 'done' }))
        .catch((e) => { if (!ctrl.signal.aborted) setFound({ rows: [], state: 'failed', error: errorText(e) }); });
    }, 350);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [query, sources]);
  return found;
}
