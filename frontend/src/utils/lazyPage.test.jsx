// @vitest-environment jsdom
import React, { Suspense } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import lazyPage from './lazyPage';

// A page whose code fails to load (a rebuild while the tab was open) is retried, then the app
// reloads once, instead of the whole app falling to the error screen (review, 2026-11-26).
const Page = () => <p>page</p>;
const show = (C) => render(<Suspense fallback={<p>loading</p>}><C /></Suspense>);
afterEach(() => { sessionStorage.clear(); });

describe('lazyPage', () => {
  it('a failed load is tried again', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module')).mockResolvedValue({ default: Page });
    show(lazyPage(load, { wait: 1 }));
    expect(await screen.findByText('page')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('failing twice reloads the app once; failing again after that reload is left to the error boundary', async () => {
    const reload = vi.fn();
    const fail = () => Promise.reject(new Error('404'));
    show(lazyPage(fail, { wait: 1, reload }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem('lazyPage-reloaded')).toBe('1');

    const errors = [];
    class Boundary extends React.Component {
      constructor(p) { super(p); this.state = { e: null }; }
      static getDerivedStateFromError(e) { return { e }; }
      componentDidCatch(e) { errors.push(e); }
      render() { return this.state.e ? <p>failed</p> : this.props.children; }
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Again = lazyPage(fail, { wait: 1, reload });
    render(<Boundary><Suspense fallback={null}><Again /></Suspense></Boundary>);
    expect(await screen.findByText('failed')).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
