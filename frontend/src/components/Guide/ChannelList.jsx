import React, { memo, useEffect, useRef } from 'react';
import './ChannelList.css';

const MIN = 60000;
const t = (d) => new Date(d).getTime();
const clock = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * The guide as a list, for touch screens (useMediaQuery's STACKED_QUERY): every channel with what
 * is on and what comes next, scrolled by the page itself. The timelines of CouchGuide and the
 * watch page show five rows moved by keys or a wheel, which a finger can't do.
 *
 * `at` is the moment shown (now, or a later time picked above the list); a tap calls `onPick`.
 */
function ChannelList({ channels, listOf, now, at = now, playingKey = null, scrollTo = null, onPick }) {
  const root = useRef(null);
  useEffect(() => {
    if (!scrollTo) return;
    const row = [...(root.current?.children || [])].find((el) => el.dataset.key === scrollTo);
    row?.scrollIntoView({ block: 'center' });
  }, [scrollTo]);

  return (
    <ul className="cl-list" ref={root}>
      {channels.map((c) => {
        const list = listOf(c);
        const on = list.find((p) => t(p.start) <= at && t(p.stop) > at) || null;
        const next = list.find((p) => t(p.start) >= (on ? t(on.stop) : at)) || null;
        const airing = on && t(on.start) <= now && t(on.stop) > now;
        const playing = c.key === playingKey;
        return (
          <li key={c.key} data-key={c.key}>
            <button type="button" className={playing ? 'playing' : ''} aria-current={playing || undefined}
              aria-label={`${c.name}${on ? `: ${on.title}` : ''}${playing ? ', watching' : ''}`} onClick={() => onPick(c)}>
              <span className="cl-ch">
                {c.logo ? <img className={c.logoDarkInk ? 'ink' : ''} src={c.logo} alt="" loading="lazy" /> : <b>{c.name}</b>}
                <small>{c.number}</small>
              </span>
              <span className="cl-show">
                <span className="cl-title">
                  {airing && (on.isLive || on.game?.live) && <i className="cl-live">LIVE</i>}
                  <b>{on ? on.title : 'No listings'}</b>
                </span>
                <span className="cl-meta">
                  {playing && <em>Watching</em>}
                  {on?.game && (on.game.live || on.game.final)
                    ? `${on.game.away.abbr || on.game.away.name} ${on.game.away.score} – ${on.game.home.score} ${on.game.home.abbr || on.game.home.name}`
                    : on ? `${clock(on.start)} – ${clock(on.stop)}` : c.name}
                </span>
                {airing && <span className="cl-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, ((now - t(on.start)) / (t(on.stop) - t(on.start))) * 100)}%` }} /></span>}
                {next && <span className="cl-next">{clock(next.start)} {next.title}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export default memo(ChannelList);

/** Times to jump to: now, then every half hour for three hours and every hour up to twelve. */
export function laterTimes(now) {
  // A time about to start counts as now: tapping it in its last minute did nothing.
  const first = Math.floor((now + 2 * MIN) / (30 * MIN)) * 30 * MIN + 30 * MIN;
  const half = Array.from({ length: 6 }, (_, i) => first + i * 30 * MIN);
  const hour = Math.floor(half[5] / (60 * MIN)) * 60 * MIN + 60 * MIN;
  return [...half, ...Array.from({ length: 9 }, (_, i) => hour + i * 60 * MIN)];
}
