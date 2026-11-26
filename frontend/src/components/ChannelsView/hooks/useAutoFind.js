import React from 'react';

/**
 * Auto-Find on the Channels page: plays the listed channels one after another
 * in a small player until one actually shows video (a quick reachability
 * check, then watching the player's own logs for playback or errors). Moved
 * out of ChannelsView/index.jsx unchanged (2026-11-24), so that file stays
 * under 700 lines.
 */
export function useAutoFind({ channels, sessionId }) {
  // Auto-test state
  const [autoTesting, setAutoTesting] = React.useState(false);
  const [currentTestIndex, setCurrentTestIndex] = React.useState(0);
  const [showAutoTestPlayer, setShowAutoTestPlayer] = React.useState(false);
  const [autoTestChannel, setAutoTestChannel] = React.useState(null);
  const [foundWorkingChannel, setFoundWorkingChannel] = React.useState(false);
  const [autoTestPhase, setAutoTestPhase] = React.useState('checking'); // 'checking' or 'verifying'
  const [autoTestStatus, setAutoTestStatus] = React.useState(''); // Status message for UI

  // Auto-test refs (to prevent race conditions)
  const autoTestingRef = React.useRef(false);
  const currentTestIndexRef = React.useRef(0);
  const channelsRef = React.useRef([]);
  const isAdvancingRef = React.useRef(false);
  const autoTestTimerRef = React.useRef(null);
  const errorDebounceRef = React.useRef(null);
  const originalConsoleErrorRef = React.useRef(null);
  const originalConsoleLogRef = React.useRef(null);
  const playerErrorListenerRef = React.useRef(null);
  const playerLogListenerRef = React.useRef(null);
  const abortControllerRef = React.useRef(null); // For cancelling HEAD requests

  // Auto-test functions (defined after useCatalog so 'channels' is available)
  const cleanupErrorListener = React.useCallback(() => {
    if (playerErrorListenerRef.current && originalConsoleErrorRef.current) {
      console.error = originalConsoleErrorRef.current;
      playerErrorListenerRef.current = null;
    }
    if (playerLogListenerRef.current && originalConsoleLogRef.current) {
      console.log = originalConsoleLogRef.current;
      playerLogListenerRef.current = null;
    }
  }, []);

  // Forward declaration - will be defined below
  const handleNextChannelRef = React.useRef(null);

  const setupErrorListener = React.useCallback(() => {
    cleanupErrorListener();

    // Common error/success detection function
    const checkForErrors = (logString) => {
      // Check if video is successfully playing
      if (logString.includes('[INFO] Video playing')) {
        if (autoTestingRef.current) {
          if (originalConsoleLogRef.current) {
            originalConsoleLogRef.current('[Auto-Test] Working channel found! Stopping auto-test.');
          }
          // Clear timeout since we found a working channel
          if (autoTestTimerRef.current) {
            clearTimeout(autoTestTimerRef.current);
            autoTestTimerRef.current = null;
          }
          // Clear any pending error debounce
          if (errorDebounceRef.current) {
            clearTimeout(errorDebounceRef.current);
            errorDebounceRef.current = null;
          }
          // Stop auto-testing but keep the highlight and player visible
          setAutoTesting(false);
          autoTestingRef.current = false;
          setFoundWorkingChannel(true);
          // Note: We keep showAutoTestPlayer=true and autoTestChannel set
          // so the working channel stays highlighted and visible in PiP
        }
        return;
      }

      // Check for errors
      if (logString.includes('[ERROR] mpegts player error') ||
          logString.includes('[ERROR] Video error') ||
          logString.includes('HttpStatusCodeInvalid') ||
          logString.includes('NetworkError') ||
          logString.includes('Video error') ||
          logString.includes('MediaError') ||
          logString.includes('404') ||
          logString.includes('403') ||
          logString.includes('502') ||
          logString.includes('Bad Gateway')) {

        if (autoTestingRef.current && !isAdvancingRef.current) {
          // In auto-test mode, skip immediately on first error - no retries needed
          // Only advance once (debounce prevents multiple errors from same channel triggering multiple advances)
          if (!errorDebounceRef.current) {
            if (originalConsoleLogRef.current) {
              originalConsoleLogRef.current('[Auto-Test] Stream error detected, moving to next channel immediately...');
            }
            errorDebounceRef.current = setTimeout(() => {
              errorDebounceRef.current = null;
              if (handleNextChannelRef.current) {
                handleNextChannelRef.current();
              }
            }, 500); // Small delay to ensure error is fully processed
          }
        }
      }
    };

    // Intercept console.error
    if (!originalConsoleErrorRef.current) {
      originalConsoleErrorRef.current = console.error;
    }

    playerErrorListenerRef.current = (...args) => {
      originalConsoleErrorRef.current.apply(console, args);
      const errorString = args.join(' ');
      checkForErrors(errorString);
    };

    console.error = playerErrorListenerRef.current;

    // Intercept console.log (for IPTVPlayer errors)
    if (!originalConsoleLogRef.current) {
      originalConsoleLogRef.current = console.log;
    }

    playerLogListenerRef.current = (...args) => {
      originalConsoleLogRef.current.apply(console, args);
      const logString = args.join(' ');
      checkForErrors(logString);
    };

    console.log = playerLogListenerRef.current;
  }, [cleanupErrorListener]);

  /**
   * Check if a stream is reachable using HEAD request (Phase 1)
   * Returns true if stream is reachable, false otherwise
   */
  const checkStreamAvailability = React.useCallback(async (channel) => {
    try {
      // Cancel any previous HEAD request
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }

      // Create new abort controller for this request
      abortControllerRef.current = new AbortController();

      const token = localStorage.getItem('auth_token');
      const headers = token ? { 'Authorization': `Bearer ${token}` } : {};

      const baseUrl = window.location.hostname === 'localhost'
        ? ''
        : window.location.origin;

      const streamUrl = `${baseUrl}/api/stream/${sessionId}/${channel.id}?source_id=${channel.sourceId}`;

      console.log(`[Auto-Test Phase 1] Checking availability: ${channel.name}`);
      setAutoTestStatus(`Checking: ${channel.name}`);

      const response = await fetch(streamUrl, {
        method: 'HEAD',
        headers,
        signal: abortControllerRef.current.signal,
        timeout: 5000 // 5 second timeout for HEAD requests
      });

      if (response.ok) {
        console.log(`[Auto-Test Phase 1] ✓ Stream is reachable: ${channel.name}`);
        return true;
      } else {
        console.log(`[Auto-Test Phase 1] ✗ Stream unavailable (${response.status}): ${channel.name}`);
        return false;
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        console.log(`[Auto-Test Phase 1] Request aborted for: ${channel.name}`);
        return false;
      }
      console.log(`[Auto-Test Phase 1] ✗ Stream check failed: ${channel.name} - ${error.message}`);
      return false;
    }
  }, [sessionId]);

  const handleNextChannel = React.useCallback(async () => {
    if (isAdvancingRef.current) {
      console.log('[Auto-Test] Already advancing, ignoring duplicate call');
      return;
    }

    isAdvancingRef.current = true;

    if (autoTestTimerRef.current) {
      clearTimeout(autoTestTimerRef.current);
      autoTestTimerRef.current = null;
    }

    if (errorDebounceRef.current) {
      clearTimeout(errorDebounceRef.current);
      errorDebounceRef.current = null;
    }

    const testChannels = channelsRef.current;
    let currentIndex = currentTestIndexRef.current;

    console.log(`[Auto-Test] Current index: ${currentIndex}, Total channels: ${testChannels.length}`);

    if (currentIndex >= testChannels.length - 1) {
      console.log('[Auto-Test] Stopping - reached end of channels');
      setAutoTesting(false);
      autoTestingRef.current = false;
      isAdvancingRef.current = false;
      setAutoTestStatus('No working streams found');
      return;
    }

    // Resume auto-testing if it was stopped after finding a working channel
    if (!autoTestingRef.current) {
      console.log('[Auto-Test] Resuming auto-test...');
      setAutoTesting(true);
      autoTestingRef.current = true;
      setFoundWorkingChannel(false);
      setupErrorListener();
    }

    // PHASE 1: Check stream availability with HEAD requests
    // Loop through channels until we find one that passes HEAD check
    let nextIndex = currentIndex + 1;
    let channelFound = false;
    let testedCount = 0;
    const maxToCheck = 100; // Safety limit

    setAutoTestPhase('checking');

    while (nextIndex < testChannels.length && !channelFound && testedCount < maxToCheck) {
      const candidateChannel = testChannels[nextIndex];

      console.log(`[Auto-Test] Testing channel ${nextIndex + 1}/${testChannels.length}: ${candidateChannel.name}`);

      const isAvailable = await checkStreamAvailability(candidateChannel);

      if (isAvailable) {
        console.log(`[Auto-Test] Found reachable stream at index ${nextIndex}, moving to Phase 2 (video verification)`);
        channelFound = true;
        break;
      } else {
        console.log(`[Auto-Test] Skipping unavailable stream, checking next...`);
        nextIndex++;
        testedCount++;
      }
    }

    if (!channelFound) {
      console.log('[Auto-Test] No more reachable streams found, stopping');
      setAutoTesting(false);
      autoTestingRef.current = false;
      isAdvancingRef.current = false;
      setAutoTestStatus(`Checked ${testedCount} streams - none available`);
      return;
    }

    // PHASE 2: Verify with video player
    currentTestIndexRef.current = nextIndex;
    setCurrentTestIndex(nextIndex);
    setAutoTestPhase('verifying');

    console.log(`[Auto-Test Phase 2] Loading video for channel ${nextIndex + 1} of ${testChannels.length}`);

    const nextChannel = testChannels[nextIndex];
    setAutoTestChannel({
      id: nextChannel.id,
      sourceId: nextChannel.sourceId,
      name: nextChannel.name,
      logo: nextChannel.logo,
      url: nextChannel.url
    });
    setAutoTestStatus(`Verifying: ${nextChannel.name}`);

    setTimeout(() => {
      isAdvancingRef.current = false;
    }, 500);

    // Set timeout for video verification (15 seconds instead of 60)
    autoTestTimerRef.current = setTimeout(() => {
      console.log('[Auto-Test Phase 2] Video verification timeout (15s), moving to next channel...');
      if (handleNextChannelRef.current) {
        handleNextChannelRef.current();
      }
    }, 15000); // Reduced from 60s since we already know stream is reachable
  }, [setupErrorListener, checkStreamAvailability]);

  // Assign the callback to the ref so setupErrorListener can call it
  React.useEffect(() => {
    handleNextChannelRef.current = handleNextChannel;
  }, [handleNextChannel]);

  const handleStopAutoTest = React.useCallback(() => {
    console.log('[Auto-Test] Stopping auto-test');
    setAutoTesting(false);
    autoTestingRef.current = false;
    setFoundWorkingChannel(false);
    setShowAutoTestPlayer(false);
    setAutoTestStatus('');

    if (autoTestTimerRef.current) {
      clearTimeout(autoTestTimerRef.current);
      autoTestTimerRef.current = null;
    }

    if (errorDebounceRef.current) {
      clearTimeout(errorDebounceRef.current);
      errorDebounceRef.current = null;
    }

    // Cancel any in-flight HEAD requests
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    cleanupErrorListener();
  }, [cleanupErrorListener]);

  const handleAutoTest = React.useCallback(async (startingChannel = null) => {
    if (channels.length === 0) return;

    setAutoTesting(true);
    autoTestingRef.current = true;
    setFoundWorkingChannel(false);
    channelsRef.current = channels;
    setShowAutoTestPlayer(true);
    setAutoTestPhase('checking');
    setAutoTestStatus('Starting auto-test...');

    // Find the starting index
    let startIndex = 0;
    if (startingChannel) {
      const foundIndex = channels.findIndex(ch =>
        ch.id === startingChannel.id && ch.sourceId === startingChannel.sourceId
      );
      if (foundIndex !== -1) {
        startIndex = foundIndex;
        console.log(`[Auto-Test] Starting from channel ${startIndex + 1}: ${startingChannel.name}`);
      }
    }

    setCurrentTestIndex(startIndex - 1); // Set to -1 so handleNextChannel starts at startIndex
    currentTestIndexRef.current = startIndex - 1;

    setupErrorListener();

    // Start the two-phase testing process
    handleNextChannel();
  }, [channels, setupErrorListener, handleNextChannel]);

  // Cleanup auto-test on unmount
  React.useEffect(() => {
    return () => {
      if (autoTestTimerRef.current) {
        clearTimeout(autoTestTimerRef.current);
      }
      if (errorDebounceRef.current) {
        clearTimeout(errorDebounceRef.current);
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      cleanupErrorListener();
    };
  }, [cleanupErrorListener]);

  return {
    autoTesting, currentTestIndex, showAutoTestPlayer, autoTestChannel, foundWorkingChannel,
    channelsRef, handleAutoTest, handleNextChannel, handleStopAutoTest,
  };
}
