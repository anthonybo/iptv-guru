import React from 'react';
import { formatExpDate } from './bulkAddHelpers';

// One line under a preview row with what "Check accounts" found.
export const AccountCheckLine = ({ r }) => {
  if (!r || r.state === 'stopped') return null;
  if (r.state === 'queued') return <span className="text-[11px] text-slate-600">Waiting to check</span>;
  if (r.state === 'checking') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-cyan-300/80">
        <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden>
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        Checking…
      </span>
    );
  }
  if (!r.ok) {
    // "Not checked": the server was refusing requests, so this says nothing about the account.
    return (
      <span className={`text-[11px] max-w-[16rem] truncate ${r.status === 'Not checked' ? 'text-amber-300' : 'text-rose-300'}`} title={r.error || r.status}>
        {r.status}{r.error && r.error !== r.status ? ` · ${r.error}` : ''}
      </span>
    );
  }
  const active = r.status === 'Active';
  const daysLeft = r.expDate ? Math.floor((r.expDate * 1000 - Date.now()) / 86400000) : null;
  const parts = [];
  if (r.expDate) parts.push(`exp ${formatExpDate(r.expDate)}${daysLeft >= 0 ? ` (${daysLeft}d)` : ''}`);
  else parts.push('no expiry');
  if (r.maxConnections != null) parts.push(`${r.activeConnections ?? 0}/${r.maxConnections} conn`);
  if (r.channels != null) parts.push(`${r.channels.toLocaleString()} ch`);
  else if (r.channelsPending) parts.push('counting ch…');
  else if (r.channelsSkipped) parts.push(`not counted (${r.channelsSkipped})`);
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px]" title={r.channelsError ? `Channel count unavailable: ${r.channelsError}` : undefined}>
      <span className={`font-semibold uppercase tracking-wide ${active ? 'text-emerald-300' : 'text-rose-300'}`}>
        {r.status}{r.isTrial ? ' · trial' : ''}
      </span>
      <span className={active && daysLeft !== null && daysLeft < 14 ? 'text-amber-300' : 'text-slate-400'}>
        {parts.join(' · ')}
      </span>
      <StreamVerdict r={r} />
    </span>
  );
};

// The row's test-stream result: plays, no video (why), or why it wasn't tested.
export const StreamVerdict = ({ r }) => {
  // The IPTV page's test: how many of its picks played, each channel's result on hover.
  const count = r.streamSamples ? ` ${r.streamPasses ?? 0}/${r.streamSamples}` : '';
  const tried = r.streamResults?.length
    ? r.streamResults.map((x) => `${x.name}: ${x.status === 'passed' ? `plays${x.resolution && x.resolution !== 'unknown' ? ` (${x.resolution})` : ''}` : (x.error || 'failed')}`).join('\n')
    : (r.streamChannel ? `Test stream: ${r.streamChannel}${r.streamFormat ? ` (${r.streamFormat})` : ''}` : undefined);
  if (r.streamPending) {
    const p = r.streamProgress;
    return <span className="text-slate-500">· {p?.total ? `testing streams ${p.done}/${p.total}…` : p?.stage ? `${p.stage}…` : 'testing stream…'}</span>;
  }
  if (r.stream === 'plays') {
    const partial = r.streamSamples && r.streamPasses < r.streamSamples;
    return <span className={`font-semibold ${partial ? 'text-amber-300' : 'text-emerald-300'}`} title={tried}>· plays{count}</span>;
  }
  if (r.stream === 'noVideo') {
    return <span className="font-semibold text-rose-300" title={tried}>· no video{count}{r.streamReason ? ` · ${r.streamReason}` : ''}</span>;
  }
  if (r.stream === 'notTested') {
    return <span className="text-slate-500" title={tried}>· {r.streamReason ? `${r.streamReason}, not tested` : 'stream not tested'}</span>;
  }
  return null;
};
