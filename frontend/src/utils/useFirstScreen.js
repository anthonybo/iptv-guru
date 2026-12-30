import { startTransition, useEffect, useState } from 'react';

/**
 * How many rows of a long list to draw: a screenful with the page, so the page opens at once, and
 * all of them right after, without holding up clicks.
 */
export default function useFirstScreen(rows = 30) {
  const [limit, setLimit] = useState(rows);
  useEffect(() => {
    const timer = setTimeout(() => startTransition(() => setLimit(Infinity)), 50); // after the page is on screen
    return () => clearTimeout(timer);
  }, []);
  return limit;
}
