import React from 'react';
import { showToast } from '../../../components/Toast';

/**
 * Forwards local notification state to the global ToastContainer so
 * all status feedback in the app uses the same broadcast-monitor
 * chyron treatment instead of two separate inline implementations.
 * Each notification object triggers one showToast(...) call; the
 * onConsumed callback resets the local state so the next notification
 * (potentially identical content) fires again cleanly.
 *
 * Duration mapping: warnings/errors stay 5s, info 4s, success 3s —
 * matches the legacy inline behaviour callers expect.
 */
function NotificationBridge({ notification, onConsumed }) {
  React.useEffect(() => {
    if (!notification) return;
    const durationMs =
      notification.type === 'error' ? 6000
      : notification.type === 'warning' ? 5000
      : notification.type === 'info' ? 4000
      : 3000;
    showToast(
      notification.message,
      notification.type,
      durationMs,
      notification.action || null
    );
    onConsumed();
    // We want this to refire whenever a new notification object lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notification]);
  return null;
}

export default NotificationBridge;
