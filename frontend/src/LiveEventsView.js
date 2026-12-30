import React, { useState, useEffect, useMemo } from 'react';
import apiClient from './utils/apiClient';
import { addToMultiview } from './utils/multiviewManager';
import { showToast } from './components/Toast';
import LiveScoresTicker from './components/LiveScoresTicker';
import EventCard from './components/EventCard';
import useAutoTest from './components/LiveEvents/useAutoTest';
import useMultiviewStreams from './components/LiveEvents/useMultiviewStreams';
import useLiveScores from './components/LiveEvents/useLiveScores';
import EventFilters from './components/LiveEvents/EventFilters';
import ChannelsPanel from './components/LiveEvents/ChannelsPanel';
import CornerPlayer from './components/LiveEvents/CornerPlayer';

/**
 * LiveEventsView - Displays all live sports events for today
 */
const LiveEventsView = ({ onNavigateToPlayer, sessionId }) => {
  const [liveEvents, setLiveEvents] = useState([]);
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [matchingChannels, setMatchingChannels] = useState([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [showSidePanel, setShowSidePanel] = useState(false);
  const [selectedSports, setSelectedSports] = useState(new Set());
  const [selectedLeagues, setSelectedLeagues] = useState(new Set());
  const {
    pipChannel, showPipPlayer, pipVideoQuality, setPipVideoQuality, autoTesting, currentTestIndex,
    autoTestTimerRef, matchingChannelsRef, handlePlayPip, handleClosePip, handleAutoTest,
    handleNextChannel, handleStopAutoTest, handleStreamPlaying, handleStreamError
  } = useAutoTest({ selectedEvent, matchingChannels });

  // Get unique sports and leagues with counts
  const getAvailableSports = () => {
    const allEvents = [...liveEvents, ...upcomingEvents];
    const sportsMap = new Map();
    allEvents.forEach(event => {
      const sport = event.sport_type;
      sportsMap.set(sport, (sportsMap.get(sport) || 0) + 1);
    });
    return Array.from(sportsMap.entries()).map(([sport, count]) => ({ sport, count }));
  };

  const getAvailableLeagues = () => {
    const allEvents = [...liveEvents, ...upcomingEvents];
    const leaguesMap = new Map();
    allEvents.forEach(event => {
      const league = event.league_name;
      leaguesMap.set(league, (leaguesMap.get(league) || 0) + 1);
    });
    return Array.from(leaguesMap.entries()).map(([league, count]) => ({ league, count }));
  };

  // Toggle filter functions
  const toggleSportFilter = (sport) => {
    const newSelected = new Set(selectedSports);
    if (newSelected.has(sport)) {
      newSelected.delete(sport);
    } else {
      newSelected.add(sport);
    }
    setSelectedSports(newSelected);
  };

  const toggleLeagueFilter = (league) => {
    const newSelected = new Set(selectedLeagues);
    if (newSelected.has(league)) {
      newSelected.delete(league);
    } else {
      newSelected.add(league);
    }
    setSelectedLeagues(newSelected);
  };

  const clearAllFilters = () => {
    setSelectedSports(new Set());
    setSelectedLeagues(new Set());
  };

  // Filter events based on selected filters
  const filterEvents = (events) => {
    if (selectedSports.size === 0 && selectedLeagues.size === 0) {
      return events;
    }

    return events.filter(event => {
      const sportMatch = selectedSports.size === 0 || selectedSports.has(event.sport_type);
      const leagueMatch = selectedLeagues.size === 0 || selectedLeagues.has(event.league_name);
      return sportMatch && leagueMatch;
    });
  };

  const filteredLiveEvents = filterEvents(liveEvents);
  const filteredUpcomingEvents = filterEvents(upcomingEvents);

  const fetchLiveEvents = async () => {
    try {
      setLoading(true);
      setError(null);

      // Fetch currently live events
      const currentResponse = await apiClient.get('/live-events/current');
      setLiveEvents(currentResponse.data.events || []);

      // Fetch upcoming events (next 24 hours)
      const upcomingResponse = await apiClient.get('/live-events/upcoming?hours=24');
      setUpcomingEvents(upcomingResponse.data.events || []);

      setLastRefresh(new Date());
    } catch (err) {
      console.error('Error fetching live events:', err);
      setError(err.response?.data?.error || err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    try {
      setRefreshing(true);
      setError(null);

      // Trigger backend refresh from ESPN API
      const response = await apiClient.post('/live-events/refresh');

      if (response.data.success) {
        console.log(`Refreshed: ${response.data.totalFetched} events fetched, ${response.data.totalStored} stored`);
        // Re-fetch the events to display updated data
        await fetchLiveEvents();
      }
    } catch (err) {
      console.error('Error refreshing live events:', err);
      setError(err.response?.data?.error || err.message);
    } finally {
      setRefreshing(false);
    }
  };

  const handleEventClick = async (event) => {
    try {
      setSelectedEvent(event);
      setShowSidePanel(true);
      setLoadingChannels(true);
      setMatchingChannels([]);

      // Fetch matching channels
      const response = await apiClient.get(`/live-events/${event.event_id}/channels`);

      if (response.data.success) {
        const channels = response.data.channels || [];
        setMatchingChannels(channels);
        matchingChannelsRef.current = channels;
        console.log(`Found ${response.data.count} matching channels for ${event.event_name}`);
        console.log('Search terms:', response.data.searchTerms);
      }
    } catch (err) {
      console.error('Error fetching matching channels:', err);
    } finally {
      setLoadingChannels(false);
    }
  };

  const handleCloseSidePanel = () => {
    setShowSidePanel(false);
    setSelectedEvent(null);
    setMatchingChannels([]);
  };

  const handlePlayChannel = (channel) => {
    console.log('Play channel:', channel);
    if (onNavigateToPlayer) {
      onNavigateToPlayer(channel);
    }
  };

  const handleAddToMultiview = async () => {
    if (!pipChannel) return;

    const success = await addToMultiview(pipChannel);

    if (success) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Added "${pipChannel.name}" to Multi-View`, 'success');
    } else {
      showToast('Failed to add to Multi-View', 'error');
    }
  };

  useEffect(() => {
    fetchLiveEvents();

    // Cleanup on unmount
    return () => {
      if (autoTestTimerRef.current) {
        clearTimeout(autoTestTimerRef.current);
      }
    };
  }, []);

  // After the effect above, so the events are still asked for first.
  const { multiviewStreams } = useMultiviewStreams();
  const { liveScores } = useLiveScores();

  // Check if ANY stream from the same source is in multiview
  const isInMultiview = React.useMemo(() => {
    if (!pipChannel) return false;
    // Check if any stream from the same source (by sourceId) is in multiview
    return multiviewStreams.some(
      stream => stream.sourceId === pipChannel.sourceId
    );
  }, [pipChannel, multiviewStreams]);

  // Create a Set of multiview event IDs for O(1) lookup
  const multiviewEventIds = useMemo(() => {
    return new Set(multiviewStreams.map(stream => stream.espnEventId).filter(Boolean));
  }, [multiviewStreams]);

  if (loading) {
    return (
      <div className="load-late flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <div className="mb-4 inline-block h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-r-transparent"></div>
          <p className="text-slate-400">Loading live events...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <h2 className="text-3xl font-semibold text-slate-100">Live Events</h2>
          <p className="hidden max-w-3xl text-sm text-slate-400 sm:block">
            View all live and upcoming sports events for today. Data sourced from ESPN API.
          </p>
        </div>
        <button
          onClick={handleRefresh}
          disabled={refreshing}
          className="flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-blue-500/20 px-4 py-2.5 text-sm font-medium text-blue-300 transition-all hover:bg-blue-500/30 disabled:opacity-50"
        >
          <svg
            className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0118.8-4.3M22 12.5a10 10 0 01-18.8 4.2" />
          </svg>
          {refreshing ? 'Refreshing...' : 'Refresh Events'}
        </button>
      </header>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-sm text-red-300">{error}</p>
        </div>
      )}

      {lastRefresh && (
        <div className="text-sm text-slate-500">
          Last updated: {lastRefresh.toLocaleTimeString()}
        </div>
      )}

      {/* Filters */}
      {(liveEvents.length > 0 || upcomingEvents.length > 0) && (
        <EventFilters
            getAvailableSports={getAvailableSports}
            selectedSports={selectedSports}
            selectedLeagues={selectedLeagues}
            clearAllFilters={clearAllFilters}
            toggleSportFilter={toggleSportFilter}
            getAvailableLeagues={getAvailableLeagues}
            toggleLeagueFilter={toggleLeagueFilter}
        />
      )}

      {/* Currently Live Events */}
      <div className="space-y-4">
        <h3 className="flex items-center gap-2 text-xl font-semibold text-slate-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-green-400"></span>
          Currently Live
          <span className="ml-2 rounded-full bg-slate-800 px-2.5 py-0.5 text-sm font-medium text-slate-300">
            {filteredLiveEvents.length}
          </span>
          {(selectedSports.size > 0 || selectedLeagues.size > 0) && filteredLiveEvents.length !== liveEvents.length && (
            <span className="text-xs text-slate-500">
              (filtered from {liveEvents.length})
            </span>
          )}
        </h3>

        {filteredLiveEvents.length === 0 ? (
          <div className="rounded-xl border border-slate-800/70 bg-slate-950/40 p-8 text-center">
            <p className="text-slate-400">
              {liveEvents.length === 0 ? 'No events currently live' : 'No events match the selected filters'}
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredLiveEvents.map((event) => (
              <EventCard
                key={event.event_id}
                event={event}
                isLive={true}
                score={liveScores[event.event_id]}
                inMultiview={multiviewEventIds.has(event.event_id)}
                onClick={() => handleEventClick(event)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Upcoming Events */}
      <div className="space-y-4">
        <h3 className="flex items-center gap-2 text-xl font-semibold text-slate-200">
          <svg className="h-5 w-5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          Upcoming (Next 24 Hours)
          <span className="ml-2 rounded-full bg-slate-800 px-2.5 py-0.5 text-sm font-medium text-slate-300">
            {filteredUpcomingEvents.length}
          </span>
          {(selectedSports.size > 0 || selectedLeagues.size > 0) && filteredUpcomingEvents.length !== upcomingEvents.length && (
            <span className="text-xs text-slate-500">
              (filtered from {upcomingEvents.length})
            </span>
          )}
        </h3>

        {filteredUpcomingEvents.length === 0 ? (
          <div className="rounded-xl border border-slate-800/70 bg-slate-950/40 p-8 text-center">
            <p className="text-slate-400">
              {upcomingEvents.length === 0 ? 'No upcoming events in the next 24 hours' : 'No events match the selected filters'}
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredUpcomingEvents.map((event) => (
              <EventCard
                key={event.event_id}
                event={event}
                isLive={false}
                score={liveScores[event.event_id]}
                inMultiview={multiviewEventIds.has(event.event_id)}
                onClick={() => handleEventClick(event)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Side Panel for Matching Channels */}
      {showSidePanel && (
        <ChannelsPanel
            handleCloseSidePanel={handleCloseSidePanel}
            matchingChannels={matchingChannels}
            selectedEvent={selectedEvent}
            handleAutoTest={handleAutoTest}
            autoTesting={autoTesting}
            loadingChannels={loadingChannels}
            pipChannel={pipChannel}
            multiviewStreams={multiviewStreams}
            handlePlayPip={handlePlayPip}
            handlePlayChannel={handlePlayChannel}
        />
      )}

      {/* PiP Player */}
      {showPipPlayer && pipChannel && (
        <CornerPlayer
            pipChannel={pipChannel}
            isInMultiview={isInMultiview}
            pipVideoQuality={pipVideoQuality}
            autoTesting={autoTesting}
            currentTestIndex={currentTestIndex}
            matchingChannels={matchingChannels}
            handleNextChannel={handleNextChannel}
            handleStopAutoTest={handleStopAutoTest}
            handleAddToMultiview={handleAddToMultiview}
            handleClosePip={handleClosePip}
            sessionId={sessionId}
            setPipVideoQuality={setPipVideoQuality}
            handleStreamPlaying={handleStreamPlaying}
            handleStreamError={handleStreamError}
        />
      )}

      {/* Live Scores Ticker */}
      <LiveScoresTicker position="bottom" updateInterval={60000} />
    </div>
  );
};

export default LiveEventsView;
