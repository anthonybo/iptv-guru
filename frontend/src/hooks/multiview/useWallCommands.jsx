import React, { useMemo } from 'react';
import { CmdIcon } from '../../components/MultiView/panelIcons';

/** Every command in the palette. */
export default function useWallCommands({
  openSearch, handleAutoFill, openPickerEmpty, searchingNews, findLocalNews,
  findRandomSportsChannel, findRandomAnyChannel, openTrendingPanel, openAllGamesPanel,
  openYouTubePanel, openCoveragePanel, openFavoritesPanel, openBlacklistPanel, openSettingsPanel,
  openLayoutPanel, isTheatreMode, streams, autoFillSettings, toggleTicker, setShowClearConfirm,
  setTheatreMode
}) {
  return useMemo(() => [
    // FIND
    { id: 'search',     group: 'Find',     label: 'Search channel',          hint: 'Open the search input',  kbd: '/',    accent: 'cyan',    icon: <CmdIcon name="search" />,   run: openSearch },
    { id: 'autofill',   group: 'Find',     label: 'AutoFill tiles',          hint: 'Fill empty slots with live sports', accent: 'emerald', icon: <CmdIcon name="bolt" />, run: () => handleAutoFill(null, null) },
    { id: 'random-sport', group: 'Find',   label: 'Random sports channel',   hint: 'One random live sports stream', accent: 'emerald', icon: <CmdIcon name="ball" />, run: findRandomSportsChannel },
    { id: 'random-any', group: 'Find',     label: 'Random any channel',      hint: 'Truly random — anything in your sources', accent: 'violet', icon: <CmdIcon name="grid" />, run: findRandomAnyChannel },
    { id: 'picker',     group: 'Find',     label: 'Open channel picker',     hint: 'Browse your favorites + library', accent: 'cyan', icon: <CmdIcon name="grid" />, run: openPickerEmpty },
    // DISCOVER
    { id: 'trending',   group: 'Discover', label: 'Trending channels',       hint: 'YT / Twitch / Reddit / Bluesky composite', accent: 'rose', icon: <CmdIcon name="flame" />, run: openTrendingPanel },
    { id: 'allgames',   group: 'Discover', label: 'All games today',         hint: 'Live, scheduled, and final',  accent: 'emerald', icon: <CmdIcon name="ball" />, run: openAllGamesPanel },
    { id: 'youtube',    group: 'Discover', label: 'Add YouTube channel',     hint: 'Paste URL · search · favorites', accent: 'rose', icon: <CmdIcon name="play" />, run: openYouTubePanel },
    { id: 'coverage',   group: 'Discover', label: 'Broadcaster coverage',    hint: 'Alias gaps and discovery report', accent: 'cyan', icon: <CmdIcon name="broadcast" />, run: openCoveragePanel },
    { id: 'news',       group: 'Discover', label: 'Find local news',         hint: 'Random local news station',   accent: 'amber',   icon: <CmdIcon name="news" />, disabled: searchingNews, run: findLocalNews },
    // SAVED
    { id: 'favorites',  group: 'Saved',    label: 'Open favorites',          hint: 'Slide-in panel for management', accent: 'amber', icon: <CmdIcon name="heart" />, run: openFavoritesPanel },
    { id: 'blacklist',  group: 'Saved',    label: 'Manage blacklist',        hint: 'Channels excluded from random fill', accent: 'amber', icon: <CmdIcon name="ban" />, run: openBlacklistPanel },
    { id: 'settings',   group: 'Saved',    label: 'Multi-view settings',     hint: 'Player type, max slots, duplicate rules', accent: 'cyan', icon: <CmdIcon name="gear" />, run: openSettingsPanel },
    // VIEW
    { id: 'layout',     group: 'View',     label: 'Change layout',           hint: 'Grid / featured / dual / theatre', accent: 'cyan', icon: <CmdIcon name="layout" />, run: openLayoutPanel },
    { id: 'theatre',    group: 'View',     label: isTheatreMode ? 'Exit theatre mode' : 'Enter theatre mode', hint: 'Hide all chrome', accent: 'amber', icon: <CmdIcon name="theatre" />, disabled: streams.length === 0, run: () => setTheatreMode((v) => !v) },
    { id: 'ticker',     group: 'View',     label: autoFillSettings.showLiveScoresTicker ? 'Hide live scores ticker' : 'Show live scores ticker', hint: 'Bottom-edge running ticker', accent: 'emerald', icon: <CmdIcon name="ticker" />, run: toggleTicker },
    { id: 'clear',      group: 'View',     label: 'Clear all streams',       hint: 'Remove every tile', accent: 'rose', icon: <CmdIcon name="trash" />, disabled: streams.length === 0, run: () => setShowClearConfirm(true) }
  ], [
    openSearch, handleAutoFill, openPickerEmpty, searchingNews, findLocalNews,
    findRandomSportsChannel, findRandomAnyChannel,
    openTrendingPanel, openAllGamesPanel, openYouTubePanel, openCoveragePanel,
    openFavoritesPanel, openBlacklistPanel, openSettingsPanel, openLayoutPanel,
    isTheatreMode, streams.length, autoFillSettings.showLiveScoresTicker,
    toggleTicker, setShowClearConfirm, setTheatreMode
  ]);
}
