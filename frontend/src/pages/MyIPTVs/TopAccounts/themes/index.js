/**
 * Top accounts drawer themes (2026-12-11): different ways to look at the same
 * ranked list, picked from the drawer's header and kept per login.
 *
 * To add one: write a component taking { accounts, weights, ctx } (ctx has
 * onJump, onView, onCopyOne, copied, grade(key, account), index(account)),
 * build it from ./parts and ./grades so grades look the same everywhere, and
 * add a line below. `wide` gives the drawer room for a table.
 */
import Classic from './Classic';
import { Tower, Ratings } from './Grids';
import { Tiles, Heroes, Problems, Board } from './Cards';

export const THEMES = [
  { id: 'classic', name: 'Classic', blurb: 'Score bar and the seven readings', Component: Classic },
  { id: 'board', name: 'Big board', blurb: 'Streams, start and time left, huge', Component: Board },
  { id: 'tower', name: 'Timing tower', blurb: 'Every reading as a coloured cell', Component: Tower, wide: true },
  { id: 'tiles', name: 'Status tiles', blurb: 'Six tinted tiles per account', Component: Tiles },
  { id: 'heroes', name: 'Hero numbers', blurb: 'Three big numbers, the rest as pills', Component: Heroes },
  { id: 'ratings', name: 'Ratings', blurb: 'Circles that fill up the better it is', Component: Ratings, wide: true },
  { id: 'problems', name: "Only what's wrong", blurb: 'Weak spots shout, good ones go quiet', Component: Problems },
];

export const DEFAULT_THEME = 'classic';
export const themeById = (id) => THEMES.find((t) => t.id === id) || THEMES.find((t) => t.id === DEFAULT_THEME);
