import { useEffect } from 'react';
import { SEARCH_ICON } from '../../components/MultiView/panelIcons';

/** Keeps the drawers in step with the page: theatre mode, the dock's counts, the channel picker. */
export default function usePanelSync({
  isTheatreMode, panels, openPanel, closePanel, setPanelStatus, blacklistedChannels, favorites, streams, pickerState
}) {
  // Close all panels when theatre mode flips on — they'd be invisible
  // anyway, and stale open state would resurface them on exit.
  useEffect(() => {
    if (isTheatreMode) {
      panels.panels.forEach((p) => closePanel(p.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTheatreMode]);

  // Mirror static counts into panel status so the taskbar chip stays
  // in sync for panels that don't manage their own status (blacklist,
  // favorites, layout). setPanelStatus is idempotent so these can
  // safely fire every render without triggering re-render loops.
  useEffect(() => {
    setPanelStatus('blacklist', { kind: 'idle', text: `${blacklistedChannels.length} entries` });
  }, [blacklistedChannels.length, setPanelStatus]);
  useEffect(() => {
    setPanelStatus('favorites', { kind: 'idle', text: `${favorites.length} saved` });
  }, [favorites.length, setPanelStatus]);
  useEffect(() => {
    setPanelStatus('layout', { kind: 'idle', text: `${streams.length} tile${streams.length === 1 ? '' : 's'}` });
  }, [streams.length, setPanelStatus]);

  // Mirror the picker hook's isOpen into the panel manager so the
  // picker's openForQuery / openForStream / openEmpty calls (which
  // each setIsOpen(true) internally) automatically pop the drawer.
  // When the picker hook's isOpen flips false (close was called), we
  // also close the drawer — the picker's own X is the only path that
  // does this, since the modal no longer has its own close button.
  const pickerHookIsOpen = pickerState.isOpen;
  useEffect(() => {
    if (pickerHookIsOpen) {
      openPanel('search', {
        title: 'Search',
        spineColor: 'cyan',
        icon: SEARCH_ICON
      });
    }
    // We don't auto-close on isOpen→false here because that case
    // would conflict with the user's own minimize-via-drawer-chrome.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerHookIsOpen]);
}
