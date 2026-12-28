// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OPLiveFeedPanel from './OPLiveFeedPanel';

// 2026-11-28: the next time X turns the login down, older posts are still stored (7 days),
// so the warning has to show above them, with the command that works from any folder.
const CMD = 'npm run x-login --prefix /Users/me/iptv/backend';
const post = { post_id: '1', author_handle: 'a', author_name: 'A', text: 'hello', media: [], url: 'https://x.com/a/status/1', posted_at: '2026-11-28T20:00:00Z' };
const answer = (over) => vi.fn(async () => ({ ok: true, json: async () => ({ success: true, configured: true, posts: [post], ...over }) }));

beforeEach(() => { localStorage.setItem('token', 'test'); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('Live chatter sign-in', () => {
  it('shows the renew command above the posts still listed when X turned the login down', async () => {
    vi.stubGlobal('fetch', answer({ authExpired: true, refreshCommand: CMD }));
    render(<OPLiveFeedPanel />);
    expect(await screen.findByText('X sign-in expired', { selector: 'p' })).toBeTruthy();
    expect(screen.getByText(CMD)).toBeTruthy();
    expect(screen.getByText('hello')).toBeTruthy();
  });

  it('no banner while the login works', async () => {
    vi.stubGlobal('fetch', answer({ authExpired: false }));
    render(<OPLiveFeedPanel />);
    expect(await screen.findByText('hello')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
