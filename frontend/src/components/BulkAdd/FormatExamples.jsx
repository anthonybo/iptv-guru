import React, { useState } from 'react';
import { copyToClipboard } from '../../utils/copyToClipboard';

// ─── Edit-panel sub-components ─────────────────────────────────────

/**
 * FormatExampleCard — single supported-format reference card. Header
 * label, mono code block, hover-revealed Copy button. Used in the
 * collapsible format drawer.
 */
export const FormatExampleCard = ({ label, sample, tone = 'cyan' }) => {
  const [copied, setCopied] = useState(false);
  const TONES = {
    cyan:    { label: 'text-cyan-300/90',    border: 'border-cyan-500/20',    glow: 'rgba(34,211,238,0.18)' },
    emerald: { label: 'text-emerald-300/90', border: 'border-emerald-500/20', glow: 'rgba(16,185,129,0.18)' },
    violet:  { label: 'text-violet-300/90',  border: 'border-violet-500/20',  glow: 'rgba(167,139,250,0.18)' },
    sky:     { label: 'text-sky-300/90',     border: 'border-sky-500/20',     glow: 'rgba(56,189,248,0.18)' },
    amber:   { label: 'text-amber-300/90',   border: 'border-amber-500/20',   glow: 'rgba(251,191,36,0.18)' }
  };
  const t = TONES[tone] || TONES.cyan;

  const handleCopy = async () => {
    if (!(await copyToClipboard(sample))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className={`group/fmt relative rounded-md border ${t.border} bg-slate-950 overflow-hidden`} style={{ boxShadow: `inset 0 1px 0 ${t.glow}` }}>
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-slate-800/60 bg-slate-900/40">
        <span className={`font-mono text-[9px] font-bold uppercase tracking-[0.22em] ${t.label}`}>
          {label}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase tracking-[0.16em] transition ${
            copied
              ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
              : 'bg-slate-900/60 text-slate-500 border border-slate-800 hover:bg-slate-800 hover:text-slate-200'
          }`}
        >
          {copied ? (
            <>
              <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              Copied
            </>
          ) : (
            <>
              <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-slate-200 whitespace-pre overflow-x-auto [scrollbar-width:thin] [scrollbar-color:rgb(51_65_85)_transparent]">
        {sample}
      </pre>
    </div>
  );
};

// Static reference for the format drawer. Keeping these here (not
// inside the component) so they don't re-create on every render.
export const FORMAT_EXAMPLES = [
  {
    label: 'Standard M3U URL',
    tone: 'sky',
    sample: 'http://host:port/get.php?username=alice&password=hunter2&type=m3u_plus'
  },
  {
    label: 'Portal + labeled credentials',
    tone: 'cyan',
    sample: 'Portal: http://host:8080\nUsername: alice | Password: hunter2\nUsername: bob   | Password: sw0rdf1sh'
  },
  {
    label: 'Column list',
    tone: 'emerald',
    sample: 'canal-pro.xyz:8080    alice:hunter2    0/3    Active\ncanal-pro.xyz:8080    bob:sw0rdf1sh    1/3    Active'
  },
  {
    label: 'Stalker block',
    tone: 'violet',
    sample: 'Real ➤  Some Provider\nPortal ➤ http://portal:8080/c/\nMac    ➤ 00:1A:79:AA:BB:CC'
  },
  {
    label: 'Account list (uses Default Server)',
    tone: 'sky',
    sample: 'alice:hunter2\nbob:sw0rdf1sh\ncarol@pa55word'
  },
  {
    label: 'Bare MAC list (uses Default Server)',
    tone: 'amber',
    sample: '[MAC] ✔ 00:1A:79:11:22:33\n[MAC] ✔ 00:1A:79:44:55:66\n[MAC] ✔ 00:1A:79:77:88:99'
  }
];
