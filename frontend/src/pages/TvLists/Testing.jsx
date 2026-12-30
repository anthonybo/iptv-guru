import React from 'react';
import { Icon } from './parts';

const quality = (r) => (r && r !== 'unknown' ? ` in ${r}` : '');
const ago = (at) => {
  const min = Math.round((Date.now() - new Date(at)) / 60000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
};

/** What the last test said, in words. Nothing when it was never tested. */
function verdict(r) {
  if (r?.status === 'ok') return { is: 'ok', text: `Plays${quality(r.resolution)}` };
  if (r?.status === 'slow') return { is: 'few', text: `Plays${quality(r.resolution)}, slow to start` };
  if (r?.status === 'failed') return { is: 'none', text: r.error || 'Doesn’t play' };
  if (r?.status === 'skipped') return { is: 'few', text: `Not tested: ${r.error}` };
  return null;
}

/** Where a row's test stands: 'now', 'waiting' or nothing. */
export const stateOf = (run, key) => (run.now === key ? 'now' : run.waiting.includes(key) ? 'waiting' : null);

export function Verdict({ result, state, step }) {
  if (state === 'now') return <span className="tvl-v now" role="status">Testing {step}</span>;
  if (state === 'waiting') return <span className="tvl-v">Waiting to test</span>;
  const v = verdict(result);
  return v && <span className={`tvl-v ${v.is}`} title={`${v.text}${result.testedAt ? `, tested ${ago(result.testedAt)}` : ''}`}>{v.text}</span>;
}

/** What the Test button itself says once there is a result; pressing it tests again. */
const onButton = (r) => (r?.status === 'ok' || r?.status === 'slow'
  ? { is: r.status === 'ok' ? 'ok' : 'few', text: r.resolution && r.resolution !== 'unknown' ? r.resolution : 'Plays', icon: 'check' }
  : r?.status === 'failed' ? { is: 'none', text: 'Failed' } : { is: '', text: 'Test' });

/** Preview and Test, for one row. `what` tells screen readers which. */
export function TestButtons({ what, state, result, open, onPreview, onTest }) {
  const b = onButton(result);
  return (
    <>
      <button type="button" className="tvl-ib tvl-see" onClick={onPreview} aria-pressed={open} aria-label={`Preview ${what}`} title="Preview"><Icon name="play" /></button>
      <button type="button" className={`tvl-b s tvl-test ${state ? '' : b.is}`} onClick={onTest} disabled={!!state} aria-label={`Test ${what}`} title={b.is ? 'Test again' : 'Test'}>
        {state === 'now' ? <i className="tvl-spin" aria-hidden="true" /> : <>{b.icon && <Icon name={b.icon} />}{b.text}</>}
      </button>
    </>
  );
}

/** Along the bottom while tests run, then what they said, until it is closed or the next test. */
export function RunBar({ run, last, onStop, onClose }) {
  if (run.now) {
    return (
      <div className="tvl-run">
        <i className="tvl-spin" aria-hidden="true" />
        <span className="tvl-t"><b>Testing {run.name}</b><small>{[run.step, run.waiting.length ? `${run.waiting.length} to go` : ''].filter(Boolean).join(', ') || 'Waiting for a picture'}</small></span>
        <button type="button" className="tvl-b s" onClick={onStop}>Stop</button>
      </div>
    );
  }
  if (!last) return null;
  const v = last.result ? verdict(last.result) : { is: last.played === last.of ? 'ok' : last.played ? 'few' : 'none', text: `${last.played} of ${last.of} play` };
  return (
    <div className={`tvl-run done ${v.is}`} role="status">
      <span className="tvl-t"><b>{v.text}</b><small>{last.name || 'Test finished'}</small></span>
      <button type="button" className="tvl-b s" onClick={onClose}>Close</button>
    </div>
  );
}
