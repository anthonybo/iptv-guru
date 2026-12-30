// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../../IPTVPlayer', () => ({ default: ({ selectedChannel, onStreamDead }) => <button onClick={onStreamDead}>Playing {selectedChannel.name}</button> }));
/* eslint-disable import/first */
import PickerPreview from './PickerPreview';

afterEach(cleanup);
const show = (id) => <PickerPreview channel={{ sourceId: 7, id, name: `Feed ${id}` }} onClose={() => {}} />;

it('says a feed did not play, plays it again when asked, and starts clean on another feed', () => {
  const { rerender } = render(show('a'));
  fireEvent.click(screen.getByText('Playing Feed a'));
  expect(screen.getByRole('alert').textContent).toContain("didn't play");
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  fireEvent.click(screen.getByText('Playing Feed a'));
  rerender(show('b'));
  expect(screen.getByText('Playing Feed b')).toBeTruthy();
});
