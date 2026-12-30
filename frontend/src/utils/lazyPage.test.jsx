// @vitest-environment jsdom
import React, { Suspense } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import lazyPage, { preloadPages } from './lazyPage';

// A page whose code fails to load (a rebuild while the tab was open) is retried, then the app
// reloads once, instead of the whole app falling to the error screen (review, 2026-11-26).
const Page = () => <p>page</p>;
const show = (C) => render(<Suspense fallback={<p>loading</p>}><C /></Suspense>);
afterEach(() => { cleanup(); sessionStorage.clear(); });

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

  it('pages are fetched ahead, one at a time, past one that fails, until stopped', async () => {
    const order = [];
    let done;
    const pages = [
      lazyPage(() => { order.push('a'); return new Promise((r) => { done = () => r({ default: Page }); }); }),
      lazyPage(() => { order.push('b'); return Promise.reject(new Error('404')); }),
      lazyPage(() => { order.push('c'); return Promise.resolve({ default: Page }); }),
      lazyPage(() => { order.push('d'); return Promise.resolve({ default: Page }); }),
    ];
    const waiting = [];
    const stop = preloadPages(pages, { after: 1, idle: (f) => waiting.push(f) });
    const step = async () => { await waitFor(() => expect(waiting.length).toBe(1)); waiting.shift()(); };
    await step();
    await new Promise((r) => setTimeout(r, 10));
    expect([order, waiting.length]).toEqual([['a'], 0]); // b waits for a
    done();
    await step(); await step();
    expect(order).toEqual(['a', 'b', 'c']);
    await waitFor(() => expect(waiting.length).toBe(1));
    stop();
    waiting.shift()();
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('a page fetched ahead shows without its placeholder, even for a moment', async () => {
    const Ahead = lazyPage(() => Promise.resolve({ default: Page }));
    await Ahead.preload();
    show(Ahead);
    expect(screen.getByText('page')).toBeTruthy(); // in the first drawing
    expect(screen.queryByText('loading')).toBeNull();
  });
});
