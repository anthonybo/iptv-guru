import React, { useEffect, useRef, useState } from 'react';
import StreamPlayer from './StreamPlayer';

/**
 * Seamless copy switch (2026-11-26). When the source changes mid-playback (a
 * copy stalls, or you pick another), the current copy keeps playing while the
 * next loads hidden and muted at the same spot; they swap once the new one is
 * actually playing. Before, the player went black for the 2-4 s a cold start
 * takes. HANDOFF_MAX_MS caps the wait: if the next copy never starts, it is
 * shown anyway (with its own error).
 */
const HANDOFF_MAX_MS = 8000;

export default function HandoffPlayer({ src, startAt = 0, onProgress, onHeightChange, onStuck, ...rest }) {
  const [shown, setShown] = useState({ src, startAt });
  const [pending, setPending] = useState(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    if (src === shownRef.current.src) return undefined;
    if (!shownRef.current.src) { setShown({ src, startAt }); return undefined; }
    setPending({ src, startAt });
    const t = setTimeout(() => { setShown({ src, startAt }); setPending(null); }, HANDOFF_MAX_MS);
    return () => clearTimeout(t);
    // startAt travels with the src it belongs to
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const promote = () => setPending((p) => { if (p) setShown(p); return null; });

  return (
    <div className="relative">
      <StreamPlayer
        key={shown.src}
        {...rest}
        src={shown.src}
        startAt={shown.startAt}
        onProgress={onProgress}
        onHeightChange={onHeightChange}
        onStuck={pending ? undefined : onStuck}
      />
      {pending && (
        <div className="pointer-events-none absolute inset-x-0 top-0 opacity-0" aria-hidden="true">
          <StreamPlayer key={pending.src} {...rest} src={pending.src} startAt={pending.startAt} muted onReady={promote} onStuck={onStuck} />
        </div>
      )}
    </div>
  );
}
