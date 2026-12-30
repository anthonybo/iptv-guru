// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import useFirstScreen from './useFirstScreen';

it('a long list opens with a screenful, and the rest follow by themselves', async () => {
  const Rows = () => { const limit = useFirstScreen(10); return <ul>{Array.from({ length: 200 }, (_, i) => i).slice(0, limit).map((i) => <li key={i}>{i}</li>)}</ul>; };
  render(<Rows />);
  expect(screen.getAllByRole('listitem').length).toBe(10);
  await waitFor(() => expect(screen.getAllByRole('listitem').length).toBe(200));
});
