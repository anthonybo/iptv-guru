/**
 * The Storage page's views and colour themes. Each theme's four kind colours were checked for colour
 * blindness, side by side in the order shown here, against its own background: check again when changing one.
 */
import { lazy } from 'react';
import Flow from './views/Flow';

export const VIEWS = [
  { id: 'flow', name: 'Flow', about: 'From the whole disk down to one server', Component: Flow },
  { id: 'map', name: 'Map', about: 'Bigger blocks take more space', Component: lazy(() => import('./views/BlockMap')) },
  { id: 'places', name: 'Places', about: 'Which computer and folder it is in', Component: lazy(() => import('./views/Places')) },
  { id: 'list', name: 'List', about: 'Everything by size, as a table', Component: lazy(() => import('./views/List')) },
  { id: 'rings', name: 'Rings', about: 'Shares of the whole', Component: lazy(() => import('./views/Rings')) }
];

export const THEMES = [
  { id: 'midnight', name: 'Midnight' }, { id: 'steel', name: 'Steel' }, { id: 'grove', name: 'Grove' },
  { id: 'ember', name: 'Ember' }, { id: 'dusk', name: 'Dusk' }, { id: 'paper', name: 'Paper' }
];

export const pick = (list, id) => list.find((x) => x.id === id) || list[0];
