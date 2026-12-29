import React from 'react';

const EventFilters = ({
  getAvailableSports, selectedSports, selectedLeagues, clearAllFilters, toggleSportFilter,
  getAvailableLeagues, toggleLeagueFilter
}) => {
  return (
    <div className="space-y-4">
      {/* Sport Filters */}
      {getAvailableSports().length > 1 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium text-slate-400">Filter by Sport</h4>
            {(selectedSports.size > 0 || selectedLeagues.size > 0) && (
              <button
                onClick={clearAllFilters}
                className="text-xs text-blue-400 hover:text-blue-300"
              >
                Clear all
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {getAvailableSports().map(({ sport, count }) => (
              <button
                key={sport}
                onClick={() => toggleSportFilter(sport)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium transition-all ${
                  selectedSports.has(sport)
                    ? 'bg-blue-500/20 text-blue-300 ring-2 ring-blue-500/50'
                    : 'bg-slate-800/50 text-slate-400 hover:bg-slate-800'
                }`}
              >
                {sport} ({count})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* League Filters */}
      {getAvailableLeagues().length > 1 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium text-slate-400">Filter by League</h4>
          <div className="flex flex-wrap gap-2">
            {getAvailableLeagues().map(({ league, count }) => (
              <button
                key={league}
                onClick={() => toggleLeagueFilter(league)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium transition-all ${
                  selectedLeagues.has(league)
                    ? 'bg-emerald-500/20 text-emerald-300 ring-2 ring-emerald-500/50'
                    : 'bg-slate-800/50 text-slate-400 hover:bg-slate-800'
                }`}
              >
                {league} ({count})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default EventFilters;
