import React, { useEffect, useRef, useState } from 'react';
import EditCredentialsModal from './EditCredentialsModal';
import {
  ACCOUNT_GRID_TEMPLATE,
  getAccountHealth,
  getAccountLabel,
  formatExpDate,
  daysUntilExp,
  formatRelativeTime,
  formatAbsoluteTime,
  formatDuration,
  lastSourceCheckAt,
  locationLabel,
  buildCredentialsText,
  copyToClipboard,
} from './utils';
import { HealthDot, TONE, Placeholder, NumCell, EpgStatusDot } from './accountRow/parts';
import { useRefreshMenu } from './accountRow/useRefreshMenu';
import { useBundledEpg } from './accountRow/useBundledEpg';
import AccountDetails from './accountRow/AccountDetails';
import StreamsCell from './accountRow/StreamsCell';
import ActionStrip from './accountRow/ActionStrip';
import RefreshingBanner from './accountRow/RefreshingBanner';

const AccountRow = ({
  source,
  refreshStatus,
  testResult,
  onEdit,
  onDelete,
  onViewChannels,
  onRefreshAccountInfo,
  // (source, mode) → a server-side refresh of just this account:
  // mode is all | channels | movies | series.
  onRefreshSource,
  onEditCredentials,
  onTestStreams,
  onShowDiagnostics,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [isEditingNickname, setIsEditingNickname] = useState(false);
  const [nickname, setNickname] = useState(source.nickname || source.name || '');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // The refresh menu renders in a portal (the card clips its overflow), at the
  // button's position; it opens upwards when there's no room below.
  const refreshMenu = useRefreshMenu();
  const [isTesting, setIsTesting] = useState(false);
  // Locks the Delete button while the request is in flight. Without
  // this, the parent's notification toast was the only feedback and
  // the button stayed clickable — users (rightly) hammered it because
  // nothing on the row changed for ~1s after the click. Each click
  // fired another DELETE on the backend; logs showed `Deleted source
  // X for user Y` repeating 5-6× per attempt.
  const [isDeleting, setIsDeleting] = useState(false);
  // Live elapsed-time counter while the row is refreshing — gives the
  // user something to watch instead of staring at a frozen icon and
  // wondering "did this actually do anything?". Resets when the
  // refresh ends.
  const [refreshElapsedMs, setRefreshElapsedMs] = useState(0);
  // True when this row is doing refresh work — either the local
  // ActionButton state (single-source click) OR the page-level
  // sourceRefreshStatus marker (used by both flows now).
  const isRefreshActive = isRefreshing || refreshStatus === 'loading';

  useEffect(() => {
    if (!isRefreshActive) {
      setRefreshElapsedMs(0);
      return undefined;
    }
    const startedAt = Date.now();
    setRefreshElapsedMs(0);
    const id = setInterval(() => {
      setRefreshElapsedMs(Date.now() - startedAt);
    }, 250);
    return () => clearInterval(id);
  }, [isRefreshActive]);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef(null);
  const [showEditCredentials, setShowEditCredentials] = useState(false);
  const [credentials, setCredentials] = useState({
    url: source.url || '',
    username: source.username || '',
    password: source.password || '',
  });

  // Bundled-EPG state (post-035) — optimistic status + refresh handler.
  const { bundledEpgView, isRefreshingBundledEpg, handleRefreshBundledEpg } = useBundledEpg(source);

  const health = getAccountHealth(source, refreshStatus, testResult);
  const accentRail = {
    ok: 'before:bg-emerald-500/60',
    warn: 'before:bg-amber-500/60',
    error: 'before:bg-red-500/60',
    loading: 'before:bg-blue-500/60',
    unknown: 'before:bg-slate-700',
  }[health];

  const channelCount = source.channel_count || 0;
  const expFormatted = formatExpDate(source.exp_date);
  const daysLeft = daysUntilExp(source.exp_date);
  const expTone = daysLeft === null ? 'muted' : daysLeft < 0 ? 'error' : daysLeft <= 7 ? 'warn' : 'default';

  // "Last refresh" timestamp with fallbacks. Bulk-added sources don't
  // populate last_refresh_attempt / last_refreshed even after a
  // successful fetch, so without the updated_at / created_at fallback
  // the column was always "—" for newly-imported sources. lastSourceCheckAt
  // returns the freshest available timestamp.
  const lastRefreshTs = lastSourceCheckAt(source);
  const lastRefreshRel = formatRelativeTime(lastRefreshTs);
  const lastRefreshAbs = formatAbsoluteTime(lastRefreshTs);
  const lastRefreshDuration = formatDuration(source.last_refresh_duration_ms);
  const lastRefreshTone = source.last_refresh_status === 'success' ? 'good'
    : source.last_refresh_status === 'error' ? 'error'
    : 'muted';
  // Tag the timestamp's source so the tooltip can say "imported"
  // vs "checked" — refresh-stamped fields are an explicit health
  // verification; updated_at/created_at are just the row's audit time.
  const lastRefreshOrigin =
    (source.last_refresh_attempt || source.last_successful_refresh || source.last_refreshed)
      ? 'checked'
      : 'imported';

  const connectionsStr = (source.active_connections !== null && source.active_connections !== undefined)
    ? `${source.active_connections}/${source.max_connections || '?'}`
    : null;

  const accountStatusStr = source.account_status || null;
  const location = locationLabel(source);

  const handleSaveNickname = async () => {
    const value = nickname.trim();
    if (value && value !== (source.nickname || source.name || '')) {
      await onEdit?.(source.id, value);
    }
    setIsEditingNickname(false);
  };

  const handleDelete = async () => {
    if (isDeleting) return; // hard guard against double-fire
    setIsDeleting(true);
    try {
      await onDelete?.(source.id);
      // Parent will unmount this row on success, so the setState
      // below may never commit — but if the delete failed and the
      // row stays mounted, we need to flip the lock back so the
      // user can retry.
      setShowDeleteConfirm(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try { await onRefreshAccountInfo?.(source.id); } finally { setIsRefreshing(false); }
  };

  const handleTest = async () => {
    if (!onTestStreams) return;
    setIsTesting(true);
    try { await onTestStreams(source.id); } finally { setIsTesting(false); }
  };

  const handleSaveCredentials = async () => {
    await onEditCredentials?.(source.id, credentials);
    setShowEditCredentials(false);
  };

  const handleCopyCredentials = async () => {
    const ok = await copyToClipboard(buildCredentialsText(source));
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
  };

  const rowClickable = !isEditingNickname;

  return (
    <div data-source-id={source.id} className={`group/row relative
      before:absolute before:left-0 before:top-0 before:bottom-0 before:w-0.5 ${accentRail}
      ${expanded ? 'bg-slate-900/40' : 'hover:bg-slate-900/30'} transition-colors`}
    >
      <div
        role={rowClickable ? 'button' : undefined}
        tabIndex={rowClickable ? 0 : -1}
        onClick={() => rowClickable && setExpanded((e) => !e)}
        onKeyDown={(e) => {
          if (!rowClickable) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded((v) => !v); }
        }}
        className="flex md:grid md:items-center gap-3 md:gap-4 px-5 py-2.5 cursor-pointer select-none"
        // CSS grid template lives in a single shared constant so this
        // row and the column header in DomainSection literally cannot
        // drift apart. Below the md: breakpoint we fall back to flex
        // (the data cells go display:none, so the account label fills
        // and actions sit on the right — same mobile UX as before).
        style={{ gridTemplateColumns: ACCOUNT_GRID_TEMPLATE }}
      >
        {/* Col 1 — Account label */}
        <div className="flex items-center gap-3 min-w-0 flex-1 md:flex-none">
          <HealthDot source={source} refreshStatus={refreshStatus} testResult={testResult} />
          {isEditingNickname ? (
            <input
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onBlur={handleSaveNickname}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); handleSaveNickname(); }
                if (e.key === 'Escape') { e.preventDefault(); setNickname(source.nickname || source.name || ''); setIsEditingNickname(false); }
              }}
              autoFocus
              className="flex-1 min-w-0 rounded-md border border-blue-500/60 bg-slate-900 px-2 py-1 text-sm font-medium text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          ) : (
            <div className="min-w-0 flex-1 md:flex-none">
              <div className="text-sm font-semibold text-slate-100 truncate">
                {getAccountLabel(source)}
              </div>
              {source.nickname && (source.username || source.mac_address) && (
                <div className="text-[11px] font-mono text-slate-500 truncate">
                  {source.username || source.mac_address}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Col 2 — Channels (right-aligned, mono) + tiny EPG dot.
            The dot reads the bundled_epg_status at a glance:
            emerald = ok, cyan-pulse = pending, rose = failed,
            slate = no_url / never. Hovering shows the tooltip with
            counts; clicking the row to expand reveals the full
            Provider EPG panel with the refresh button. */}
        <div className="flex items-center justify-end gap-2 min-w-0">
          <NumCell
            value={channelCount ? channelCount.toLocaleString() : null}
            tone={channelCount ? 'default' : 'muted'}
            title={channelCount ? `${channelCount.toLocaleString()} channels` : 'No channel count yet'}
          />
          {(source.type === 'xtream' || source.type === 'm3u') && (
            <EpgStatusDot bundledEpgView={bundledEpgView} />
          )}
        </div>

        {/* Col 3 — Expires (right-aligned, mono, tone tracks days-left) */}
        <NumCell
          value={expFormatted}
          tone={expTone}
          title={
            daysLeft === null ? 'No expiration on file'
              : daysLeft < 0 ? `Expired ${Math.abs(daysLeft)} day${Math.abs(daysLeft) === 1 ? '' : 's'} ago`
              : `Expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`
          }
        />

        {/* Col 4 — Conn (right-aligned, mono) */}
        <NumCell
          value={connectionsStr}
          title={connectionsStr ? `${connectionsStr} concurrent connections in use` : 'Connection limit unknown'}
        />

        {/* Col 5 — Last check (left-aligned with optional sub-line) */}
        <div
          className="hidden md:flex md:flex-col md:justify-center min-w-0 leading-none"
          title={
            lastRefreshAbs
              ? `${lastRefreshOrigin === 'imported' ? 'Imported' : 'Checked'} ${lastRefreshAbs}`
              : undefined
          }
        >
          <span className={`text-sm ${TONE[lastRefreshTone] || TONE.default} truncate`}>
            {lastRefreshRel || <Placeholder />}
          </span>
          {lastRefreshRel && (lastRefreshDuration || lastRefreshOrigin === 'imported') && (
            <span className="mt-1 text-[10px] text-slate-600 font-mono tabular-nums truncate">
              {lastRefreshDuration || 'imported'}
            </span>
          )}
        </div>

        <StreamsCell source={source} testResult={testResult} onShowDiagnostics={onShowDiagnostics} />

        <ActionStrip
          source={source}
          expanded={expanded}
          setExpanded={setExpanded}
          copied={copied}
          handleCopyCredentials={handleCopyCredentials}
          isRefreshActive={isRefreshActive}
          isRefreshing={isRefreshing}
          isTesting={isTesting}
          refreshMenu={refreshMenu}
          onRefreshSource={onRefreshSource}
          handleRefresh={handleRefresh}
          onTestStreams={onTestStreams}
          handleTest={handleTest}
          setShowEditCredentials={setShowEditCredentials}
          setIsEditingNickname={setIsEditingNickname}
          setShowDeleteConfirm={setShowDeleteConfirm}
          onViewChannels={onViewChannels}
        />
      </div>

      {/* Refreshing banner — see RefreshingBanner. */}
      {isRefreshActive && (
        <RefreshingBanner source={source} refreshElapsedMs={refreshElapsedMs} />
      )}

      {expanded && (
        <AccountDetails
          source={source}
          testResult={testResult}
          location={location}
          accountStatusStr={accountStatusStr}
          bundledEpgView={bundledEpgView}
          isRefreshingBundledEpg={isRefreshingBundledEpg}
          handleRefreshBundledEpg={handleRefreshBundledEpg}
          onTestStreams={onTestStreams}
          handleTest={handleTest}
          isRefreshing={isRefreshing}
          isTesting={isTesting}
          showDeleteConfirm={showDeleteConfirm}
          setShowDeleteConfirm={setShowDeleteConfirm}
          isDeleting={isDeleting}
          handleDelete={handleDelete}
        />
      )}

      {showEditCredentials && (
        <EditCredentialsModal
          sourceId={source.id}
          credentials={credentials}
          onChange={setCredentials}
          onSubmit={handleSaveCredentials}
          onClose={() => setShowEditCredentials(false)}
        />
      )}
    </div>
  );
};

export default AccountRow;
