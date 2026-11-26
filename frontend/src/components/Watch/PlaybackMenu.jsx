import React from 'react';
import { Icon, I } from './WatchIcons';
import { PLAYBACK } from './watchUtils';

/** Playback menu: which player plays the feed (TS, HLS, HLS remux, test video). */
export default function PlaybackMenu({ menuOpen, setMenuOpen, setFeedsOpen, pbLabel, playback, setPlayback, playFeed, feedIdx }) {
  return (
    <div className="wp-menuwrap">
      <button type="button" className="wp-btn full" aria-haspopup="menu" aria-expanded={menuOpen}
        onClick={() => { setMenuOpen(o => !o); setFeedsOpen(false); }}>
        <Icon d={I.sliders} />Playback · {pbLabel}<Icon d={I.down} className="wp-i sm end" />
      </button>
      {menuOpen && (
        <div className="wp-pop wp-menu" role="menu">
          <div className="mh">Player</div>
          {PLAYBACK.map(p => (
            <button key={p.id} type="button" role="menuitemradio" aria-checked={playback === p.id}
              onClick={() => { setPlayback(p.id); setMenuOpen(false); playFeed(feedIdx); }}>
              <Icon d={I.check} className="wp-i ck" />
              <span>{p.label}<small>{p.hint}</small></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
