// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Count row renders through the real memoized row.
const renders = vi.hoisted(() => ({ count: 0 }));
vi.mock('./ChannelTableRow', async () => {
  const React = await import('react');
  const Row = ({ channel, onToggle }) => {
    renders.count += 1;
    return <div><button type="button" onClick={() => onToggle(channel)}>{`toggle ${channel.name}`}</button></div>;
  };
  return { default: React.memo(Row) };
});

// eslint-disable-next-line import/first
import ChannelTable from './ChannelTable';

const channels = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, sourceId: 1, name: `Ch ${i}`, groupTitle: 'G' }));

describe('Channels table (2026-11-23: typing in search was laggy)', () => {
  afterEach(cleanup);

  it('re-rendering the page for another reason does not re-render every row', async () => {
    const onPreview = () => {};
    const onAutoTest = () => {};
    const onChannelClick = () => {};
    const Page = ({ text }) => (
      <div>
        <span>{text}</span>
        <ChannelTable channels={channels} loading={false} hasMore={false} onLoadMore={() => {}}
          onChannelClick={onChannelClick} matchedChannels={{}} onPreview={onPreview} onAutoTest={onAutoTest}
          selectedCategories={new Set()} />
      </div>
    );
    const { rerender } = render(<Page text="e" />);
    const first = renders.count;
    expect(first).toBeGreaterThan(0);
    rerender(<Page text="es" />);
    rerender(<Page text="esp" />);
    expect(renders.count).toBe(first);

    // Selecting one row still works, and only that row changes.
    await act(async () => { fireEvent.click(screen.getByText('toggle Ch 3')); });
    expect(renders.count - first).toBeLessThanOrEqual(1);
  });
});
