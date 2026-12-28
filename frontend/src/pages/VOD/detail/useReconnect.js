import { useRef } from 'react';

/**
 * Reconnect to the copy on screen (2026-11-26). When a copy stalls and no other working
 * account has the title (North Woods Law S1: only one account of 16 carries it), the
 * provider's hiccup usually passes: the same copy is restarted at the same spot, up to
 * MAX times within FORGET_MS. Returns false once those are used up.
 */
const MAX = 2;
const FORGET_MS = 2 * 60 * 1000;

export default function useReconnect({ setStartAt, setPlayNonce, setNotice }) {
  const tries = useRef({ n: 0, at: 0 });
  return (position, text) => {
    if (Date.now() - tries.current.at > FORGET_MS) tries.current.n = 0;
    if (tries.current.n >= MAX) return false;
    tries.current = { n: tries.current.n + 1, at: Date.now() };
    setNotice({ text });
    setStartAt(Math.max(0, Math.floor(position)));
    setPlayNonce((n) => n + 1);
    return true;
  };
}
