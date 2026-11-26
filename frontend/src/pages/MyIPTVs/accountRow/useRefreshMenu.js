import React, { useEffect, useState } from 'react';

// The refresh menu renders in a portal (the card clips its overflow), at the
// button's position; it opens upwards when there's no room below.
export function useRefreshMenu() {
  const [refreshMenuAt, setRefreshMenuAt] = useState(null); // { top|bottom, right } | null
  const refreshMenuOpen = refreshMenuAt !== null;
  const refreshButtonRef = React.useRef(null);
  const refreshMenuRef = React.useRef(null);
  const toggleRefreshMenu = () => {
    if (refreshMenuOpen) return setRefreshMenuAt(null);
    const r = refreshButtonRef.current?.getBoundingClientRect();
    if (!r) return;
    const right = Math.max(8, window.innerWidth - r.right);
    setRefreshMenuAt(window.innerHeight - r.bottom < 240 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
  };
  useEffect(() => {
    if (!refreshMenuOpen) return undefined;
    const close = (e) => {
      if (!refreshMenuRef.current?.contains(e.target) && !refreshButtonRef.current?.contains(e.target)) setRefreshMenuAt(null);
    };
    const esc = (e) => { if (e.key === 'Escape') setRefreshMenuAt(null); };
    const gone = () => setRefreshMenuAt(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', gone, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', gone, true);
    };
  }, [refreshMenuOpen]);

  return { refreshMenuAt, setRefreshMenuAt, refreshMenuOpen, refreshButtonRef, refreshMenuRef, toggleRefreshMenu };
}

export default useRefreshMenu;
