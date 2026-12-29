import { useInsertionEffect, useMemo, useRef } from 'react';

/**
 * The same functions on every render, each calling the newest version of its handler.
 * A memoized child then neither redraws because a handler was recreated, nor calls an old
 * one. A handler that is missing stays null, because tiles hide the button for those.
 */
export default function useStableHandlers(handlers) {
  const latest = useRef(handlers);
  // Before any effect of this commit, so a child's effect already gets the new ones.
  useInsertionEffect(() => { latest.current = handlers; });

  const present = Object.keys(handlers).filter((k) => typeof handlers[k] === 'function').join(',');
  const all = Object.keys(handlers).join(',');
  return useMemo(() => {
    const has = new Set(present.split(','));
    return Object.fromEntries(all.split(',').map((k) => [
      k, has.has(k) ? (...args) => latest.current[k]?.(...args) : null
    ]));
  }, [present, all]);
}
