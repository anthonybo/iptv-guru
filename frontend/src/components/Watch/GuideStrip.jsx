import React from 'react';
import { ROWS, t, fmt, fmtTick } from './watchUtils';

/** The five-row guide strip under the picture. */
export default function GuideStrip({
  now, channels, cursor, ticks, pct, stripRef, lineup, lineupError, loadLineup,
  rows, first, playingIdx, listOf, winStart, winEnd, tune, setHi
}) {
  return (
    <section className="wp-guide" aria-label="What else is on">
      <div className="wp-ghead">
        <span className="lbl">
          {new Date(now).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
          {channels.length > 0 && <span className="faint num"> · {cursor + 1} of {channels.length}</span>}
        </span>
        <div className="wp-ticks">
          {ticks.map(tk => <span key={tk} className="num" style={{ left: `${pct(tk)}%` }}>{fmtTick(tk)}</span>)}
        </div>
      </div>
      <div className="wp-gbody" ref={stripRef}>
        {!lineup && !lineupError && Array.from({ length: ROWS }, (_, i) => <div key={i} className="wp-row skel"><span /><span /></div>)}
        {lineupError && <div className="wp-gmsg">Couldn&rsquo;t load the guide: {lineupError} <button type="button" className="wp-link" onClick={loadLineup}>Try again</button></div>}
        {rows.map((c, i) => {
          const ri = first + i;
          const isPlaying = ri === playingIdx;
          const isHi = ri === cursor;
          const list = listOf(c).filter(p => t(p.stop) > winStart && t(p.start) < winEnd);
          return (
            <div key={c.key} className={`wp-row ${isHi ? 'hi' : ''} ${isPlaying ? 'playing' : ''}`}>
              <button type="button" className="wp-chl" onClick={() => (isHi ? tune(c) : setHi(ri === playingIdx ? null : ri))}
                onDoubleClick={() => tune(c)} title={isPlaying ? `${c.name} (playing)` : `Preview ${c.name}; click again to tune`}>
                <span className="n num">{c.number}</span>
                {c.logo ? <img className={`wp-logo ${c.logoDarkInk ? 'ink' : ''}`} src={c.logo} alt="" /> : <span className="wp-logo" />}
                <span className="nm">
                  <b>{c.name}</b>
                  {isPlaying && <small><span className="wp-dot" aria-hidden="true" />Watching</small>}
                </span>
              </button>
              <div className="wp-lane">
                {list.length === 0 && <div className="wp-cell none" style={{ left: 0, width: '100%' }}><b>No listings</b></div>}
                {list.map(p => {
                  const l = pct(t(p.start)), r = pct(t(p.stop));
                  const on = t(p.start) <= now && t(p.stop) > now;
                  return (
                    <button type="button" key={p.start} className={`wp-cell ${on ? 'now' : ''} ${t(p.stop) <= now ? 'past' : ''} ${on && isHi ? 'f' : ''}`}
                      style={{ left: `calc(${l}% + 3px)`, width: `calc(${r - l}% - 6px)` }}
                      onClick={() => (isHi ? (on ? tune(c) : null) : setHi(ri === playingIdx ? null : ri))}
                      onDoubleClick={() => tune(c)}>
                      <b>
                        {on && isPlaying && <span className="wp-dot" aria-hidden="true" />}
                        {on && p.isLive && <span className="wp-live">LIVE</span>}
                        <span className="tt">{p.title}</span>
                        {p.episode && <span className="ep">{p.episode}</span>}
                      </b>
                      <span className="tm num">{t(p.start) < winStart ? '← ' : ''}{fmt(p.start).replace(/\s?[AP]M$/i, '')}–{fmt(p.stop).replace(/\s?[AP]M$/i, '')}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {now >= winStart && now < winEnd && rows.length > 0 && (
          <div className="wp-nowline" style={{ left: `calc(var(--wp-label) + (100% - var(--wp-label)) * ${pct(now) / 100})` }}>
            <span className="num">{fmt(now).replace(/\s?[AP]M$/i, '')}</span>
          </div>
        )}
      </div>
    </section>
  );
}
