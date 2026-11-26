import React from 'react';
import { Icon, I } from './WatchIcons';
import { feedKey, hostOf, readingOf } from './watchUtils';

/** The Feeds popover: every feed for the channel, with Play / Test and the shared-account warning. */
export default function FeedsPopover({
  playingName, feeds, feedIdx, failed, probes, gaveUp, playing, testingAll, testAll, testOne,
  sharesAccount, confirmKey, setConfirmKey, playFeed, setFeedsOpen
}) {
  return (
    <div className="wp-pop wp-feeds" id="wp-feeds" role="dialog" aria-label="Feeds">
      <div className="fhead">
        <div>
          <h2>Feeds for {playingName}</h2>
          <span className="sub">{feeds.length} feed{feeds.length === 1 ? '' : 's'}, one per account, best first</span>
        </div>
        <span className="wp-sp" />
        {feeds.length > 1 && (
          <button type="button" className="wp-btn sm" onClick={testAll}>{testingAll ? 'Stop' : 'Test all'}</button>
        )}
        <button type="button" className="wp-btn quiet icon sm" onClick={() => setFeedsOpen(false)} title="Close (Esc)"><Icon d={I.x} /></button>
      </div>
      <ul className="flist">
        {feeds.map((f, i) => {
          const key = feedKey(f);
          const q = probes[key];
          const isOn = i === feedIdx;
          const why = failed[key];
          const shared = sharesAccount(f);
          return (
            <li key={key} className={`feed ${isOn ? 'on' : ''} ${why ? 'failed' : ''}`}>
              <span className="no num">{i + 1}</span>
              <span className="nm">
                <b>{hostOf(f.sourceName) || 'Account'}</b>
                <span>{(f.name || '').trim()}</span>
              </span>
              <span className="st">
                {isOn ? <span className="ok">{gaveUp ? 'Stopped' : playing ? 'Playing' : 'Connecting'}</span>
                  : q?.status === 'testing' ? <><span className="wp-spin" />Reading</>
                    : <button type="button" className="wp-btn sm" onClick={() => (shared ? setConfirmKey(key) : playFeed(i))}>Play</button>}
              </span>
              {why && <span className="msg bad">Didn&rsquo;t play: {why}</span>}
              {q && q.status !== 'testing' && (
                <span className={`msg ${q.status === 'passed' ? '' : 'bad'} num`}>
                  {q.status === 'passed' ? readingOf(q) : `Test failed: ${q.error || 'no video'}`}
                </span>
              )}
              {!isOn && !q && (
                <span className="msg faint">
                  <button type="button" className="wp-link" onClick={() => (shared ? setConfirmKey(`test:${key}`) : testOne(f))}>Test</button>
                  {' '}reads about 5 seconds of this feed
                </span>
              )}
              {shared && (
                <span className="msg warn"><Icon d={I.warn} className="wp-i sm" />A Multi-View tile is using this account. Many accounts allow one connection, so this may stop that tile.</span>
              )}
              {(confirmKey === key || confirmKey === `test:${key}`) && (
                <span className="confirm">
                  <button type="button" className="wp-btn sm primary" onClick={() => {
                    setConfirmKey(null);
                    if (confirmKey === key) playFeed(i); else testOne(f);
                  }}>{confirmKey === key ? 'Switch anyway' : 'Test anyway'}</button>
                  <button type="button" className="wp-btn sm" onClick={() => setConfirmKey(null)}>Cancel</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {feeds.length > 1 && (
        <div className="ffoot">Test all skips the playing feed and accounts a Multi-View tile is using.</div>
      )}
    </div>
  );
}
