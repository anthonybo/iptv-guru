// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CatalogPhoneRow from './CatalogPhoneRow';

afterEach(cleanup);
const Logo = () => <span data-testid="logo" />;
const Feed = ({ row }) => <span>{row.feedStatus === 'ok' ? 'Plays' : 'Not tested'}</span>;
const row = (over) => ({ name: 'ESPN', sourceId: 176, host: '1tv41.icu', sourceName: 'http://1tv41.icu', groupTitle: 'USA Sports', feedStatus: null, ...over });

// 2026-11-28: on a phone the Channels table showed only names; account, feed and Play were off-screen.
describe('a channel row on a phone', () => {
  it('shows where it comes from and its feed, with Test and Play when untested', () => {
    const onTest = vi.fn(); const onPlay = vi.fn();
    render(<ul><CatalogPhoneRow row={row()} checked={false} onToggle={() => {}} onTest={onTest} onPlay={onPlay} Logo={Logo} Feed={Feed} /></ul>);
    expect(screen.getByText('1tv41.icu · #176 · USA Sports')).toBeTruthy();
    expect(screen.getByText('Not tested')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play ESPN' }));
    expect(onTest).toHaveBeenCalled(); expect(onPlay).toHaveBeenCalled();
  });

  it('a tested copy offers just Play', () => {
    render(<ul><CatalogPhoneRow row={row({ feedStatus: 'ok' })} checked={false} onToggle={() => {}} onTest={() => {}} onPlay={() => {}} Logo={Logo} Feed={Feed} /></ul>);
    expect(screen.queryByRole('button', { name: 'Test' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Play ESPN' })).toBeTruthy();
  });
});
