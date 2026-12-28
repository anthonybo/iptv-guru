import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { channelSearchName } from '../../utils/channelSearch';
import { ensureFontsLoaded, FONT_DISPLAY, FONT_BODY, FONT_MONO } from './slateFonts';

/**
 * Other feeds — every candidate channel for the stream playing in one
 * multi-view tile, with a quality test per feed and Swap / Add actions.
 *
 * Candidates:
 *   - a game (tile has espnEventId): search-channel in listOnly mode, so the
 *     list is exactly what Play ranks and works through (TV-guide hits,
 *     ESPN's carriers in turn, team-name matches), minus the probing.
 *   - anything else: channel-candidates, the same lookup the picker uses.
 *
 * Test reads ~5s of the feed (POST channel-candidates/quality): resolution,
 * fps, codec, bitrate and speed (media seconds per wall second — below 1×
 * the feed cannot keep up, which is lag).
 *
 * Many accounts allow one connection. Testing a feed on the account a tile
 * is already streaming from can knock that tile off, so those rows are
 * flagged and Test all skips them.
 */

function getToken() {
  return (
    localStorage.getItem('auth_token') ||
    sessionStorage.getItem('token') ||
    localStorage.getItem('token')
  );
}

const keyOf = (c) => `${c.sourceId}::${c.id}`;
const TEST_ALL_CONCURRENCY = 2;
const LIST_LIMIT = 60;

const INK = {
  text: '#e2e8f0',
  dim: '#94a3b8',
  faint: '#64748b',
  rule: 'rgba(148,163,184,0.16)',
  row: 'rgba(15,23,42,0.55)',
  accent: '#34d399',
  good: '#4ade80',
  warn: '#fbbf24',
  bad: '#f87171'
};

// Order for "best first": working feeds by height, fps, speed, bitrate;
// untested next; failures last.
function qualityRank(q) {
  if (!q || q.status === 'testing') return [1, 0, 0, 0, 0];
  if (q.status !== 'passed') return [2, 0, 0, 0, 0];
  return [0, -(q.height || 0), -(q.fps || 0), -(q.speed || 0), -(q.videoKbps || 0)];
}
const compareRank = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

const speedTone = (speed) => (speed == null ? INK.dim : speed >= 1.2 ? INK.good : speed >= 1 ? INK.warn : INK.bad);
const formatKbps = (kbps) => (kbps == null ? null : kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`);

async function readNdjson(response, onLine) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let terminal = null;
  const take = (line) => {
    if (!line.trim()) return;
    try {
      const msg = JSON.parse(line);
      if (msg.type === 'done' || msg.type === 'error') terminal = msg;
      else onLine?.(msg);
    } catch { /* ignore a malformed line */ }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      take(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  take(buffer);
  return terminal;
}

function QualityLine({ q }) {
  if (!q) return null;
  if (q.status === 'testing') {
    return (
      <span className="inline-flex items-center gap-1.5" style={{ color: INK.accent, fontFamily: FONT_MONO, fontSize: '11px' }}>
        <svg className="animate-spin" width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" opacity="0.25" />
          <path fill="currentColor" opacity="0.8" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        READING ~5s OF VIDEO…
      </span>
    );
  }
  if (q.status !== 'passed') {
    return (
      <span style={{ color: INK.bad, fontFamily: FONT_MONO, fontSize: '11px' }}>
        {q.error || 'Did not play'}
      </span>
    );
  }
  const parts = [
    q.fps ? `${q.fps % 1 === 0 ? q.fps : q.fps.toFixed(2)}fps` : null,
    q.codec ? `${String(q.codec).toUpperCase()}${q.profile ? ` ${q.profile}` : ''}` : null,
    formatKbps(q.videoKbps)
  ].filter(Boolean);
  return (
    <span className="inline-flex items-center flex-wrap" style={{ gap: '2px 10px', fontFamily: FONT_MONO, fontSize: '11px', color: INK.dim, fontVariantNumeric: 'tabular-nums' }}>
      <span style={{ fontFamily: FONT_DISPLAY, fontSize: '15px', letterSpacing: '0.06em', color: INK.text }}>
        {q.resolution && q.resolution !== 'unknown' ? q.resolution.toUpperCase() : '?'}
      </span>
      {parts.map((p) => <span key={p}>{p}</span>)}
      {q.speed != null && (
        <span title="Seconds of video received per second, including connecting. Under 1× the feed cannot keep up.">
          <span style={{ color: speedTone(q.speed) }}>{q.speed.toFixed(2)}×</span> SPEED
        </span>
      )}
    </span>
  );
}

function Badge({ children, tone = INK.dim, title }) {
  return (
    <span
      title={title}
      style={{
        fontFamily: FONT_MONO,
        fontSize: '10px',
        letterSpacing: '0.08em',
        color: tone,
        border: `1px solid ${tone}55`,
        borderRadius: '2px',
        padding: '1px 5px',
        whiteSpace: 'nowrap'
      }}
    >
      {children}
    </span>
  );
}

function ActionButton({ onClick, disabled, children, primary, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="transition"
      style={{
        fontFamily: FONT_DISPLAY,
        fontSize: '11px',
        letterSpacing: '0.14em',
        padding: '5px 10px',
        borderRadius: '2px',
        border: `1px solid ${disabled ? '#1f2632' : primary ? '#047857' : '#334155'}`,
        background: disabled ? 'rgba(255,255,255,0.03)' : primary ? '#064e3b' : 'rgba(15,23,42,0.8)',
        color: disabled ? '#475569' : primary ? '#a7f3d0' : '#cbd5e1',
        cursor: disabled ? 'not-allowed' : 'pointer'
      }}
      onMouseEnter={(ev) => { if (!disabled) ev.currentTarget.style.borderColor = primary ? '#10b981' : '#64748b'; }}
      onMouseLeave={(ev) => { if (!disabled) ev.currentTarget.style.borderColor = primary ? '#047857' : '#334155'; }}
    >
      {children}
    </button>
  );
}

const StreamFeedsDrawer = ({ stream, streams = [], canAdd = true, onSwap, onAdd, onStatusChange }) => {
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listed, setListed] = useState(0);
  const [error, setError] = useState(null);
  const [quality, setQuality] = useState({}); // key -> probe result
  const [sortBest, setSortBest] = useState(false);
  const [testingAll, setTestingAll] = useState(false);
  const [busyKey, setBusyKey] = useState(null); // row being swapped/added
  const abortRef = useRef(null);
  const testAllRef = useRef(false);

  useEffect(() => { ensureFontsLoaded(); }, []);

  const streamKey = stream ? keyOf(stream) : null;
  // What the list is for: the game, or the channel's search query. A Swap
  // changes the playing feed but not this, so results survive a swap and
  // only the "playing here" marker moves.
  const picked = stream ? String(stream.searchQuery || stream.espnEventName || stream.name || '').trim() : '';
  // A channel is looked up without the provider's prefix: "US | Reelz" as is only finds itself.
  const query = stream?.espnEventId ? picked : channelSearchName(picked);
  const anchor = stream ? `${stream.espnEventId || ''}|${query.toLowerCase()}` : null;
  const onScreen = useMemo(() => new Set(streams.map(keyOf)), [streams]);
  const busyAccounts = useMemo(() => new Set(streams.map((s) => String(s.sourceId))), [streams]);
  const isGame = Boolean(stream?.espnEventId);

  // Load candidates whenever the drawer is pointed at a different tile.
  useEffect(() => {
    if (!stream) return undefined;
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    testAllRef.current = false;
    setCandidates([]);
    setQuality({});
    setListed(0);
    setError(null);
    setLoading(true);
    setTestingAll(false);

    const token = getToken();
    (async () => {
      try {
        let list = [];
        if (stream.espnEventId) {
          const resp = await fetch('/api/live-events/search-channel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Accept: 'application/x-ndjson' },
            body: JSON.stringify({ query, espnEventId: stream.espnEventId, listOnly: true, listLimit: LIST_LIMIT }),
            signal: controller.signal
          });
          const terminal = await readNdjson(resp, (msg) => {
            if (msg.phase === 'listed') setListed(msg.listed || 0);
          });
          if (terminal?.success === false && !terminal?.candidates) {
            list = [];
          } else {
            list = terminal?.candidates || [];
          }
        } else {
          const resp = await fetch('/api/live-events/channel-candidates', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ query, limit: LIST_LIMIT }),
            signal: controller.signal
          });
          const data = await resp.json();
          if (!resp.ok || data.success === false) throw new Error(data.error || `HTTP ${resp.status}`);
          list = data.candidates || [];
        }
        // The playing feed first, then the ranked list without it.
        setCandidates([stream, ...list.filter((c) => keyOf(c) !== keyOf(stream))]);
      } catch (err) {
        if (err.name !== 'AbortError') setError(err.message || 'Could not load feeds');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
    // Re-run only for a different game/channel, not on a swap or a refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);

  const testOne = useCallback(async (c) => {
    const key = keyOf(c);
    setQuality((prev) => ({ ...prev, [key]: { status: 'testing' } }));
    try {
      const resp = await fetch('/api/live-events/channel-candidates/quality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ sourceId: c.sourceId, channelId: c.id }),
        signal: abortRef.current?.signal
      });
      const data = await resp.json();
      const result = resp.ok && data.success !== false ? data : { status: 'failed', error: data.error || `HTTP ${resp.status}` };
      setQuality((prev) => ({ ...prev, [key]: result }));
    } catch (err) {
      if (err.name === 'AbortError') return;
      setQuality((prev) => ({ ...prev, [key]: { status: 'failed', error: err.message } }));
    }
  }, []);

  // Feeds safe to probe: not on screen, not on an account a tile streams from.
  const sharesAccount = useCallback(
    (c) => !onScreen.has(keyOf(c)) && busyAccounts.has(String(c.sourceId)),
    [onScreen, busyAccounts]
  );

  const testAll = useCallback(async () => {
    // The playing feed and other on-screen feeds are skipped too: a second
    // connection to an account that is already streaming is the risk.
    const queue = candidates.filter((c) => !onScreen.has(keyOf(c)) && !sharesAccount(c) && !quality[keyOf(c)]);
    if (queue.length === 0) return;
    testAllRef.current = true;
    setTestingAll(true);
    let next = 0;
    const worker = async () => {
      while (testAllRef.current && next < queue.length) {
        const c = queue[next++];
        await testOne(c);
      }
    };
    await Promise.all(Array.from({ length: TEST_ALL_CONCURRENCY }, worker));
    testAllRef.current = false;
    setTestingAll(false);
    setSortBest(true);
  }, [candidates, quality, onScreen, sharesAccount, testOne]);

  const stopTestAll = () => { testAllRef.current = false; };

  const run = async (c, action) => {
    setBusyKey(`${action}:${keyOf(c)}`);
    try {
      await (action === 'swap' ? onSwap?.(c) : onAdd?.(c));
    } finally {
      setBusyKey(null);
    }
  };

  const tested = Object.values(quality).filter((q) => q.status === 'passed' || q.status === 'failed').length;
  const working = Object.values(quality).filter((q) => q.status === 'passed').length;
  const testing = Object.values(quality).filter((q) => q.status === 'testing').length;

  useEffect(() => {
    if (!onStatusChange) return;
    if (loading) onStatusChange({ kind: 'working', text: 'Finding feeds…' });
    else if (testing > 0) onStatusChange({ kind: 'working', text: `Testing ${testing}…` });
    else onStatusChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, testing]);

  const rows = useMemo(() => {
    const current = candidates.find((c) => keyOf(c) === streamKey);
    const rest = candidates.filter((c) => keyOf(c) !== streamKey);
    if (!sortBest) return current ? [current, ...rest] : rest;
    const sorted = rest
      .map((c, i) => ({ c, i }))
      .sort((a, b) => compareRank(qualityRank(quality[keyOf(a.c)]), qualityRank(quality[keyOf(b.c)])) || a.i - b.i)
      .map(({ c }) => c);
    return current ? [current, ...sorted] : sorted;
  }, [candidates, quality, sortBest, streamKey]);

  if (!stream) {
    return (
      <div className="p-6" style={{ fontFamily: FONT_BODY, color: INK.dim, fontSize: '13px' }}>
        Open Other feeds from a tile to compare the channels available for it.
      </div>
    );
  }

  const testableCount = candidates.filter((c) => !onScreen.has(keyOf(c)) && !sharesAccount(c)).length;

  return (
    <div className="flex flex-col h-full" style={{ fontFamily: FONT_BODY, background: '#0b1120' }}>
      {/* Header: what is being compared and the bulk controls */}
      <div style={{ padding: '14px 16px 12px', borderBottom: `1px solid ${INK.rule}` }}>
        <div style={{ fontFamily: FONT_DISPLAY, fontSize: '18px', letterSpacing: '0.06em', color: INK.text, lineHeight: 1.15 }}>
          {String(stream.espnEventName || stream.name || 'This tile').trim()}
        </div>
        <div style={{ fontSize: '12px', color: INK.dim, marginTop: 4, lineHeight: 1.45 }}>
          {isGame
            ? 'The channels Play ranks for this game, in the order it would try them.'
            : 'Other feeds of this channel across your accounts.'}
        </div>

        <div className="flex items-center flex-wrap" style={{ gap: 8, marginTop: 12 }}>
          {testingAll ? (
            <ActionButton onClick={stopTestAll} title="Stop after the feeds already being read">STOP TESTING</ActionButton>
          ) : (
            <ActionButton
              primary
              onClick={testAll}
              disabled={loading || testableCount === 0}
              title={`Read ~5s of each feed, ${TEST_ALL_CONCURRENCY} at a time. Skips feeds on accounts a tile is streaming from.`}
            >
              TEST ALL
            </ActionButton>
          )}
          <ActionButton
            onClick={() => setSortBest((v) => !v)}
            disabled={tested === 0}
            title="Working feeds by resolution, frame rate, speed and bitrate"
          >
            {sortBest ? 'RANK ORDER' : 'BEST FIRST'}
          </ActionButton>
          <span style={{ marginLeft: 'auto', fontFamily: FONT_MONO, fontSize: '11px', color: INK.dim, fontVariantNumeric: 'tabular-nums' }}>
            {loading
              ? `${listed ? `${listed} found` : 'Searching'}…`
              : `${Math.max(0, candidates.length - 1)} FEEDS · ${tested} TESTED · ${working} WORKING`}
          </span>
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto" style={{ padding: '8px 10px 16px' }}>
        {error && (
          <div style={{ color: '#fecaca', fontSize: '13px', padding: '10px 6px' }}>
            Could not load feeds: {error}
          </div>
        )}
        {!loading && !error && candidates.length <= 1 && (
          <div style={{ color: INK.dim, fontSize: '13px', padding: '10px 6px', lineHeight: 1.5 }}>
            No other feeds found for this {isGame ? 'game' : 'channel'}.
          </div>
        )}
        {loading && candidates.length === 0 && (
          <div style={{ padding: '10px 6px' }}>
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} style={{ height: 54, marginBottom: 6, background: INK.row, borderRadius: '2px', opacity: 1 - i * 0.15 }} />
            ))}
          </div>
        )}

        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((c, index) => {
            const key = keyOf(c);
            const q = quality[key];
            const isCurrent = key === streamKey;
            const isOnScreen = !isCurrent && onScreen.has(key);
            const shared = sharesAccount(c);
            const rank = isCurrent ? null : sortBest ? null : index;
            return (
              <li
                key={key}
                style={{
                  background: isCurrent ? 'rgba(16,185,129,0.07)' : INK.row,
                  border: `1px solid ${isCurrent ? 'rgba(52,211,153,0.35)' : INK.rule}`,
                  borderRadius: '2px',
                  padding: '9px 10px',
                  marginBottom: 6
                }}
              >
                <div className="flex items-start" style={{ gap: 10 }}>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 22,
                      flexShrink: 0,
                      textAlign: 'right',
                      fontFamily: FONT_MONO,
                      fontSize: '11px',
                      color: INK.faint,
                      paddingTop: 2,
                      fontVariantNumeric: 'tabular-nums'
                    }}
                  >
                    {isCurrent ? (
                      <svg width="10" height="10" viewBox="0 0 10 10" style={{ display: 'inline-block', marginTop: 2 }}>
                        <path d="M2 1.2v7.6L8.6 5z" fill={INK.accent} />
                      </svg>
                    ) : rank != null ? rank : ''}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      style={{ fontSize: '13.5px', fontWeight: 600, color: INK.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      title={String(c.name || '').trim()}
                    >
                      {String(c.name || '').trim()}
                    </div>
                    <div className="flex items-center flex-wrap" style={{ gap: '4px 6px', marginTop: 4 }}>
                      <span style={{ fontSize: '11.5px', color: INK.dim }}>{c.sourceName || `Account ${c.sourceId}`}</span>
                      {isCurrent && <Badge tone={INK.accent}>PLAYING HERE</Badge>}
                      {isOnScreen && <Badge tone="#7dd3fc">ON SCREEN</Badge>}
                      {c.epgConfirmed && <Badge tone={INK.good} title={c.epgProgram || ''}>ON THE TV GUIDE</Badge>}
                      {!c.epgConfirmed && c.broadcaster && <Badge>{String(c.broadcaster)}</Badge>}
                      {shared && (
                        <Badge tone={INK.warn} title="A tile is already streaming from this account. Many accounts allow one connection, so testing or adding this feed may stop that tile.">
                          SHARES ACCOUNT
                        </Badge>
                      )}
                    </div>
                    {c.epgProgram && !isCurrent && (
                      <div style={{ fontSize: '11.5px', color: INK.faint, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.epgProgram}>
                        Now: {c.epgProgram}
                      </div>
                    )}
                    {q && <div style={{ marginTop: 6 }}><QualityLine q={q} /></div>}
                  </div>
                  <div className="flex flex-col items-end flex-shrink-0" style={{ gap: 5 }}>
                    <ActionButton
                      onClick={() => testOne(c)}
                      disabled={q?.status === 'testing'}
                      title={shared ? 'Testing opens a connection on an account a tile is using — that tile may drop' : 'Read ~5s of this feed'}
                    >
                      {q && q.status !== 'testing' ? 'RETEST' : 'TEST'}
                    </ActionButton>
                    {!isCurrent && (
                      <div className="flex" style={{ gap: 5 }}>
                        <ActionButton
                          onClick={() => run(c, 'swap')}
                          disabled={Boolean(busyKey) || isOnScreen}
                          title="Replace this tile with this feed"
                        >
                          {busyKey === `swap:${key}` ? '…' : 'SWAP'}
                        </ActionButton>
                        <ActionButton
                          primary
                          onClick={() => run(c, 'add')}
                          disabled={Boolean(busyKey) || isOnScreen || !canAdd}
                          title={canAdd ? 'Add this feed as a new tile' : 'Multi-View is full — swap instead or remove a tile'}
                        >
                          {busyKey === `add:${key}` ? '…' : 'ADD'}
                        </ActionButton>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
};

export default StreamFeedsDrawer;
