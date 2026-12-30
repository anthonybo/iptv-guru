// @vitest-environment jsdom
import React, { Suspense, useDeferredValue, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import lazyPage from '../utils/lazyPage';
import PageLoading, { PageOnItsWay } from './PageLoading';

// As App.js does it: what was clicked is lit up at once, the page changes when the next one is ready.
it('the old page stays until the new one is ready: never a placeholder in between', async () => {
  let arrive;
  const Next = lazyPage(() => new Promise((r) => { arrive = () => r({ default: () => <p>next page</p> }); }));
  const App = () => {
    const [tab, setTab] = useState('old');
    const shown = useDeferredValue(tab);
    return <><button onClick={() => setTab('next')}>{tab}</button>{shown !== tab && <PageOnItsWay />}<Suspense fallback={<PageLoading />}>{shown === 'next' ? <Next /> : <p>old page</p>}</Suspense></>;
  };
  render(<App />);
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.getByRole('button').textContent).toBe('next');
  expect(screen.getByText('old page')).toBeTruthy();
  expect(screen.getByRole('progressbar')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  await act(async () => { arrive(); });
  expect(screen.getByText('next page')).toBeTruthy();
  expect(screen.queryByText('old page')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
});
