
import React, { useEffect, useState, useRef } from 'react';
import Dropzone from 'react-dropzone';
import apiClient from './utils/apiClient';
import LoadingProgress from './LoadingProgress';
import SessionManager from './utils/sessionManager';
import { registerSession } from './services/SSEService';
import XtreamPanel from './components/Configuration/XtreamPanel';
import StalkerPanel from './components/Configuration/StalkerPanel';
import ConfigurationTabs from './components/Configuration/ConfigurationTabs';
import BulkAddTab from './components/Configuration/BulkAddTab';
import EpgSourcePanel from './components/Configuration/EpgSourcePanel';
import ConfigurationFooter from './components/Configuration/ConfigurationFooter';

const statusStyles = {
  info: 'border-blue-500/40 bg-blue-500/15 text-blue-200',
  success: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  error: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
};

// Provider-card sub-components (ICONS, ProviderCard, FieldRow, …), the
// Xtream / Stalker panels, the tab bar, the Bulk Add and EPG tabs and the
// footer live in components/Configuration/.

const Configuration = ({
  onLoad,
  error,
  allowedTabs = ['xtream', 'epg'],
  initialTab,
  heading,
  description,
  showFooter = true,
  showSummaryButton = true,
  onLoadingChange, // Callback when loading state changes: (isLoading, sessionId, status, variant)
  onSourceCompleted, // Callback fired when a bulk-added source finishes loading (sessionId)
  embedded = false, // When true, strips the outer card wrapper, heading block, and footer —
                    // used when Configuration is rendered inside a parent modal that has its own chrome.
  bulkPaste = null, // { text, nonce } from the window's Decode: opens Bulk Add with the text added
  onBulkPasteUsed, // Bulk Add has taken bulkPaste
  onTabChange, // (tab) — lets a parent window size itself to the tab shown
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const [m3uFile, setM3uFile] = useState(null);
  const [m3uUrl, setM3uUrl] = useState('');
  const [epgUrl, setEpgUrl] = useState('');
  const [status, setStatus] = useState('');
  const [statusVariant, setStatusVariant] = useState('info');
  const [processingSessionId, setProcessingSessionId] = useState(null);

  const [xtreamUsername, setXtreamUsername] = useState('');
  const [xtreamPassword, setXtreamPassword] = useState('');
  const [xtreamServer, setXtreamServer] = useState('');

  const [stalkerPortalUrl, setStalkerPortalUrl] = useState('');
  const [stalkerMacAddress, setStalkerMacAddress] = useState('');

  const normalizedTabs = Array.isArray(allowedTabs) && allowedTabs.length ? allowedTabs : ['xtream', 'stalker', 'epg'];
  const allowedTabKey = normalizedTabs.join('|');
  const [activeTab, setActiveTab] = useState(() => {
    if (initialTab && normalizedTabs.includes(initialTab)) {
      return initialTab;
    }
    return normalizedTabs[0] || 'xtream';
  });

  const isEpgAllowed = normalizedTabs.includes('epg');
  const isXtreamAllowed = normalizedTabs.includes('xtream');
  const isStalkerAllowed = normalizedTabs.includes('stalker');
  const isBulkAllowed = normalizedTabs.includes('bulk');
  const isEpgOnly = isEpgAllowed && !isXtreamAllowed && !isStalkerAllowed && !isBulkAllowed;

  useEffect(() => {
    const preferredTab = initialTab && normalizedTabs.includes(initialTab)
      ? initialTab
      : normalizedTabs[0] || 'xtream';

    setActiveTab((prev) => {
      if (prev && normalizedTabs.includes(prev)) {
        return prev;
      }
      return preferredTab;
    });
  }, [allowedTabKey, initialTab, normalizedTabs]);

  useEffect(() => { if (onTabChange) onTabChange(activeTab); }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Decode's "Send to Bulk Add" opens that tab.
  useEffect(() => {
    if (bulkPaste?.nonce && isBulkAllowed) setActiveTab('bulk');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bulkPaste?.nonce]);

  useEffect(() => {
    let storedUsername = localStorage.getItem('xtreamUsername');
    let storedPassword = localStorage.getItem('xtreamPassword');
    let storedServer = localStorage.getItem('xtreamServer');

    if (!storedUsername && !storedPassword && !storedServer) {
      try {
        const oldCredentials = JSON.parse(localStorage.getItem('xtreamCredentials') || '{}');
        if (oldCredentials.server || oldCredentials.username || oldCredentials.password) {
          storedUsername = oldCredentials.username || '';
          storedPassword = oldCredentials.password || '';
          storedServer = oldCredentials.server || '';

          localStorage.setItem('xtreamUsername', storedUsername);
          localStorage.setItem('xtreamPassword', storedPassword);
          localStorage.setItem('xtreamServer', storedServer);
          localStorage.removeItem('xtreamCredentials');
        }
      } catch (migrationError) {
        console.error('Error parsing old credentials format:', migrationError);
      }
    }

    if (storedUsername) setXtreamUsername(storedUsername);
    if (storedPassword) setXtreamPassword(storedPassword);
    if (storedServer) setXtreamServer(storedServer);

    // Load Stalker credentials
    const storedPortalUrl = localStorage.getItem('stalkerPortalUrl');
    const storedMacAddress = localStorage.getItem('stalkerMacAddress');
    if (storedPortalUrl) setStalkerPortalUrl(storedPortalUrl);
    if (storedMacAddress) setStalkerMacAddress(storedMacAddress);
  }, []);

  // Track previous loading state to avoid infinite loops
  const prevLoadingState = useRef({ isLoading: false, processingSessionId: null, status: '', statusVariant: 'info' });

  // Notify parent component when loading state changes
  useEffect(() => {
    const prev = prevLoadingState.current;
    const hasChanged =
      prev.isLoading !== isLoading ||
      prev.processingSessionId !== processingSessionId ||
      prev.status !== status ||
      prev.statusVariant !== statusVariant;

    if (hasChanged && onLoadingChange) {
      onLoadingChange(isLoading, processingSessionId, status, statusVariant);
      prevLoadingState.current = { isLoading, processingSessionId, status, statusVariant };
    }
  }, [isLoading, processingSessionId, status, statusVariant, onLoadingChange]);

  const saveCredentials = () => {
    try {
      localStorage.setItem('xtreamUsername', xtreamUsername);
      localStorage.setItem('xtreamPassword', xtreamPassword);
      localStorage.setItem('xtreamServer', xtreamServer);
    } catch (storageError) {
      console.error('Error saving credentials:', storageError);
    }
  };

  const saveStalkerCredentials = () => {
    try {
      localStorage.setItem('stalkerPortalUrl', stalkerPortalUrl);
      localStorage.setItem('stalkerMacAddress', stalkerMacAddress);
    } catch (storageError) {
      console.error('Error saving Stalker credentials:', storageError);
    }
  };

  const setStatusMessage = (message, variant = 'info') => {
    setStatus(message);
    setStatusVariant(variant);
  };

  const submitLoadRequest = async ({ startMessage, successMessage, prepareFormData }) => {
    try {
      setStatusMessage(startMessage || 'Initializing...', 'info');
      setIsLoading(true);

      const sessionId = await SessionManager.init();
      if (!sessionId) {
        throw new Error('Failed to create or validate session');
      }

      setProcessingSessionId(sessionId);

      try {
        await registerSession(sessionId);
      } catch (registrationError) {
        console.warn('Failed to register session before load:', registrationError);
      }

      const formData = new FormData();
      formData.append('sessionId', sessionId);

      if (typeof prepareFormData === 'function') {
        prepareFormData(formData);
      }

      const response = await apiClient.post('/load', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      if (response.data?.success) {
        setStatusMessage(successMessage || 'Processing started on server', 'success');
      } else {
        throw new Error(response.data?.error || 'Unknown error');
      }
    } catch (loadError) {
      console.error('Error loading data:', loadError);
      setIsLoading(false);
      setProcessingSessionId(null);
      setStatusMessage(`Error: ${loadError.response?.data?.error || loadError.message}`, 'error');
    }
  };

  const handleXtreamLoad = async () => {
    const hasXtreamCredentials = Boolean(xtreamServer && xtreamUsername && xtreamPassword);
    const hasPlaylist = Boolean(m3uUrl || m3uFile);

    if (!hasXtreamCredentials && !hasPlaylist) {
      setStatusMessage('Provide Xtream credentials or an M3U source to continue.', 'error');
      return;
    }

    if (hasXtreamCredentials) {
      saveCredentials();
    }

    await submitLoadRequest({
      startMessage: hasXtreamCredentials ? 'Connecting to Xtream server...' : 'Uploading playlist...',
      successMessage: 'Channels are loading. Sit tight!',
      prepareFormData: (formData) => {
        if (hasXtreamCredentials) {
          formData.append('xtreamUsername', xtreamUsername);
          formData.append('xtreamPassword', xtreamPassword);
          formData.append('xtreamServer', xtreamServer);
        }

        if (m3uUrl) {
          formData.append('m3uUrl', m3uUrl.trim());
        }

        if (m3uFile) {
          formData.append('m3uFile', m3uFile);
        }
      },
    });
  };

  const handleStalkerLoad = async () => {
    if (!stalkerPortalUrl || !stalkerMacAddress) {
      setStatusMessage('Provide both Portal URL and MAC address to continue.', 'error');
      return;
    }

    saveStalkerCredentials();

    await submitLoadRequest({
      startMessage: 'Connecting to MAG/Stalker portal...',
      successMessage: 'Channels are loading from Stalker portal!',
      prepareFormData: (formData) => {
        formData.append('portalUrl', stalkerPortalUrl.trim());
        formData.append('macAddress', stalkerMacAddress.trim());
      },
    });
  };

  const handleEpgLoad = async () => {
    if (!epgUrl) {
      setStatusMessage('Enter an EPG URL before loading.', 'error');
      return;
    }

    try {
      setStatusMessage('Adding EPG source...', 'info');
      setIsLoading(true);

      // Extract name from URL or use a default
      let name = 'Custom EPG Source';
      try {
        const urlObj = new URL(epgUrl.trim());
        const pathParts = urlObj.pathname.split('/');
        const filename = pathParts[pathParts.length - 1];
        if (filename) {
          name = filename.replace(/\.(xml|gz)$/gi, '');
        }
      } catch (urlError) {
        console.warn('Could not parse URL for name:', urlError);
      }

      const response = await apiClient.post('/user-epg-sources', {
        url: epgUrl.trim(),
        name,
        enabled: true,
        verified: false,
        notes: 'Added via web interface'
      });

      if (response.data.success) {
        setStatusMessage('EPG source added successfully!', 'success');
        setEpgUrl(''); // Clear the input

        // Force refresh by dispatching event with timestamp to bust cache
        window.dispatchEvent(new CustomEvent('epgSourcesUpdated', {
          detail: { timestamp: Date.now() }
        }));

        // Also call the parent's onLoadingChange callback to force a re-render
        if (onLoadingChange) {
          onLoadingChange(false, null, 'EPG source added', 'success');
        }
      } else {
        setStatusMessage(response.data.error || 'Failed to add EPG source', 'error');
      }
    } catch (error) {
      console.error('Error adding EPG source:', error);
      const errorMessage = error.response?.data?.error || error.message || 'Failed to add EPG source';

      // If it already exists, show a friendlier message and refresh the list
      if (error.response?.status === 409) {
        setStatusMessage('This EPG source already exists in your list.', 'info');
        // Trigger EPG sources update event to show it
        window.dispatchEvent(new CustomEvent('epgSourcesUpdated'));
      } else {
        setStatusMessage(errorMessage, 'error');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleProcessComplete = (data) => {
    setIsLoading(false);
    setProcessingSessionId(null);
    setStatusMessage('Processing complete', 'success');
    if (onLoad) {
      onLoad(data);
    }
  };

  const handleChannelsAvailable = (data) => {
    const channelCount = data?.channelCount || 0;
    setStatusMessage(`${channelCount} channels loaded`, 'success');
    if (onLoad) {
      onLoad(data);
    }
  };

  const handleEpgSourceAvailable = (data) => {
    setStatusMessage(`EPG source loaded: ${data?.url || 'Unknown source'}`, 'info');
  };

  const loadEpgSummary = async () => {
    try {
      setStatusMessage('Loading EPG summary...', 'info');
      // apiClient (base /api, signed in); `axios` was never imported here, so this always threw.
      const response = await apiClient.get('/epg-summary');
      if (onLoad) {
        onLoad(response.data);
      }
      setStatusMessage('EPG summary loaded', 'success');
    } catch (summaryError) {
      console.error('Error loading EPG summary:', summaryError);
      setStatusMessage(`Error loading EPG summary: ${summaryError.message}`, 'error');
    }
  };

  const effectiveHeading = heading || (isEpgOnly ? 'Load EPG Sources' : 'Configuration');
  const effectiveDescription = description || (isEpgOnly
    ? 'Load or refresh guide data without touching your channel list.'
    : 'Load channels with your Xtream credentials or playlist, then handle guide data in its own space.');

  if (isLoading && processingSessionId) {
    return (
      <LoadingProgress
        sessionId={processingSessionId}
        onComplete={handleProcessComplete}
        onChannelsAvailable={handleChannelsAvailable}
        onEpgSourceAvailable={handleEpgSourceAvailable}
        onCancel={() => {
          // Reset loading state so user can fix their input
          setIsLoading(false);
          setProcessingSessionId(null);
          setStatus('');
        }}
      />
    );
  }

  const outerWrapperClass = embedded
    ? 'text-slate-100'
    : 'mx-auto max-w-6xl px-4 py-12 text-slate-100';
  const panelWrapperClass = embedded
    ? ''
    : 'rounded-3xl border border-slate-800/70 bg-slate-950/70 p-8 shadow-2xl shadow-slate-950/40';

  return (
    <div className={outerWrapperClass}>
      {error && (
        <div className="mb-6 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm font-medium text-rose-200">
          <span className="font-semibold text-rose-100">Error:</span> {error}
        </div>
      )}

      <div className={panelWrapperClass}>
        {!embedded && (
          <header className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.35em] text-blue-400/70">Configuration</p>
            <h2 className="text-3xl font-semibold text-slate-100">{effectiveHeading}</h2>
            <p className="max-w-2xl text-sm text-slate-400">{effectiveDescription}</p>
          </header>
        )}

        {status && (
          <div className={`${embedded ? '' : 'mt-6'} rounded-2xl border px-4 py-3 text-sm font-medium ${statusStyles[statusVariant] || statusStyles.info}`}>
            {status}
          </div>
        )}

        {normalizedTabs.length > 1 && (
          <ConfigurationTabs
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            isLoading={isLoading}
            embedded={embedded}
            isXtreamAllowed={isXtreamAllowed}
            isStalkerAllowed={isStalkerAllowed}
            isBulkAllowed={isBulkAllowed}
            isEpgAllowed={isEpgAllowed}
          />
        )}

        {isXtreamAllowed && activeTab === 'xtream' && (
          <XtreamPanel
            xtreamServer={xtreamServer}
            xtreamUsername={xtreamUsername}
            xtreamPassword={xtreamPassword}
            setXtreamServer={setXtreamServer}
            setXtreamUsername={setXtreamUsername}
            setXtreamPassword={setXtreamPassword}
            m3uUrl={m3uUrl}
            setM3uUrl={setM3uUrl}
            m3uFile={m3uFile}
            setM3uFile={setM3uFile}
            isLoading={isLoading}
            onLoad={handleXtreamLoad}
            Dropzone={Dropzone}
          />
        )}

        {isStalkerAllowed && activeTab === 'stalker' && (
          <StalkerPanel
            stalkerPortalUrl={stalkerPortalUrl}
            stalkerMacAddress={stalkerMacAddress}
            setStalkerPortalUrl={setStalkerPortalUrl}
            setStalkerMacAddress={setStalkerMacAddress}
            isLoading={isLoading}
            onLoad={handleStalkerLoad}
          />
        )}

        {isBulkAllowed && activeTab === 'bulk' && (
          <BulkAddTab
            bulkPaste={bulkPaste}
            onBulkPasteUsed={onBulkPasteUsed}
            onSourceCompleted={onSourceCompleted}
            onLoad={onLoad}
            onLoadingChange={onLoadingChange}
          />
        )}

        {isEpgAllowed && activeTab === 'epg' && (
          <EpgSourcePanel
            epgUrl={epgUrl}
            setEpgUrl={setEpgUrl}
            isLoading={isLoading}
            handleEpgLoad={handleEpgLoad}
          />
        )}

        {!embedded && showFooter && (
          <ConfigurationFooter
            isEpgOnly={isEpgOnly}
            isEpgAllowed={isEpgAllowed}
            showSummaryButton={showSummaryButton}
            loadEpgSummary={loadEpgSummary}
            isLoading={isLoading}
          />
        )}
      </div>
    </div>
  );
};

export default Configuration;
