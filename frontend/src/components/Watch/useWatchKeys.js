import { useEffect } from 'react';

/**
 * Watch page keyboard: reads the latest handlers from `keyState.current` so the
 * listener is attached once.
 */
export default function useWatchKeys(keyState, { setFeedsOpen, setMenuOpen, setGuideHidden, setConfirmKey, setHi }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const s = keyState.current;
      if (!s.active) return;
      switch (e.key) {
        case 'ArrowDown': s.move(1); break;
        case 'ArrowUp': s.move(-1); break;
        case 'Enter': if (s.previewing) s.tune(s.hiCh); else return; break;
        case 'PageDown': s.flip(1); break;
        case 'PageUp': s.flip(-1); break;
        case 'f': case 'F': setFeedsOpen(o => !o); setMenuOpen(false); break;
        case 'w': case 'W': s.addToWall(); break;
        case 'g': case 'G': setGuideHidden(h => !h); break;
        case ' ': s.togglePause(); break;
        case 'm': case 'M': s.toggleMute(); break;
        case 'p': case 'P': s.togglePip(); break;
        case 'Escape':
          if (s.feedsOpen || s.menuOpen) { setFeedsOpen(false); setMenuOpen(false); setConfirmKey(null); }
          else if (s.previewing) setHi(null);
          else if (!document.fullscreenElement) s.onBack?.();
          break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
