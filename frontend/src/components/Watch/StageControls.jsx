import React from 'react';
import { Icon, I } from './WatchIcons';

/** Control bar over the picture: pause, mute, volume, what's on, guide, picture-in-picture, full screen. */
export default function StageControls({
  previewing, paused, muted, volume, playing, gaveUp, playingNow, playingNum, playingName, playingLeft,
  guideHidden, pip, pipSupported, togglePause, toggleMute, changeVolume, setGuideHidden, togglePip, fullscreen
}) {
  return (
    <div className={`wp-ctrl ${previewing ? 'pin' : ''}`}>
      <button type="button" className="wp-btn quiet icon" onClick={togglePause} title={paused ? 'Play (Space)' : 'Pause (Space)'}>
        <Icon d={paused ? I.play : I.pause} />
      </button>
      <button type="button" className="wp-btn quiet icon" onClick={toggleMute} title={muted ? 'Unmute (M)' : 'Mute (M)'}>
        <Icon d={muted || volume === 0 ? I.mute : I.vol} />
      </button>
      <input type="range" className="wp-vol" min="0" max="1" step="0.05" aria-label="Volume"
        value={muted ? 0 : volume} onChange={(e) => changeVolume(parseFloat(e.target.value))}
        style={{ '--v': `${(muted ? 0 : volume) * 100}%` }} />
      <span className="wp-ctrl-t">
        {!playing && !gaveUp ? 'Connecting…' : playingNow && (
          <>
            <span className="lbl">{previewing ? `Playing on ${playingNum || playingName}` : 'Now'}</span>
            <b>{playingNow.title}</b>
            <span className="left num">{playingLeft} min left</span>
          </>
        )}
      </span>
      <span className="wp-sp" />
      <button type="button" className="wp-btn quiet icon wp-guidebtn" onClick={() => setGuideHidden(h => !h)} title={guideHidden ? 'Show guide (G)' : 'Hide guide (G)'}>
        <Icon d={I.guide} />
      </button>
      {pipSupported && (
        <button type="button" className={`wp-btn quiet icon ${pip ? 'on' : ''}`} onClick={togglePip}
          title={pip ? 'Bring the video back (P)' : 'Picture-in-picture: keep watching on other pages and sites (P)'}>
          <Icon d={I.pip} />
        </button>
      )}
      <button type="button" className="wp-btn quiet icon" onClick={fullscreen} title="Full screen">
        <Icon d={I.full} />
      </button>
    </div>
  );
}
