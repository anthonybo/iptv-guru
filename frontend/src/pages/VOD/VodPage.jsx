import React, { useEffect, useRef, useState } from 'react';
import VodNav from './VodNav';
import VodHome from './home/VodHome';
import VodGrid from './grid/VodGrid';
import VodDetail from './VodDetail';
import { buildVodUrl, parseVodUrl } from './vodUrl';
import { rememberPeek } from './peek';

/**
 * Movies & TV (redesigned 2026-11-25, "Billboard, rows and grid"): the TV
 * app's billboard and rows for wandering, the grid and filters for narrowing.
 *
 *   home    — billboard + rows for the section (Home = both kinds, Movies, TV shows, My List)
 *   grid    — "See all" on a row, or a search: posters + filter rail
 *   detail  — one title (VodDetail), opened from either
 *
 * Only titles that play are shown (backend routes/vod/catalogQuery.js); the grid
 * offers the rest with "Show them anyway". App.js mounts this with kind="movie"
 * or kind="series" from the sidebar; that picks the starting section.
 *
 * Every view has an address (vodUrl.js): a refresh lands on the same view, and
 * a title that was playing resumes from where it was.
 */
const kindOf = (item) => item.kind || (/^(s|ss):/.test(String(item.id)) ? 'series' : 'movie');

const VodPage = ({ kind }) => {
  const initial = useRef(null);
  if (!initial.current) initial.current = parseVodUrl(kind || 'movie');
  const [section, setSection] = useState(initial.current.section);
  const [grid, setGrid] = useState(initial.current.grid);
  const [detail, setDetail] = useState(initial.current.detail);
  const [search, setSearch] = useState(initial.current.grid?.search || '');
  // How the next view change reaches the address bar: a new entry, a replaced one, or not at all (Back/Forward).
  const nav = useRef('replace');

  // The sidebar's Movies / TV Series entries start their own section. Only on a real change of
  // kind: on mount the address decides (React runs mount effects twice in development).
  const prevKind = useRef(kind);
  useEffect(() => {
    if (prevKind.current === kind) return;
    prevKind.current = kind;
    nav.current = 'none';
    // Back / Forward from Movies into a TV-shows address (one page serves both): that view, not the start.
    const v = parseVodUrl(kind || 'movie');
    setSection(v.section); setGrid(v.grid); setDetail(v.detail); setSearch(v.grid?.search || '');
  }, [kind]);

  // View -> address.
  useEffect(() => {
    const url = buildVodUrl(kind || 'movie', { section, grid, detail });
    const mode = nav.current;
    nav.current = 'replace';
    if (mode === 'none' || `${window.location.pathname}${window.location.search}` === url) return;
    if (mode === 'push') window.history.pushState({ page: kind === 'series' ? 'series' : 'movies' }, '', url);
    else window.history.replaceState({ page: kind === 'series' ? 'series' : 'movies' }, '', url);
  }, [kind, section, grid, detail]);

  // Back / Forward -> view.
  useEffect(() => {
    const onPop = () => {
      const base = kind === 'series' ? '/series' : '/movies';
      if (!window.location.pathname.startsWith(base)) return; // another page; App switches tabs
      const v = parseVodUrl(kind || 'movie');
      nav.current = 'none';
      setSection(v.section); setGrid(v.grid); setDetail(v.detail); setSearch(v.grid?.search || '');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [kind]);

  // Reset the scroll container (AppLayout's <main>) on every view change. Deferred a
  // frame so it lands after React commits the new tree (as before the redesign).
  useEffect(() => {
    const scroll = () => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); };
    scroll();
    const r = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(r);
  }, [section, grid?.kind, grid?.genre, grid?.service, grid?.title, detail?.id]);

  const go = (fn) => { nav.current = 'push'; fn(); };
  const goSection = (s) => go(() => { setSection(s); setGrid(null); setDetail(null); setSearch(''); });
  const onSearch = (v) => {
    const q = v.trim();
    // Starting a search is a new entry; typing more replaces it.
    nav.current = q.length >= 2 && !grid?.search ? 'push' : 'replace';
    setSearch(v);
    setDetail(null);
    if (q.length >= 2) setGrid((g) => ({ ...(g || {}), kind: g?.kind || (section === 'series' ? 'series' : 'movie'), search: q, title: null }));
    else if (!q) setGrid((g) => (g?.search ? null : g));
  };
  const openTitle = (item, opts = {}) => { rememberPeek(item); go(() => setDetail({ kind: kindOf(item), id: item.id, ...opts })); };
  const seeAll = (row) => go(() => { setSearch(''); setGrid({ ...row.see, title: row.title }); });
  const changeGrid = (patch) => setGrid((g) => ({ ...g, ...patch }));
  const onPlaying = (playing) => setDetail((d) => (d && !!d.playing !== playing ? { ...d, playing } : d));

  let body;
  if (detail) {
    body = (
      <VodDetail
        kind={detail.kind}
        id={detail.id}
        autoPlay={!!detail.play}
        resume={!!detail.resume}
        onPlaying={onPlaying}
        onBack={() => go(() => setDetail(null))}
        onGenre={(g) => go(() => { setDetail(null); setSearch(''); setGrid({ kind: detail.kind, genre: g, title: null }); })}
      />
    );
  } else if (grid) {
    body = <VodGrid query={grid} onChange={changeGrid} onOpen={openTitle} />;
  } else {
    body = <VodHome kind={section} onOpen={openTitle} onSeeAll={seeAll} />;
  }

  const overlay = !grid || !!detail;
  return (
    <div className="min-h-screen bg-[#0b0c10] text-white">
      <VodNav section={grid || detail ? null : section} onSection={goSection} search={search} onSearch={onSearch} overlay={overlay} />
      <div className={overlay ? '-mt-16' : ''}>{body}</div>
    </div>
  );
};

export default VodPage;
