import React from 'react';
import { countInputSignals } from './bulkAddHelpers';
import { FORMAT_EXAMPLES, FormatExampleCard } from './FormatExamples';

// Decode lives in the window's header (AddSourceModal), easy to forget (2026-12-11). This
// asks it to open, from where the paste is.
export const OPEN_DECODE_EVENT = 'bulkadd:open-decode';
const openDecode = () => window.dispatchEvent(new CustomEvent(OPEN_DECODE_EVENT));

/** A paste.sh link, or one long base64-looking blob with no URLs: needs Decode, not Parse. */
export const looksEncoded = (text) => {
  const t = text.trim();
  if (/paste\.sh\//i.test(t)) return true;
  return t.length >= 120 && !/https?:\/\//i.test(t) && /^[A-Za-z0-9+/=\s]+$/.test(t);
};

// The paste box: format drawer, Default Server, the sources textarea and Parse / Check.
const EditPanel = ({
  rawText, setRawText, defaultPortal, setDefaultPortal, parsed, hasPreview, parsing,
  showFormatExamples, setShowFormatExamples, handleReparse, handleParse, handleParseAndCheck,
}) => {
  // Live recognition signals — pure functions of rawText. Updates
  // every keystroke; cheap regex sweeps so this is fine inline.
  const signals = countInputSignals(rawText);
  const hasContent = rawText.trim().length > 0;

  // "User clicked Parse but parser returned nothing recognizable."
  // Detected from existing state (no new state needed): parse ran,
  // result was empty in BOTH entries and errors.
  const parsedNothing =
    parsed && parsed.entries.length === 0 && parsed.errors.length === 0 && hasContent;

  return (
    <section className="space-y-4">
      {/* ── HEADER STRIP ─────────────────────────────────────────
          Mono-caps section label + plain-English subtitle on the
          left; help-toggle chip on the right. The chip opens the
          format drawer below. Visually quieter than the prior
          `text-lg font-semibold` heading — the textarea is the
          star of the show, not the header. */}
      <div className="flex items-end justify-between gap-3 pb-2 border-b border-slate-800/80">
        <div className="min-w-0">
          <div className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-500">
            Input · raw sources
          </div>
          <div className="mt-1 text-[13px] text-slate-300">
            Paste any mix of Xtream accounts, MAG/Stalker portals, or bulk MAC lists. Each line is auto-detected.
            {' '}
            <button type="button" onClick={openDecode} className="text-amber-300 hover:text-amber-200 underline underline-offset-2 decoration-amber-400/50">
              Encoded paste? Decode it
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowFormatExamples((v) => !v)}
          aria-expanded={showFormatExamples}
          className={`flex-shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border transition ${
            showFormatExamples
              ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
              : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-cyan-200 hover:border-cyan-500/30'
          }`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
            <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em]">
            {showFormatExamples ? 'Hide formats' : 'View formats'}
          </span>
        </button>
      </div>

      {looksEncoded(rawText) && (
        <div role="note" className="flex items-center gap-3 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
          <span className="flex-1">This looks encoded (a paste.sh link or base64), so Parse won&apos;t find accounts in it. Decode turns it into a list.</span>
          <button type="button" onClick={openDecode} className="h-7 px-3 rounded-md bg-amber-400/90 text-slate-950 font-semibold hover:bg-amber-300">
            Open Decode
          </button>
        </div>
      )}

      {/* ── FORMAT REFERENCE DRAWER ──────────────────────────────
          Bouncy slide-down using the existing `mv-anim-palette-in`
          keyframes. Each example is a self-contained card with
          its own Copy button so the user can grab the syntax
          without retyping. Closed by default — out of the way. */}
      {showFormatExamples && (
        <div className="mv-anim-palette-in rounded-lg border border-slate-800/80 bg-slate-900/40 p-3 space-y-2">
          <div className="flex items-center gap-2 pb-1.5 mb-1 border-b border-slate-800/60">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-3.5 h-3.5 text-cyan-300/70">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
            </svg>
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-500">
              Supported formats — click Copy to grab a starter template
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {FORMAT_EXAMPLES.map((ex, i) => (
              <FormatExampleCard key={i} label={ex.label} sample={ex.sample} tone={ex.tone} />
            ))}
          </div>
        </div>
      )}

      {/* ── DEFAULT SERVER STRIP ─────────────────────────────────
          Sits ABOVE the textarea as a compact header strip: the
          server used for lines below that don't name one, bare MAC
          lines (as a Stalker portal) and bare user:pass lines (as
          an Xtream server). */}
      <div className="rounded-md border border-violet-500/20 bg-violet-500/[0.04] overflow-hidden">
        <div className="flex items-stretch">
          <div className="flex items-center gap-2 px-3 py-2 border-r border-violet-500/15 bg-violet-500/[0.05]">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-3.5 h-3.5 text-violet-300/80 flex-shrink-0">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2a4 4 0 014-4h4m0 0l-3-3m3 3l-3 3M5 7h14v12H5V7z" />
            </svg>
            <div className="leading-tight">
              <div className="font-mono text-[9px] font-bold uppercase tracking-[0.22em] text-violet-200/90">
                Default Server
              </div>
              <div className="font-mono text-[9px] uppercase tracking-[0.16em] text-violet-400/60">
                for MAC or user:pass lines
              </div>
            </div>
          </div>
          <input
            type="text"
            placeholder="http://server.tv:8080  (optional)"
            value={defaultPortal}
            onChange={(e) => setDefaultPortal(e.target.value)}
            className="flex-1 bg-transparent px-3 py-2 text-[12.5px] font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
          />
        </div>
      </div>

      {/* ── SOURCES TERMINAL ────────────────────────────────────
          The textarea is the actual workspace. Custom border so
          it reads as a code terminal: dark plate, mono content,
          cyan-tinted edge when there's recognizable content, and
          a live counter overlay in the bottom-right corner. */}
      <div className={`relative rounded-md border bg-slate-950 transition-colors overflow-hidden ${
        parsedNothing
          ? 'border-rose-500/40 shadow-[0_0_0_3px_rgba(244,63,94,0.06)]'
          : signals.urls + signals.macs > 0
            ? 'border-cyan-500/30 shadow-[0_0_0_3px_rgba(34,211,238,0.05)]'
            : 'border-slate-800'
      }`}>
        {/* Top rail — terminal-style chrome strip. */}
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800/80 bg-slate-900/40">
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500/40" />
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400/40" />
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/40" />
            <span className="ml-2 font-mono text-[9px] uppercase tracking-[0.22em] text-slate-600">
              sources.txt
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
            <span className="text-slate-500">
              {signals.lines}<span className="text-slate-700"> lines</span>
            </span>
            {signals.urls > 0 && (
              <>
                <span className="text-slate-800">·</span>
                <span className="text-sky-300/90">
                  {signals.urls}<span className="text-sky-500/60"> URL{signals.urls === 1 ? '' : 's'}</span>
                </span>
              </>
            )}
            {signals.macs > 0 && (
              <>
                <span className="text-slate-800">·</span>
                <span className="text-violet-300/90">
                  {signals.macs}<span className="text-violet-500/60"> MAC{signals.macs === 1 ? '' : 's'}</span>
                </span>
              </>
            )}
          </div>
        </div>

        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          rows={12}
          spellCheck={false}
          placeholder={'# Paste any mix — auto-detected line-by-line\n\nhttp://server1/get.php?username=u1&password=p1&type=m3u_plus\nhttp://server1/get.php?username=u2&password=p2&type=m3u_plus\n\nPortal ➤ http://portal/c/\nMac    ➤ 00:1A:79:AA:BB:CC\n\n[MAC] ✔ 00:1A:79:11:22:33'}
          className="w-full bg-transparent px-3.5 py-3 text-[12.5px] font-mono leading-relaxed text-slate-100 placeholder:text-slate-700 focus:outline-none resize-y min-h-[14rem]"
        />
      </div>

      {/* ── COULDN'T-RECOGNIZE WARNING ──────────────────────────
          Fires when the user clicked Parse but the parser found
          zero entries AND zero errors — the prior silent-fail
          mode. Inline rose card with the diagnosis + a quick
          link to the format drawer. */}
      {parsedNothing && (
        <div className="mv-anim-palette-in rounded-md border border-rose-500/40 bg-rose-500/[0.06] px-3 py-2.5 flex items-start gap-2.5">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4 text-rose-300 flex-shrink-0 mt-0.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0 3v.008m9-3.758a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-rose-200">
              Couldn't recognize any sources in that input
            </div>
            <div className="mt-1 text-[12px] text-rose-200/80">
              The parser scanned your input and didn't find any Xtream URLs, Stalker portals, or MAC lines.
              {' '}
              <button
                type="button"
                onClick={() => setShowFormatExamples(true)}
                className="underline decoration-rose-500/50 hover:decoration-rose-300 text-rose-100"
              >
                Show supported formats
              </button>
              {' '}or try one of the templates above.
            </div>
          </div>
        </div>
      )}

      {/* ── ACTION FOOTER ───────────────────────────────────────
          Mono caps live tally on the left; emerald Parse CTA on
          the right with a clear "Parse N lines →" call. The CTA
          gets an inner glow when enabled so it reads as the
          primary action. Disabled state is flat with a tooltip. */}
      <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-800/60">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">
          {hasContent ? (
            <>
              Ready to parse
              <span className="text-slate-700"> · </span>
              <span className="text-slate-300 tabular-nums normal-case tracking-normal">
                {signals.lines} non-empty line{signals.lines === 1 ? '' : 's'}
              </span>
            </>
          ) : (
            <span className="text-slate-600">Paste sources above to begin</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hasPreview && (
            <button
              type="button"
              onClick={handleReparse}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-slate-800 bg-slate-900/60 text-slate-400 hover:bg-slate-900 hover:text-slate-200 transition font-mono text-[10px] font-bold uppercase tracking-[0.16em]"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={handleParseAndCheck}
            disabled={parsing || !hasContent}
            title={!hasContent ? 'Paste some sources to check.' : 'Parse, then look up each account: status, expiry, connections and channel count. Nothing is added.'}
            className={`inline-flex items-center gap-2 h-9 px-4 rounded-md border transition ${
              !hasContent || parsing
                ? 'border-slate-800 bg-slate-900/40 text-slate-700 cursor-not-allowed'
                : 'border-cyan-500/40 bg-cyan-500/[0.08] text-cyan-100 hover:bg-cyan-500/15 hover:border-cyan-400/60'
            }`}
          >
            <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em]">Check accounts</span>
          </button>
          <button
            type="button"
            onClick={handleParse}
            disabled={parsing || !hasContent}
            title={!hasContent ? 'Paste some sources to parse.' : undefined}
            className={`inline-flex items-center gap-2 h-9 px-4 rounded-md border transition ${
              parsing
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200 cursor-wait'
                : !hasContent
                  ? 'border-slate-800 bg-slate-900/40 text-slate-700 cursor-not-allowed'
                  : 'border-emerald-500/50 bg-emerald-500/[0.12] text-emerald-100 hover:bg-emerald-500/20 hover:border-emerald-400/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_0_18px_-4px_rgba(16,185,129,0.5)]'
            }`}
          >
            {parsing ? (
              <>
                <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em]">Parsing…</span>
              </>
            ) : (
              <>
                <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em]">
                  {hasContent ? `Parse ${signals.lines} line${signals.lines === 1 ? '' : 's'}` : 'Parse'}
                </span>
                <svg className="w-3.5 h-3.5 transition group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
};

export default EditPanel;
