/**
 * The colour themes. Each one's four kind colours (--k-…) were checked for colour blindness, side by side
 * in the order the page shows them, against its own background: check again when changing one.
 */
import './themes.css';

export const THEMES = [
  { id: 'midnight', name: 'Midnight' }, { id: 'steel', name: 'Steel' }, { id: 'grove', name: 'Grove' },
  { id: 'ember', name: 'Ember' }, { id: 'dusk', name: 'Dusk' }, { id: 'paper', name: 'Paper' }
];

export const pick = (list, id) => list.find((x) => x.id === id) || list[0];
