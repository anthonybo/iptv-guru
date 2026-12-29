import React from 'react';
import { FONT_BODY, FONT_MONO } from '../slateFonts';

// Broadcaster chips — MUCH more legible
export default function CarrierChips({ e, picking, onPickBroadcaster, handlePickBroadcaster, handleCancel }) {
  const broadcasts = Array.isArray(e.broadcasts) ? e.broadcasts : [];
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      {broadcasts.length > 0 ? (
        broadcasts.map((b, idx) => {
          const chipKey = `${e.event_id}::${b}`;
          const isThisLoading = picking?.kind === 'broadcaster' && picking.id === chipKey;
          const isOtherLoading = Boolean(picking) && !isThisLoading;
          const canPick = Boolean(onPickBroadcaster);

          if (isThisLoading) {
            return (
              <span
                key={`${e.event_id}-b-${idx}`}
                className="inline-flex items-center overflow-hidden"
                style={{
                  background: 'rgba(56,189,248,0.18)',
                  border: '1px solid rgba(56,189,248,0.6)',
                  borderRadius: '2px',
                  fontFamily: FONT_BODY
                }}
              >
                <span className="inline-flex items-center gap-1.5 px-2 py-1">
                  <svg
                    className="animate-spin"
                    style={{ width: 11, height: 11, color: '#7dd3fc' }}
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                  </svg>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                      color: '#e0f2fe'
                    }}
                  >
                    {b}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={(ev) => { ev.stopPropagation(); handleCancel(); }}
                  title="Cancel this search"
                  className="px-2 py-1 transition"
                  style={{
                    background: 'rgba(239,68,68,0.5)',
                    color: '#fff',
                    borderLeft: '1px solid rgba(56,189,248,0.6)',
                    fontSize: '11px',
                    fontWeight: 700
                  }}
                  onMouseEnter={(ev) => { ev.currentTarget.style.background = 'rgba(239,68,68,0.8)'; }}
                  onMouseLeave={(ev) => { ev.currentTarget.style.background = 'rgba(239,68,68,0.5)'; }}
                >
                  ✕
                </button>
              </span>
            );
          }
          return (
            <button
              key={`${e.event_id}-b-${idx}`}
              type="button"
              onClick={(ev) => {
                ev.stopPropagation();
                if (canPick) handlePickBroadcaster(e.event_id, b);
              }}
              disabled={!canPick || isOtherLoading}
              title={canPick ? `Try ${b} — searches your IPTV catalog for this channel` : b}
              className="inline-flex items-center gap-1.5 px-2 py-1 transition"
              style={{
                fontFamily: FONT_BODY,
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.04em',
                background: isOtherLoading
                  ? 'rgba(255,255,255,0.02)'
                  : 'rgba(255,255,255,0.06)',
                border: `1px solid ${isOtherLoading ? '#1f2632' : '#2a3340'}`,
                color: isOtherLoading ? '#475569' : '#e2e8f0',
                borderRadius: '2px',
                cursor: isOtherLoading || !canPick ? 'not-allowed' : 'pointer'
              }}
              onMouseEnter={(ev) => {
                if (canPick && !isOtherLoading) {
                  ev.currentTarget.style.background = 'rgba(56,189,248,0.18)';
                  ev.currentTarget.style.borderColor = 'rgba(56,189,248,0.6)';
                  ev.currentTarget.style.color = '#e0f2fe';
                }
              }}
              onMouseLeave={(ev) => {
                if (canPick && !isOtherLoading) {
                  ev.currentTarget.style.background = 'rgba(255,255,255,0.06)';
                  ev.currentTarget.style.borderColor = '#2a3340';
                  ev.currentTarget.style.color = '#e2e8f0';
                }
              }}
            >
              <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15.536a5 5 0 010-7.072m-2.828 9.9a9 9 0 010-12.728" />
              </svg>
              {b}
            </button>
          );
        })
      ) : (Array.isArray(e.aiBroadcasts) && e.aiBroadcasts.length > 0) ? (
        <>
          {/* AI-resolved networks — tagged so it's clear
              the AI filled these in. Honest tooltip: these
              are the LIKELY carriers, not a guaranteed feed. */}
          <span
            title="Resolved by AI — the likely network(s) for this event, not a guaranteed live feed"
            className="inline-flex items-center gap-1 px-1.5 py-1"
            style={{
              fontFamily: FONT_MONO,
              fontSize: '9px',
              fontWeight: 700,
              letterSpacing: '0.1em',
              color: '#67e8f9',
              background: 'rgba(34,211,238,0.12)',
              border: '1px solid rgba(34,211,238,0.35)',
              borderRadius: '2px'
            }}
          >
            ✦ AI
          </span>
          {e.aiBroadcasts.map((b, idx) => {
            const chipKey = `${e.event_id}::${b}`;
            const isThisLoading = picking?.kind === 'broadcaster' && picking.id === chipKey;
            const isOtherLoading = Boolean(picking) && !isThisLoading;
            const canPick = Boolean(onPickBroadcaster);
            return (
              <button
                key={`${e.event_id}-ai-${idx}`}
                type="button"
                onClick={(ev) => { ev.stopPropagation(); if (canPick) handlePickBroadcaster(e.event_id, b); }}
                disabled={!canPick || isOtherLoading}
                title={canPick ? `AI-resolved — try ${b} (searches your catalog)` : b}
                className="inline-flex items-center gap-1.5 px-2 py-1 transition"
                style={{
                  fontFamily: FONT_BODY,
                  fontSize: '11px',
                  fontWeight: 700,
                  letterSpacing: '0.04em',
                  background: isOtherLoading ? 'rgba(34,211,238,0.04)' : 'rgba(34,211,238,0.10)',
                  border: `1px dashed ${isOtherLoading ? '#1f2632' : 'rgba(34,211,238,0.45)'}`,
                  color: isOtherLoading ? '#475569' : '#a5f3fc',
                  borderRadius: '2px',
                  cursor: isOtherLoading || !canPick ? 'not-allowed' : 'pointer'
                }}
                onMouseEnter={(ev) => {
                  if (canPick && !isOtherLoading) {
                    ev.currentTarget.style.background = 'rgba(34,211,238,0.22)';
                    ev.currentTarget.style.borderColor = 'rgba(34,211,238,0.7)';
                    ev.currentTarget.style.color = '#e0f7ff';
                  }
                }}
                onMouseLeave={(ev) => {
                  if (canPick && !isOtherLoading) {
                    ev.currentTarget.style.background = 'rgba(34,211,238,0.10)';
                    ev.currentTarget.style.borderColor = 'rgba(34,211,238,0.45)';
                    ev.currentTarget.style.color = '#a5f3fc';
                  }
                }}
              >
                {isThisLoading ? (
                  <svg className="animate-spin" style={{ width: 11, height: 11 }} fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                ) : (
                  <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15.536a5 5 0 010-7.072m-2.828 9.9a9 9 0 010-12.728" />
                  </svg>
                )}
                {b}
              </button>
            );
          })}
        </>
      ) : (
        <span
          className="inline-flex items-center gap-1.5 px-2 py-1"
          style={{
            fontFamily: FONT_MONO,
            fontSize: '10px',
            color: '#475569',
            fontStyle: 'italic',
            letterSpacing: '0.05em'
          }}
        >
          No broadcaster data
        </span>
      )}
    </div>
  );
}
