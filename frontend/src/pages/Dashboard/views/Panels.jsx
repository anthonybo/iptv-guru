import React from 'react';
import { Busy, Games, GuideBox, Needs, Playing, States, StorageBox, Weeks } from '../bits';
import { num, usable } from '../say';

/** Everything on one screen. */
export default function Panels({ data, now, onList }) {
  return (
    <div className="dash-panels">
      <section className="dash-box a"><div className="dash-row"><h2>Accounts</h2><span className="soft">{num(data.accounts.total)} in all</span></div>
        <p><span className="dash-big">{num(usable(data))}</span> <span className="soft">you can watch from</span></p>
        <States accounts={data.accounts} onList={onList} tall />
        <h3>Expiring, week by week</h3><Weeks accounts={data.accounts} now={data.at} />
      </section>
      <div className="b"><Needs data={data} onList={onList} /></div>
      <div className="a"><Games games={data.games} /></div>
      <div className="b"><Playing now={now} /></div>
      {data.busy && <section className="dash-box c"><h2>How busy the app was</h2><Busy busy={data.busy} now={data.at} /></section>}
      <div className="c"><GuideBox guide={data.guide} now={data.at} /></div>
      <div className="c"><StorageBox storage={data.storage} /></div>
    </div>
  );
}
