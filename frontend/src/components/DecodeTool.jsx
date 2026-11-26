import React, { useState } from 'react';
import iptvSourcesService from '../services/iptvSourcesService';

/**
 * "Decode" in the Add IPTV Source window, apart from its tabs. Account lists get
 * shared wrapped up, e.g. base64 of an encrypted paste.sh link; this peels the
 * layers and decrypts the paste (backend services/pasteDecode.js), and hands
 * the result to Bulk Add.
 */
const lineCount = (text) => text.split(/\r?\n/).filter((l) => l.trim()).length;

const TextBox = ({ text, label }) => (
  <pre
    aria-label={label}
    className="max-h-48 overflow-auto rounded-md border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-slate-200 whitespace-pre-wrap break-all"
  >
    {text}
  </pre>
);

export default function DecodeTool({ onSendToBulk, onClose, sendBlocked = null }) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await iptvSourcesService.decodeText(input));
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Decoding failed');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text, id) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(null), 1500);
    } catch (_err) { /* clipboard blocked: nothing to do */ }
  };

  const actions = (text, id) => (
    <div className="flex items-center justify-end gap-2">
      {sendBlocked && <span className="text-[11px] text-slate-500">{sendBlocked}</span>}
      <button
        type="button"
        onClick={() => copy(text, id)}
        className="h-7 px-2.5 rounded-md border border-slate-700 text-[11px] font-semibold text-slate-300 hover:bg-slate-800"
      >
        {copied === id ? 'Copied' : 'Copy'}
      </button>
      <button
        type="button"
        onClick={() => onSendToBulk(text)}
        disabled={Boolean(sendBlocked)}
        title={sendBlocked || undefined}
        className={`h-7 px-2.5 rounded-md border text-[11px] font-semibold ${
          sendBlocked
            ? 'border-slate-800 text-slate-600 cursor-not-allowed'
            : 'border-emerald-500/50 bg-emerald-500/[0.12] text-emerald-100 hover:bg-emerald-500/20'
        }`}
      >
        Send to Bulk Add
      </button>
    </div>
  );

  const decodedNothing = result && !result.steps.length && !result.pastes.length;
  const plain = result && !result.pastes.length && result.steps.length > 0;

  return (
    <section aria-label="Decode" className="rounded-lg border border-cyan-500/25 bg-cyan-500/[0.03] p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">Decode</div>
          <p className="mt-1 text-xs text-slate-400 leading-relaxed">
            Paste base64, an encoded link or a paste.sh link. Every layer comes off, and paste.sh pastes are decrypted with the key after their #.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close decode"
          className="shrink-0 inline-flex items-center justify-center h-7 w-7 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="aHR0cHM6Ly9wYXN0ZS5zaC9…"
        aria-label="Text to decode"
        rows={3}
        className="w-full rounded-md border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[12px] text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/50"
      />
      <div className="flex justify-end">
        <button
          type="button"
          onClick={run}
          disabled={busy || !input.trim()}
          className={`h-8 px-4 rounded-md border font-mono text-[11px] font-bold uppercase tracking-[0.16em] transition ${
            busy || !input.trim()
              ? 'border-slate-800 text-slate-600 cursor-not-allowed'
              : 'border-cyan-500/50 bg-cyan-500/[0.1] text-cyan-100 hover:bg-cyan-500/20'
          }`}
        >
          {busy ? 'Decoding…' : 'Decode'}
        </button>
      </div>

      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}

      {result && result.steps.map((step, i) => (
        <div key={`step-${i}`} className="space-y-1">
          <div className="text-[11px] text-slate-500">{i + 1}. {step.kind}</div>
          <TextBox text={step.text} label={`Step ${i + 1}: ${step.kind}`} />
        </div>
      ))}

      {result && result.pastes.map((paste) => (
        <div key={paste.url} className="space-y-1.5">
          <div className="text-[11px] text-slate-500 break-all">
            paste.sh · {paste.url.replace(/#.*/, '#…')}
            {paste.ok ? <span className="text-emerald-300"> · decrypted · {lineCount(paste.text).toLocaleString()} lines</span> : null}
          </div>
          {paste.ok ? (
            <>
              <TextBox text={paste.text} label="Decrypted paste" />
              {actions(paste.text, paste.url)}
            </>
          ) : (
            <p className="text-xs text-rose-300">Couldn't open this paste: {paste.error}</p>
          )}
        </div>
      ))}

      {plain && actions(result.text, 'decoded')}

      {decodedNothing && (
        <p className="text-xs text-slate-400">
          Nothing to decode: this isn't base64, URL encoding, hex or a paste.sh link.
        </p>
      )}
    </section>
  );
}
