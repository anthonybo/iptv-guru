import React from 'react';
import Modal from './EditorModal';

/**
 * Publish, publish result, and remove-channel dialogs.
 */
const EditorDialogs = ({
  showPublishModal, setShowPublishModal, channels, handlePublishUpdates, publishResult,
  setPublishResult, channelToRemove, setChannelToRemove, handleRemoveChannel, removingChannel
}) => {
  return (
    <>
      {/* Publish Confirmation Modal */}
      {showPublishModal && (
        <Modal
          title="Publish Updates"
          onClose={() => setShowPublishModal(false)}
        >
          <div className="space-y-4">
            <p className="text-slate-300">
              This will update all your existing IPTV credentials with the current channel list ({channels.length} channels).
            </p>
            <p className="text-sm text-slate-400">
              All devices using these credentials will automatically receive the updated channel list.
            </p>
            <div className="flex gap-3">
              <button
                onClick={handlePublishUpdates}
                className="flex-1 rounded-lg bg-green-600 px-4 py-2.5 font-semibold text-white transition hover:bg-green-500"
              >
                Confirm & Publish
              </button>
              <button
                onClick={() => setShowPublishModal(false)}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 font-semibold text-slate-300 transition hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Publish Result Modal */}
      {publishResult && (
        <Modal
          title={publishResult.success ? 'Success!' : 'Error'}
          onClose={() => setPublishResult(null)}
        >
          <div className="space-y-4">
            <div className={`flex items-start gap-3 rounded-lg p-4 ${
              publishResult.success ? 'bg-green-900/20 border border-green-700' : 'bg-rose-900/20 border border-rose-700'
            }`}>
              {publishResult.success ? (
                <svg className="h-6 w-6 flex-shrink-0 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              ) : (
                <svg className="h-6 w-6 flex-shrink-0 text-rose-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              )}
              <div className="flex-1">
                <p className={publishResult.success ? 'text-green-100' : 'text-rose-100'}>
                  {publishResult.message}
                </p>
              </div>
            </div>
            <button
              onClick={() => setPublishResult(null)}
              className="w-full rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white transition hover:bg-blue-500"
            >
              Close
            </button>
          </div>
        </Modal>
      )}

      {/* Remove Channel Confirmation Modal */}
      {channelToRemove && (
        <Modal
          title="Remove Channel"
          onClose={() => setChannelToRemove(null)}
        >
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-rose-700 bg-rose-900/20 p-4">
              <svg className="h-6 w-6 flex-shrink-0 text-rose-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <div className="flex-1">
                <p className="font-medium text-rose-100">
                  Are you sure you want to remove this channel?
                </p>
                <p className="mt-2 text-sm text-rose-200">
                  <span className="font-semibold">{channelToRemove.name || channelToRemove.iptv_channel_name}</span>
                </p>
                <p className="mt-1 text-xs text-rose-300">
                  This will remove it from your IPTV Editor. You can always add it back later.
                </p>
              </div>
            </div>
            <div className="flex gap-3">
              <button
                onClick={handleRemoveChannel}
                disabled={removingChannel}
                className="flex-1 rounded-lg border border-rose-700 bg-rose-600 px-4 py-2.5 font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {removingChannel && (
                  <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                )}
                {removingChannel ? 'Removing...' : 'Remove Channel'}
              </button>
              <button
                onClick={() => setChannelToRemove(null)}
                disabled={removingChannel}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 font-semibold text-slate-300 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};

export default EditorDialogs;
