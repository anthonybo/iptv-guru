import { useEffect, useState } from 'react';

/** Phones (2026-11-28): Tailwind's sm breakpoint is 640px, so below it is a phone. */
export const PHONE_QUERY = '(max-width: 639px)';

/** True while the media query matches; follows rotation and window resizes. */
export default function useMediaQuery(query) {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return undefined;
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [query]);
  return matches;
}
