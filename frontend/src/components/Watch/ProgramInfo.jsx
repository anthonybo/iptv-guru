import React from 'react';
import { fmt } from './watchUtils';

/** The info column's channel row and programme: on now, its progress, description and what's next. */
export default function ProgramInfo({ subject, selectedChannel, playingName, onNow, next, progress, minsLeft, lineup, lineupError }) {
  return (
    <>
    <div className="wp-chrow">
      {(subject?.logo || selectedChannel.logo) && (
        <img className={`wp-logo ${subject?.logoDarkInk ? 'ink' : ''}`} src={subject?.logo || selectedChannel.logo} alt="" />
      )}
      <span className="nm"><b>{subject?.number ? `${subject.number} · ` : ''}{subject?.name || playingName}</b></span>
      {subject?.category && <span className="wp-tag">{subject.category}</span>}
    </div>
    {onNow ? (
      <>
        <h1>{onNow.title}</h1>
        {(onNow.episode || onNow.subTitle) && (
          <div className="wp-ep">{[onNow.episode, onNow.subTitle && `“${onNow.subTitle}”`].filter(Boolean).join(' · ')}</div>
        )}
        <div className="wp-meta num">
          {(onNow.isLive) && <span className="wp-live">LIVE</span>}
          <span>{fmt(onNow.start)}–{fmt(onNow.stop)}</span>
          <span className={`wp-bar ${onNow.isLive ? 'red' : ''}`}><i style={{ width: `${progress}%` }} /></span>
          <span className="left">{minsLeft} min left</span>
        </div>
        {onNow.description
          ? <p className="wp-desc">{onNow.description}</p>
          : <p className="wp-desc none">No description in the guide.</p>}
        {next && <div className="wp-next">Next <b className="num">{fmt(next.start)}</b> · {next.title}{next.subTitle ? ` · “${next.subTitle}”` : ''}</div>}
      </>
    ) : (
      <>
        <h1>{subject?.name || playingName}</h1>
        <p className="wp-desc none">
          {!lineup && !lineupError ? 'Loading the guide…'
            : lineupError ? `Couldn't load the guide: ${lineupError}`
              : subject ? 'No listings for this channel right now.'
                : 'This channel isn’t in your guide yet, so there are no listings to show.'}
        </p>
      </>
    )}
    </>
  );
}
