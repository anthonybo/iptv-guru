import React, { useState, useEffect } from 'react';
import apiClient from './utils/apiClient';
import GuideFixDrawer from './components/Editor/GuideFixDrawer';
import EditorHeader from './components/Editor/EditorHeader';
import CategorySidebar from './components/Editor/CategorySidebar';
import ChannelCard from './components/Editor/ChannelCard';
import CategoryManager from './components/Editor/CategoryManager';
import ChannelDetailDrawer from './components/Editor/ChannelDetailDrawer';
import EditorDialogs from './components/Editor/EditorDialogs';
import { buildDummyPrograms } from './components/Editor/dummyPrograms';

const IPTVEditor = ({ matchedChannels, onUpdateMatches, onNavigateToPlayer, sessionId, fixGuideChannel, onFixGuideClose, onEpgMatch }) => {
  // The matcher for one channel ("Fix guide data"), opened from the Watch page or a channel's drawer.
  const [fixChannel, setFixChannel] = useState(fixGuideChannel || null);
  useEffect(() => { if (fixGuideChannel) setFixChannel(fixGuideChannel); }, [fixGuideChannel]);
  const closeFix = () => { setFixChannel(null); onFixGuideClose?.(); };
  const [channels, setChannels] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [editingChannel, setEditingChannel] = useState(null);
  const [editingCategory, setEditingCategory] = useState(null);
  const [selectedChannelDetail, setSelectedChannelDetail] = useState(null);
  const [channelEpgData, setChannelEpgData] = useState([]);
  const [loadingEpg, setLoadingEpg] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('channels'); // 'channels', 'categories', 'epg'
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [publishResult, setPublishResult] = useState(null);
  const [channelToRemove, setChannelToRemove] = useState(null);
  const [removingChannel, setRemovingChannel] = useState(false);
  const [sources, setSources] = useState([]);
  const [globalAutoDetect, setGlobalAutoDetect] = useState(false);
  const [refreshingLiveEvents, setRefreshingLiveEvents] = useState(false);
  const [testingChannelId, setTestingChannelId] = useState(null);
  const [testedChannels, setTestedChannels] = useState({});

  // Load matched channels and sources from database
  useEffect(() => {
    loadMatchedChannels();
    loadSources();
  }, []);

  const loadSources = async () => {
    try {
      const response = await apiClient.get('/iptv/sources');
      if (response.data && Array.isArray(response.data.sources)) {
        setSources(response.data.sources);
        // Set global auto-detect if any source has it enabled
        setGlobalAutoDetect(response.data.sources.some(s => s.auto_detect_live === 1));
      }
    } catch (error) {
      console.error('Failed to load sources:', error);
    }
  };

  const loadMatchedChannels = async () => {
    try {
      setLoading(true);
      const response = await apiClient.get('/epg/matched-channels');

      if (response.data && Array.isArray(response.data.channels)) {
        setChannels(response.data.channels);

        // Extract unique categories
        const categoryMap = new Map();
        response.data.channels.forEach(ch => {
          const category = ch.group_title || 'Uncategorized';
          if (!categoryMap.has(category)) {
            categoryMap.set(category, {
              name: category,
              channelCount: 0
            });
          }
          categoryMap.get(category).channelCount++;
        });

        setCategories(Array.from(categoryMap.values()));
      }
    } catch (error) {
      console.error('Failed to load matched channels:', error);
    } finally {
      setLoading(false);
    }
  };

  const filteredChannels = channels.filter(ch => {
    const matchesSearch = !searchTerm ||
      ch.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      ch.epg_channel_name?.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesCategory = !selectedCategory ||
      (ch.group_title || 'Uncategorized') === selectedCategory;

    return matchesSearch && matchesCategory;
  });

  const handleSaveChannel = async (channel) => {
    try {
      // TODO: Implement API endpoint to update channel metadata
      await apiClient.put(`/epg/matched-channels/${channel.iptv_channel_id}`, {
        name: channel.name,
        logo: channel.logo,
        group_title: channel.group_title
      });

      // Update local state
      setChannels(prev => prev.map(ch =>
        ch.iptv_channel_id === channel.iptv_channel_id ? channel : ch
      ));

      setEditingChannel(null);
      loadMatchedChannels(); // Refresh to update categories
    } catch (error) {
      console.error('Failed to save channel:', error);
    }
  };

  const handleRemoveChannel = async () => {
    if (!channelToRemove || removingChannel) return;

    setRemovingChannel(true);

    try {
      await apiClient.delete(`/epg/matched-channels/${channelToRemove.match_id}`);
      // Remove all channels with this match_id (removes from all sources)
      setChannels(prev => prev.filter(ch => ch.match_id !== channelToRemove.match_id));
      setChannelToRemove(null);
      loadMatchedChannels(); // Refresh categories
    } catch (error) {
      console.error('[IPTVEditor] Delete failed:', {
        status: error.response?.status,
        data: error.response?.data,
        channelData: channelToRemove
      });
      alert(`Failed to remove channel: ${error.response?.data?.error || error.message}`);
      setChannelToRemove(null);
    } finally {
      setRemovingChannel(false);
    }
  };

  const handleToggleDummyEpg = async (matchId, useDummyEpg) => {
    try {
      await apiClient.put(`/epg/matched-channels/${matchId}/dummy-epg`, {
        useDummyEpg
      });

      // Update local state
      setChannels(prev => prev.map(ch =>
        ch.match_id === matchId ? { ...ch, use_dummy_epg: useDummyEpg ? 1 : 0 } : ch
      ));
    } catch (error) {
      console.error('Failed to toggle dummy EPG:', error);
    }
  };

  const handleToggleLivePrefix = async (channelId, enableLivePrefix) => {
    try {
      await apiClient.patch(`/iptv/channels/${channelId}/live-prefix`, {
        enableLivePrefix
      });

      // Update local state
      setChannels(prev => prev.map(ch =>
        ch.iptv_channel_id === channelId ? { ...ch, enable_live_prefix: enableLivePrefix ? 1 : 0 } : ch
      ));
    } catch (error) {
      console.error('Failed to toggle live prefix:', error);
    }
  };

  const handleToggleGlobalAutoDetect = async (enabled) => {
    try {
      // Update all sources
      const updatePromises = sources.map(source =>
        apiClient.patch(`/iptv/sources/${source.id}/auto-detect-live`, {
          autoDetectLive: enabled
        })
      );

      await Promise.all(updatePromises);

      // Update local state
      setGlobalAutoDetect(enabled);
      setSources(prev => prev.map(s => ({ ...s, auto_detect_live: enabled ? 1 : 0 })));
      setChannels(prev => prev.map(ch => ({ ...ch, sourceAutoDetectLive: enabled ? 1 : 0 })));
    } catch (error) {
      console.error('Failed to toggle global auto-detect:', error);
    }
  };

  const handleRenameCategory = async (oldName, newName) => {
    try {
      // Update all channels in this category
      const updatedChannels = channels.map(ch =>
        (ch.group_title || 'Uncategorized') === oldName
          ? { ...ch, group_title: newName }
          : ch
      );

      // TODO: Implement batch update API endpoint
      await apiClient.post('/epg/matched-channels/batch-update-category', {
        oldCategory: oldName,
        newCategory: newName
      });

      setChannels(updatedChannels);
      setEditingCategory(null);
      loadMatchedChannels();
    } catch (error) {
      console.error('Failed to rename category:', error);
    }
  };

  const handleToggleInlineTest = (channel) => {
    // Use iptv_channel_table_id as unique identifier (most reliable)
    const uniqueKey = channel.iptv_channel_table_id || `${channel.match_id}_${channel.source_id}`;

    if (testingChannelId === uniqueKey) {
      // Close inline player
      setTestingChannelId(null);
    } else {
      // Open inline player for this channel
      setTestingChannelId(uniqueKey);
      // Mark as tested
      setTestedChannels(prev => ({
        ...prev,
        [uniqueKey]: new Date().toISOString()
      }));
    }
  };

  const handleChannelClick = async (channel) => {
    setSelectedChannelDetail(channel);
    setLoadingEpg(true);

    try {
      // Check if this is a dummy EPG channel (either no epg_channel_id or starts with "dummy_")
      const isDummyChannel = channel.use_dummy_epg === 1 ||
                            !channel.epg_channel_id ||
                            (channel.epg_channel_id && channel.epg_channel_id.startsWith('dummy_'));

      if (isDummyChannel) {
        setChannelEpgData(buildDummyPrograms(channel));
      } else if (channel.epg_channel_id) {
        // Fetch real EPG data for channels with EPG match
        const response = await apiClient.get(`/epg/channel-programs/${channel.epg_channel_id}`);
        setChannelEpgData(response.data.programs || []);
      } else {
        // No EPG data available
        setChannelEpgData([]);
      }
    } catch (error) {
      console.error('Failed to load EPG data:', error);
      setChannelEpgData([]);
    } finally {
      setLoadingEpg(false);
    }
  };

  const handleCloseDetail = () => {
    setSelectedChannelDetail(null);
    setChannelEpgData([]);
  };

  const handlePublishUpdates = async () => {
    setPublishing(true);
    setShowPublishModal(false);

    try {
      // Call the update endpoint to regenerate all credentials
      const response = await apiClient.post('/generate/update-all');

      if (response.data.success) {
        if (response.data.updatedCount === 0) {
          setPublishResult({
            success: false,
            message: 'No existing credentials to update. Please create credentials from the Credentials tab first.'
          });
        } else {
          setPublishResult({
            success: true,
            message: `Successfully updated ${response.data.updatedCount} credential(s) with ${response.data.channelCount} channels!`
          });
        }
      }
    } catch (error) {
      console.error('Failed to publish updates:', error);
      setPublishResult({
        success: false,
        message: error.response?.data?.error || error.message
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleRefreshLiveEvents = async () => {
    try {
      setRefreshingLiveEvents(true);
      const response = await apiClient.post('/live-events/refresh');

      if (response.data.success) {
        console.log(`Refreshed ${response.data.totalFetched} events, stored ${response.data.totalStored}`);
        // Optionally show success message to user
      }
    } catch (error) {
      console.error('Failed to refresh live events:', error);
    } finally {
      setRefreshingLiveEvents(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-slate-950">
      <EditorHeader
        channels={channels}
        categories={categories}
        publishing={publishing}
        handleRefreshLiveEvents={handleRefreshLiveEvents}
        refreshingLiveEvents={refreshingLiveEvents}
        setShowPublishModal={setShowPublishModal}
        setViewMode={setViewMode}
        viewMode={viewMode}
      />

      {/* Content */}
      {/* Phones: categories stack above the list (capped, scrolls) instead of a 256px side column. */}
      <div className="flex flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <CategorySidebar
            setSelectedCategory={setSelectedCategory}
            selectedCategory={selectedCategory}
            channels={channels}
            categories={categories}
        />

        {/* Main Content */}
        <div className="flex-1 md:overflow-y-auto">
          {viewMode === 'channels' && (
            <div className="p-4 sm:p-6">
              {/* Global Auto-Detect LIVE Toggle */}
              <div className="mb-6 rounded-lg border border-slate-700 bg-slate-900/50 p-4">
                <label className="flex items-center justify-between cursor-pointer">
                  <div className="flex-1">
                    <div className="font-semibold text-slate-200">Auto-Detect LIVE for all channels</div>
                    <p className="mt-1 text-xs text-slate-400">
                      Automatically add "LIVE:" prefix to currently airing programs across all channels
                    </p>
                  </div>
                  <div className="relative ml-4">
                    <input
                      type="checkbox"
                      checked={globalAutoDetect}
                      onChange={(e) => handleToggleGlobalAutoDetect(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-700 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                  </div>
                </label>
              </div>

              {/* Search */}
              <div className="mb-6">
                <input
                  type="text"
                  placeholder="Search channels..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-slate-200 placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>

              {/* Channel List */}
              <div className="space-y-3">
                {loading ? (
                  <div className="py-12 text-center text-slate-400">Loading channels...</div>
                ) : filteredChannels.length === 0 ? (
                  <div className="py-12 text-center text-slate-400">
                    {searchTerm ? 'No channels match your search' : 'No matched channels yet'}
                  </div>
                ) : (
                  filteredChannels.map((channel) => {
                    const uniqueKey = channel.iptv_channel_table_id || `${channel.match_id}_${channel.source_id}`;

                    return (
                      <ChannelCard
                        key={`${channel.iptv_channel_table_id || channel.match_id}-${channel.source_id}`}
                        channel={channel}
                        isEditing={editingChannel?.match_id === channel.match_id}
                        isTesting={testingChannelId === uniqueKey}
                        testedAt={testedChannels[uniqueKey]}
                        sessionId={sessionId}
                        onEdit={() => setEditingChannel(channel)}
                        onSave={handleSaveChannel}
                        onCancel={() => setEditingChannel(null)}
                        onRemove={() => setChannelToRemove(channel)}
                        onClick={() => handleChannelClick(channel)}
                        onToggleDummyEpg={handleToggleDummyEpg}
                        onToggleLivePrefix={handleToggleLivePrefix}
                        onToggleTest={() => handleToggleInlineTest(channel)}
                      />
                    );
                  })
                )}
              </div>
            </div>
          )}

          {viewMode === 'categories' && (
            <div className="p-6">
              <CategoryManager
                categories={categories}
                channels={channels}
                onRenameCategory={handleRenameCategory}
              />
            </div>
          )}

          {viewMode === 'epg' && (
            <div className="p-6">
              <div className="py-12 text-center text-slate-400">
                EPG Editor coming soon...
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Channel Detail Drawer */}
      {selectedChannelDetail && (
        <ChannelDetailDrawer
          channel={selectedChannelDetail}
          epgData={channelEpgData}
          loadingEpg={loadingEpg}
          sessionId={sessionId}
          onClose={handleCloseDetail}
          onNavigateToPlayer={() => {
            onNavigateToPlayer?.(selectedChannelDetail);
            handleCloseDetail();
          }}
          onFixGuide={() => {
            const c = selectedChannelDetail;
            setFixChannel({
              id: c.iptv_channel_id, name: c.name || c.iptv_channel_name, tvgId: c.epg_channel_id,
              logo: c.logo, url: c.url, sourceId: c.source_id
            });
            handleCloseDetail();
          }}
        />
      )}

      {fixChannel && (
        <GuideFixDrawer
          channel={fixChannel}
          sessionId={sessionId}
          matchedChannels={matchedChannels}
          onEpgMatch={onEpgMatch}
          onClose={closeFix}
        />
      )}

      <EditorDialogs
        showPublishModal={showPublishModal}
        setShowPublishModal={setShowPublishModal}
        channels={channels}
        handlePublishUpdates={handlePublishUpdates}
        publishResult={publishResult}
        setPublishResult={setPublishResult}
        channelToRemove={channelToRemove}
        setChannelToRemove={setChannelToRemove}
        handleRemoveChannel={handleRemoveChannel}
        removingChannel={removingChannel}
      />
    </div>
  );
};

export default IPTVEditor;
