import { expect, it } from 'vitest';
import { groups, moveTo, setNumber, step, stepCategory } from './order';

const list = () => [['a', 'One'], ['b', 'One'], ['c', 'Two'], ['d', 'Two'], ['e', 'Two']].map(([name, category], i) => ({ id: i + 1, number: i + 1, name, category }));
const show = (l) => l.map((c) => `${c.number}${c.name}`).join(' ') + ' / ' + groups(l).map((g) => `${g.name}:${g.items.length}`).join(' ');

it('drops a channel before or after another, in that one\'s category', () => {
  expect(show(moveTo(list(), 5, { target: 1 }))).toBe('1e 2a 3b 4c 5d / One:3 Two:2');
  expect(show(moveTo(list(), 1, { target: 3, after: true }))).toBe('1b 2c 3a 4d 5e / One:1 Two:4');
  expect(show(moveTo(list(), 1, { category: 'Two' }))).toBe('1b 2c 3d 4e 5a / One:1 Two:4');
});
it('leaves the list alone when there is nowhere to go', () => {
  const l = list();
  expect(moveTo(l, 1, { target: 99 })).toBe(l);
  expect(step(l, 1, -1)).toBe(l);
  expect(stepCategory(l, 'One', -1)).toBe(l);
  expect(setNumber(l, 3, 3)).toBe(l);
});
it('steps with the arrow keys, over the edge into the next category', () => {
  expect(show(step(list(), 3, 1))).toBe('1a 2b 3d 4c 5e / One:2 Two:3');
  expect(show(step(list(), 3, -1))).toBe('1a 2b 3c 4d 5e / One:3 Two:2');
  expect(show(step(list(), 2, 1))).toBe('1a 2b 3c 4d 5e / One:1 Two:4');
});
it('moves a whole category', () => expect(show(stepCategory(list(), 'Two', -1))).toBe('1c 2d 3e 4a 5b / Two:3 One:2'));
it('gives a channel a number, no further than its category reaches', () => {
  expect(show(setNumber(list(), 3, 5))).toBe('1a 2b 3d 4e 5c / One:2 Two:3');
  expect(show(setNumber(list(), 5, 1))).toBe('1a 2b 3e 4c 5d / One:2 Two:3');
});
