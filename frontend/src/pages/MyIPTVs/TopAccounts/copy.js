import { useCallback, useEffect, useRef, useState } from 'react';
import { buildCredentialsText, copyToClipboard } from '../utils';

/** One ranked account's login block, the same text the row's copy button gives. */
export const accountText = (source, rank, score) => {
  const block = buildCredentialsText(source);
  return block ? `#${rank} · score ${score}\n${block}` : '';
};

/** Every ranked account's block, in rank order, separated so they paste cleanly into notes. */
export const allText = (top, getSource) => top
  .map((a, i) => accountText(getSource(a.id), i + 1, a.score))
  .filter(Boolean)
  .join('\n\n──────────\n\n');

/** Copy, and remember which key was copied for a moment so its button can say so. */
export function useCopy() {
  const [copied, setCopied] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(async (key, text) => {
    if (!(await copyToClipboard(text))) return false;
    setCopied(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 1600);
    return true;
  }, []);
  return { copied, copy };
}

export const CopyIcon = ({ done, className = 'h-3.5 w-3.5' }) => (done ? (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className} aria-hidden="true"><path d="m5 12 5 5L20 7" strokeLinecap="round" strokeLinejoin="round" /></svg>
) : (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></svg>
));
