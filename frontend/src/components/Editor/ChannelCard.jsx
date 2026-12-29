import React, { useState, useEffect } from 'react';
import IPTVPlayer from '../../IPTVPlayer';

const ChannelCard = ({ channel, isEditing, isTesting, testedAt, sessionId, onEdit, onSave, onCancel, onRemove, onClick, onToggleDummyEpg, onToggleLivePrefix, onToggleTest }) => {
  const [editedChannel, setEditedChannel] = useState(channel);

  useEffect(() => {
    setEditedChannel(channel);
  }, [channel]);

  const handleCardClick = (e) => {
    // Don't trigger if clicking on action buttons or player
    if (!e.target.closest('button') && !e.target.closest('.inline-player')) {
      onClick?.();
    }
  };

  const formatTimeAgo = (timestamp) => {
    if (!timestamp) return '';
    const seconds = Math.floor((new Date() - new Date(timestamp)) / 1000);
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  };

  if (isEditing) {
    return (
      <div className="rounded-xl border border-slate-700 bg-slate-900 p-4">
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-400">Channel Name</label>
            <input
              type="text"
              value={editedChannel.name || ''}
              onChange={(e) => setEditedChannel({ ...editedChannel, name: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-400">Logo URL</label>
            <input
              type="text"
              value={editedChannel.logo || ''}
              onChange={(e) => setEditedChannel({ ...editedChannel, logo: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-400">Category</label>
            <input
              type="text"
              value={editedChannel.group_title || ''}
              onChange={(e) => setEditedChannel({ ...editedChannel, group_title: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
            />
          </div>

          <div className="flex gap-2">
            <button
              onClick={() => onSave(editedChannel)}
              className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500"
            >
              Save
            </button>
            <button
              onClick={onCancel}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-300 transition hover:bg-slate-700"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        onClick={handleCardClick}
        className={`flex items-center gap-4 rounded-xl border p-4 transition cursor-pointer ${
          isTesting
            ? 'border-blue-500 bg-blue-900/10'
            : testedAt
            ? 'border-green-700 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900'
            : 'border-slate-800 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900'
        }`}
      >
        {/* Logo */}
        <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-slate-800">
          {channel.logo ? (
            <img src={channel.logo} alt={channel.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-slate-600">
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <rect x="2" y="3" width="20" height="14" rx="2" strokeWidth="2" />
              </svg>
            </div>
          )}
        </div>

        {/* Info */}
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h4 className="font-semibold text-slate-200">{channel.name || channel.iptv_channel_name}</h4>
            {testedAt && !isTesting && (
              <span className="flex items-center gap-1 rounded bg-green-900/30 px-2 py-0.5 text-xs text-green-300">
                <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                Tested {formatTimeAgo(testedAt)}
              </span>
            )}
            {isTesting && (
              <span className="flex items-center gap-1 rounded bg-blue-600 px-2 py-0.5 text-xs text-white">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                Testing
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-col gap-1 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <span className="rounded bg-slate-800 px-2 py-0.5">{channel.group_title || 'Uncategorized'}</span>
              {channel.source_name && (
                <span className="rounded bg-purple-900/30 px-2 py-0.5 text-purple-300">
                  IPTV: {channel.source_name}
                </span>
              )}
            </div>
            {channel.epg_channel_name && (
              <div className="flex items-center gap-1">
                <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
                <span>EPG: {channel.epg_channel_name}</span>
                {channel.epg_source_name && (
                  <span className="rounded bg-blue-900/30 px-2 py-0.5 text-blue-300">
                    {channel.epg_source_name}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleTest?.();
              }}
              className={`rounded-lg border px-3 py-2 text-sm font-semibold transition ${
                isTesting
                  ? 'border-blue-700 bg-blue-600 text-white hover:bg-blue-500'
                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {isTesting ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <>
                    <circle cx="12" cy="12" r="10" strokeWidth="2" />
                    <polygon points="10 8 16 12 10 16 10 8" fill="currentColor" />
                  </>
                )}
              </svg>
            </button>
            <button
              onClick={onEdit}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-300 transition hover:bg-slate-700"
            >
              Edit
            </button>
            <button
              onClick={onRemove}
              className="rounded-lg border border-rose-700 bg-rose-900/50 px-3 py-2 text-sm font-semibold text-rose-300 transition hover:bg-rose-900"
            >
              Remove
            </button>
          </div>
        <label
          className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer hover:text-slate-300 transition"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={channel.use_dummy_epg === 1}
            onChange={(e) => {
              e.stopPropagation();
              if (onToggleDummyEpg) {
                onToggleDummyEpg(channel.match_id, e.target.checked);
              }
            }}
            className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-2 focus:ring-blue-500 focus:ring-offset-slate-900"
          />
          <span title="Generate dummy EPG for channels with dynamic names">Dummy EPG</span>
        </label>
          <label
            className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer hover:text-slate-300 transition"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={channel.enable_live_prefix === 1}
              onChange={(e) => {
                e.stopPropagation();
                if (onToggleLivePrefix) {
                  onToggleLivePrefix(channel.iptv_channel_id, e.target.checked);
                }
              }}
              className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-2 focus:ring-blue-500 focus:ring-offset-slate-900"
            />
            <span title="Add 'LIVE:' prefix to currently airing programs">LIVE prefix</span>
          </label>
        </div>
      </div>

      {/* Inline Player */}
      {isTesting && (
        <div className="inline-player rounded-lg border border-blue-500 bg-slate-900 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h5 className="text-sm font-semibold text-slate-200">Stream Test</h5>
            <span className="text-xs text-slate-400">Testing: {channel.name || channel.iptv_channel_name}</span>
          </div>
          <div className="rounded-lg overflow-hidden" style={{ minHeight: '300px' }}>
            <IPTVPlayer
              sessionId={sessionId}
              selectedChannel={{
                id: channel.iptv_channel_id,
                name: channel.name || channel.iptv_channel_name,
                logo: channel.logo,
                url: channel.url
              }}
              playbackMethod="mpegts-player"
              matchedChannels={{}}
              theatreMode={false}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default ChannelCard;
