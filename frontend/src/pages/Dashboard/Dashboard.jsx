import React, { Suspense, lazy, useCallback, useRef, useState } from 'react';
import { THEMES, pick } from '../../themes/themes';
import ThemePicker from '../../themes/ThemePicker';
import useChoice from '../../themes/useChoice';
import { Tips } from './bits';
import { ago, inShort } from './say';
import { useDashboard } from './useDashboard';
import Panels from './views/Panels';
import './Dashboard.css';

export const VIEWS = [
  { id: 'panels', name: 'Panels', about: 'Everything on one screen', Component: Panels },
  { id: 'day', name: 'Day', about: 'Today from left to right', Component: lazy(() => import('./views/Day')) },
  { id: 'chain', name: 'Chain', about: 'From your accounts to the screen', Component: lazy(() => import('./views/Chain')) },
  { id: 'wall', name: 'Wall', about: 'Every account is a square', Component: lazy(() => import('./views/Wall')) },
  { id: 'games', name: 'Game day', about: 'Games first', Component: lazy(() => import('./views/GameDay')) }
];
const AccountSheet = lazy(() => import('./AccountSheet'));
const Details = lazy(() => import('./Details'));

/** Dashboard: how everything is doing, seen five ways in six colour themes. */
export default function Dashboard() {
  const { data, error, retry, now } = useDashboard();
  const [viewId, setView] = useChoice('dashboard.view');
  const [themeId, setTheme] = useChoice('dashboard.theme');
  const [list, setList] = useState(null); // { list } or { server }: accounts shown over the page
  const [deep, setDeep] = useState(false);
  const root = useRef(null);
  const view = pick(VIEWS, viewId);
  const theme = pick(THEMES, themeId);
  const close = useCallback(() => setList(null), []);
  const updated = data?.guide?.updates.find((u) => u.ok || u.partly)?.to;
  return (
    <div className="dash themed" data-theme={theme.id} ref={root}>
      <header>
        <div><h1>Dashboard</h1><p className="soft">{data ? inShort(data) : 'How everything is doing'}{updated ? ` Guide updated ${ago(updated, data.at)}.` : ''}</p></div>
        <ThemePicker theme={theme} onChoose={setTheme} />
      </header>
      <div className="dash-views" role="group" aria-label="View">{VIEWS.map((v) => <button key={v.id} type="button" aria-pressed={v.id === view.id} onClick={() => setView(v.id)} title={v.about}>{v.name}</button>)}</div>
      {error && <p role="alert">{data ? 'Couldn’t update these numbers' : 'The dashboard couldn’t be read'}: {error}. <button type="button" className="dash-link" onClick={retry}>Try again</button></p>}
      {!data && !error && <p className="load-late soft" role="status">Loading…</p>}
      {data && (
        <>
          <Suspense fallback={<div className="dash-wait" />}><div className="dash-view"><view.Component data={data} now={now} onList={setList} /></div></Suspense>
          <button type="button" className="dash-more" aria-expanded={deep} onClick={() => setDeep(!deep)}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4" /></svg>Server, AI matching and ad detection</button>
          {deep && <Suspense fallback={null}><Details now={now} /></Suspense>}
        </>
      )}
      {list && <Suspense fallback={null}><AccountSheet key={list.list || list.server} what={list} now={data.at} onClose={close} /></Suspense>}
      <Tips within={root} />
    </div>
  );
}
