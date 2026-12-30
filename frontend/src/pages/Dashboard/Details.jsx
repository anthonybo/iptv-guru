import React from 'react';
import AiMatchingPanel from '../../components/Dashboard/AiMatchingPanel';
import CommercialDetectionPanel from '../../components/Dashboard/CommercialDetectionPanel';
import { ago, lasted, num, pageName, size, some } from './say';

/** For looking under the bonnet: the server, who has the app open, AI matching and ad detection. Read only once opened. */
export default function Details({ now }) {
  return (
    <div className="dash-details">
      {now && (
        <div className="dash-panels">
          <section className="dash-box a"><h2>Server</h2>
            <dl><div><dt>Up for</dt><dd>{lasted(now.server.up)}</dd></div><div><dt>Memory</dt><dd>{size(now.server.memory)}</dd></div><div><dt>Requests a minute</dt><dd>{num(now.server.perMinute)}</dd></div><div><dt>Failed since the start</dt><dd>{num(now.server.errors)} of {num(now.server.total)}</dd></div></dl>
            {now.server.failing.length > 0 && <><h3>Requests that failed</h3><ul className="dash-lines">{now.server.failing.map((f) => <li key={f.endpoint}><code>{f.endpoint}</code><span className="soft">{num(f.errors)} of {num(f.total)}</span></li>)}</ul></>}
          </section>
          <section className="dash-box b"><h2>Open now</h2><p className="soft">{some(now.people.length, 'browser tab')} in the last 5 minutes</p>
            <ul className="dash-lines">{now.people.map((p) => <li key={p.id}><span>{pageName(p.page)}</span><span className="soft">{p.phone ? 'Phone' : 'Computer'}, {ago(p.seen, now.at)}</span></li>)}</ul></section>
        </div>
      )}
      <div className="dash-dark"><AiMatchingPanel /></div>
      <div className="dash-dark"><h2>Ad detection</h2><CommercialDetectionPanel /></div>
    </div>
  );
}
