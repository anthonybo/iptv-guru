import React, { useEffect, useState } from 'react';
import { blockedOf, onBlockedChange, unblock } from '../../utils/player/startVideo';

/** Why the browser would not start this video as asked: null, 'sound' or 'play'. */
export function useStartBlocked(video) {
  const [blocked, setBlocked] = useState(null);
  useEffect(() => {
    setBlocked(blockedOf(video));
    return video ? onBlockedChange(video, () => setBlocked(blockedOf(video))) : undefined;
  }, [video]);
  return blocked;
}

/** The one tap an iPhone wants before it plays, or plays with sound. */
export default function PlayerTapPrompt({ video, blocked, muted }) {
  if (!blocked) return null;
  return (
    <div className={`pointer-events-none absolute inset-0 z-[25] flex justify-center ${blocked === 'play' ? 'items-center' : 'items-start pt-12'}`}>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); unblock(video, muted); }}
        className="pointer-events-auto h-11 rounded-full bg-white px-5 text-[15px] font-semibold text-slate-950 shadow-lg shadow-black/50"
      >
        {blocked === 'play' ? 'Tap to play' : 'Tap for sound'}
      </button>
    </div>
  );
}
