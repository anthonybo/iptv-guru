import React, { useState } from 'react';
import { copyToClipboard } from '../../utils/copyToClipboard';

/**
 * Live chatter: X turned down the saved login (2026-11-28). Shown above the feed, even while
 * older posts are still listed, with the one command that renews it (backend/scripts/xLogin.js
 * reads the x.com login from Chrome into backend/.env and restarts the backend). The backend
 * sends the command with its own path, so it works from any folder.
 */
export default function XLoginBanner({ command }) {
  const [copied, setCopied] = useState(false);
  const cmd = command || 'npm run x-login --prefix backend';
  const copy = async () => {
    if (!(await copyToClipboard(cmd))) return; // select it by hand
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div role="alert" className="mb-2.5 rounded-md border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2.5">
      <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-amber-300">X sign-in expired</p>
      <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
        No new posts until it's renewed. Log in at <span className="text-slate-200">x.com</span> in Chrome, then run this
        in a terminal:
      </p>
      <div className="mt-2 flex items-start gap-2">
        <code className="min-w-0 flex-1 select-all break-all rounded bg-black/40 px-2 py-1.5 font-mono text-[11px] text-cyan-300">{cmd}</code>
        <button type="button" onClick={copy} className="shrink-0 rounded px-2 py-1.5 text-[11px] font-semibold text-cyan-300 ring-1 ring-cyan-400/30 hover:bg-cyan-400/10">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}
