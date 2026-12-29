import React, { useState } from 'react';

/**
 * The corner player and the auto-test that walks the channels of an event until one plays.
 * The page clears `autoTestTimerRef` when it goes away.
 */
export default function useAutoTest({ selectedEvent, matchingChannels }) {
  const [pipChannel, setPipChannel] = useState(null);
  const [showPipPlayer, setShowPipPlayer] = useState(false);
  const [pipVideoQuality, setPipVideoQuality] = useState(null);
  const [autoTesting, setAutoTesting] = useState(false);
  const [currentTestIndex, setCurrentTestIndex] = useState(0);
  const autoTestTimerRef = React.useRef(null);
  const autoTestingRef = React.useRef(false);
  const currentTestIndexRef = React.useRef(0);
  const matchingChannelsRef = React.useRef([]);
  const isAdvancingRef = React.useRef(false);
  // The game a test was started for: its panel can be closed, or another one opened, meanwhile.
  const testedEventRef = React.useRef(null);

  const toPipChannel = (channel, event) => ({
    id: channel.id,
    name: channel.name,
    logo: channel.logo,
    url: channel.url,
    sourceId: channel.source_id,
    sourceType: channel.source_type,
    sourceUrl: channel.source_url,
    sourceUsername: channel.source_username,
    sourcePassword: channel.source_password,
    sourceMac: channel.source_mac,
    sourceName: channel.source_name,
    // ESPN event data for reliable matching
    espnEventId: event?.event_id,
    espnEventName: event?.event_name
  });

  const handlePlayPip = (channel) => {
    console.log('Play PiP:', channel);
    setPipChannel(toPipChannel(channel, selectedEvent));
    setPipVideoQuality(null); // Reset quality when changing channels
    setShowPipPlayer(true);
  };

  const handleClosePip = () => {
    if (autoTestTimerRef.current) {
      clearTimeout(autoTestTimerRef.current);
      autoTestTimerRef.current = null;
    }
    setShowPipPlayer(false);
    setPipChannel(null);
    setPipVideoQuality(null); // Reset quality
    setAutoTesting(false);
    autoTestingRef.current = false;
    isAdvancingRef.current = false;
  };

  const handleAutoTest = (startingChannel = null) => {
    if (matchingChannels.length === 0) return;

    setAutoTesting(true);
    autoTestingRef.current = true;
    matchingChannelsRef.current = matchingChannels;
    testedEventRef.current = selectedEvent;
    setShowPipPlayer(true);

    // Find starting index
    let startIndex = 0;
    if (startingChannel) {
      startIndex = matchingChannels.findIndex(
        ch => ch.id === startingChannel.id && ch.source_id === startingChannel.source_id
      );
      if (startIndex === -1) startIndex = 0;
      console.log(`[Auto-Test] Starting from channel ${startIndex + 1}: ${startingChannel.name}`);
    } else {
      console.log('[Auto-Test] Starting from first channel');
    }

    setCurrentTestIndex(startIndex);
    currentTestIndexRef.current = startIndex;

    // Start with selected channel
    const firstChannel = matchingChannels[startIndex];
    setPipChannel(toPipChannel(firstChannel, selectedEvent));
    setPipVideoQuality(null); // Reset quality when starting auto-test

    // Set reasonable timeout (15 seconds) for auto-test mode
    // Streams should start playing within a few seconds if they're working
    // This timeout is a fallback for streams that hang without errors
    autoTestTimerRef.current = setTimeout(() => {
      console.log('[Auto-Test] Timeout reached (15s), moving to next channel...');
      handleNextChannel();
    }, 15000);
  };

  const handleNextChannel = () => {
    // Prevent multiple simultaneous calls
    if (isAdvancingRef.current) {
      console.log('[Auto-Test] Already advancing, ignoring duplicate call');
      return;
    }

    isAdvancingRef.current = true;

    // Clear existing timer
    if (autoTestTimerRef.current) {
      clearTimeout(autoTestTimerRef.current);
      autoTestTimerRef.current = null;
    }

    // Use refs to get current values
    const channels = matchingChannelsRef.current;
    const currentIndex = currentTestIndexRef.current;

    console.log(`[Auto-Test] Current index: ${currentIndex}, Total channels: ${channels.length}`);

    if (!autoTestingRef.current || currentIndex >= channels.length - 1) {
      console.log('[Auto-Test] Stopping - reached end of channels or auto-test was stopped');
      setAutoTesting(false);
      autoTestingRef.current = false;
      isAdvancingRef.current = false;
      return;
    }

    const nextIndex = currentIndex + 1;
    currentTestIndexRef.current = nextIndex;
    setCurrentTestIndex(nextIndex);

    console.log(`[Auto-Test] Moving to channel ${nextIndex + 1} of ${channels.length}`);

    const nextChannel = channels[nextIndex];
    setPipChannel(toPipChannel(nextChannel, testedEventRef.current));
    setPipVideoQuality(null); // Reset quality when advancing to next channel

    // Reset advancing flag after a short delay
    setTimeout(() => {
      isAdvancingRef.current = false;
    }, 500);

    // Set reasonable timeout (15 seconds) - only advances on error or timeout
    autoTestTimerRef.current = setTimeout(() => {
      console.log('[Auto-Test] Timeout reached (15s), moving to next channel...');
      handleNextChannel();
    }, 15000);
  };

  const handleStopAutoTest = () => {
    if (autoTestTimerRef.current) {
      clearTimeout(autoTestTimerRef.current);
      autoTestTimerRef.current = null;
    }
    setAutoTesting(false);
    autoTestingRef.current = false;
    isAdvancingRef.current = false;
  };

  // Callback when stream successfully starts playing - stop auto-test
  const handleStreamPlaying = React.useCallback(() => {
    if (!autoTestingRef.current) return;

    console.log('[Auto-Test] ✓ Working stream found! Stopping auto-test.');

    // Clear the timeout - we found a working stream!
    if (autoTestTimerRef.current) {
      clearTimeout(autoTestTimerRef.current);
      autoTestTimerRef.current = null;
    }

    // Stop auto-testing but keep the stream playing
    setAutoTesting(false);
    autoTestingRef.current = false;
    isAdvancingRef.current = false;
  }, []);

  // Callback when stream fails - advance to next channel
  const handleStreamError = React.useCallback(() => {
    if (!autoTestingRef.current || isAdvancingRef.current) return;

    console.log('[Auto-Test] Stream error, moving to next channel...');
    handleNextChannel();
  }, []);

  return { pipChannel, showPipPlayer, pipVideoQuality, setPipVideoQuality, autoTesting, currentTestIndex, autoTestTimerRef, matchingChannelsRef, handlePlayPip, handleClosePip, handleAutoTest, handleNextChannel, handleStopAutoTest, handleStreamPlaying, handleStreamError };
}
