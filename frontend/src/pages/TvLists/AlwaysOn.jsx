import React, { useEffect, useMemo, useState } from 'react';
import api, { errorText } from './api';
import AddRow from './AddRow';
import { Chips, Loading } from './parts';
import { stateOf } from './Testing';

const AT_FIRST = 150;
/** The same title, however it is written: how a 24/7 channel in the list is known again. */
export const titleKey = (name) => `24/7|${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '')}`;

/** The providers' 24/7 channels, one show or film each, by genre. */
export default function AlwaysOn({ listId, query, have, tests, previewing, onAdd, onTest, onPreview }) {
  const [genres, setGenres] = useState(null);
  const [genre, setGenre] = useState(null);
  const [found, setFound] = useState({ rows: null, error: null });
  const [all, setAll] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let on = true;
    setFound({ rows: null, error: null });
    const ask = genre ? api.alwaysOn(listId, genre).then((r) => on && setFound({ rows: r.channels, error: null }))
      : api.alwaysOn(listId).then((r) => { if (on) { setGenres(r.genres); if (r.genres.length) setGenre(r.genres[0]); else setFound({ rows: [], error: null }); } });
    ask.catch((e) => on && setFound({ rows: [], error: errorText(e) }));
    return () => { on = false; };
  }, [listId, genre, turn]);
  const shown = useMemo(() => (found.rows || []).filter((c) => !query || c.name.toLowerCase().includes(query)), [found.rows, query]);
  const { results, run } = tests;
  return (
    <section>
      {genres?.length > 0 && <Chips label="Kind of 24/7 channel" options={genres} value={genre} onPick={(g) => { setGenre(g); setAll(false); }} />}
      {!found.rows && <Loading label={genre ? `Loading 24/7 ${genre.toLowerCase()}` : 'Loading 24/7 channels'} />}
      {found.error && <p className="tvl-note bad" role="alert">Couldn't load them: {found.error} <button type="button" className="tvl-b s" onClick={() => setTurn((n) => n + 1)}>Try again</button></p>}
      <ul>{shown.slice(0, all ? undefined : AT_FIRST).map((c) => {
        const state = stateOf(run, c.key);
        return <AddRow key={c.key} item={c} added={have.has(titleKey(c.name))} result={results[c.key]} state={state} step={state === 'now' ? run.step : ''}
          open={previewing === c.key} onAdd={onAdd} onTest={onTest} onPreview={onPreview} />;
      })}</ul>
      {!all && shown.length > AT_FIRST && <p className="tvl-note"><button type="button" className="tvl-b s" onClick={() => setAll(true)}>Show all {shown.length.toLocaleString()}</button></p>}
      {found.rows && !found.error && !shown.length && <p className="tvl-note">{query ? `No 24/7 ${genre?.toLowerCase() || 'channel'} by that name. Try another kind.` : 'Your accounts have no 24/7 channels.'}</p>}
    </section>
  );
}
