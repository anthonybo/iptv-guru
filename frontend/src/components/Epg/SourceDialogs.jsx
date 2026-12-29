import React from 'react';

/**
 * The result of a single-source action, and the question before a delete.
 */
const SourceDialogs = ({
  statusModal, setStatusModal, confirmDelete, setConfirmDelete, deleteUserSource, deletingSource
}) => {
  return (
    <>
      {/* Status Modal for single source operations */}
      {statusModal.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-slate-900 rounded-lg shadow-xl max-w-md w-full border border-slate-700">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700">
              <h3 className="text-lg font-semibold text-slate-100">
                {statusModal.message}
              </h3>
              <button
                onClick={() => setStatusModal({ show: false, type: 'success', message: '', details: null })}
                className="text-slate-400 hover:text-slate-200 transition-colors"
                title="Close"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Content */}
            <div className="p-6">
              {statusModal.type === 'success' && (
                <div className="flex items-start gap-3 p-4 bg-emerald-500/10 rounded-lg border border-emerald-500/20">
                  <svg className="w-6 h-6 text-emerald-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                  </svg>
                  <div className="flex-1">
                    <p className="text-emerald-200 font-medium">
                      {statusModal.details?.name ? 'EPG source deleted' : 'Successfully loaded EPG data'}
                    </p>
                    {statusModal.details?.channels !== undefined && (
                      <div className="mt-2 text-sm text-emerald-300">
                        <p>Channels: {statusModal.details.channels.toLocaleString()}</p>
                        <p>Programs: {statusModal.details.programs.toLocaleString()}</p>
                      </div>
                    )}
                    {statusModal.details?.name && (
                      <p className="mt-2 text-sm text-emerald-300">
                        {statusModal.details.name}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {statusModal.type === 'error' && (
                <div className="flex items-start gap-3 p-4 bg-rose-500/10 rounded-lg border border-rose-500/20">
                  <svg className="w-6 h-6 text-rose-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                  <div className="flex-1">
                    <p className="text-rose-200 font-medium">An error occurred</p>
                    {statusModal.details && statusModal.details.error && (
                      <p className="mt-2 text-sm text-rose-300 break-words">
                        {statusModal.details.error}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex justify-end px-6 py-4 border-t border-slate-700">
              <button
                onClick={() => setStatusModal({ show: false, type: 'success', message: '', details: null })}
                className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Delete */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-slate-900 rounded-lg shadow-xl max-w-md w-full border border-slate-700">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700">
              <h3 className="text-lg font-semibold text-slate-100">
                Confirm Delete
              </h3>
              <button
                onClick={() => setConfirmDelete(null)}
                className="text-slate-400 hover:text-slate-200 transition-colors"
                title="Close"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Content */}
            <div className="p-6">
              <div className="flex items-start gap-3 p-4 bg-amber-500/10 rounded-lg border border-amber-500/20">
                <svg className="w-6 h-6 text-amber-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <div className="flex-1">
                  <p className="text-amber-200 font-medium">Are you sure you want to delete this EPG source?</p>
                  <p className="mt-2 text-sm text-slate-300">
                    <strong>{confirmDelete.name}</strong>
                  </p>
                  <p className="mt-2 text-sm text-slate-400">
                    This action cannot be undone.
                  </p>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex justify-end gap-3 px-6 py-4 border-t border-slate-700">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-6 py-2 bg-slate-700 text-slate-200 rounded-lg hover:bg-slate-600 transition-colors font-medium"
              >
                Cancel
              </button>
              <button
                onClick={() => deleteUserSource(confirmDelete)}
                disabled={deletingSource === confirmDelete.id}
                className="px-6 py-2 bg-rose-600 text-white rounded-lg hover:bg-rose-700 transition-colors font-medium disabled:opacity-50 disabled:cursor-wait"
              >
                {deletingSource === confirmDelete.id ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default SourceDialogs;
