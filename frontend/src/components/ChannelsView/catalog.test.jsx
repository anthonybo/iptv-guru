// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/channelCatalogService', () => ({ default: { list: vi.fn(), facets: vi.fn(), test: vi.fn() } }));

// eslint-disable-next-line import/first
import catalog from '../../services/channelCatalogService';
// eslint-disable-next-line import/first
import { useCatalog } from './hooks/useCatalog';
// eslint-disable-next-line import/first
import FacetBar, { ActiveFilters } from './FacetBar';
// eslint-disable-next-line import/first
import BulkBar from './BulkBar';
// eslint-disable-next-line import/first
import CatalogTable from './CatalogTable';

beforeAll(() => {
  global.IntersectionObserver = class { observe() {} disconnect() {} };
});

const ROWS = [
  { sourceId: 1, id: 'a1', name: 'SP - ESPN 2 HD', groupTitle: 'Sports', host: 'polarbear.mov', sourceName: 'acct-a', tvgId: 'espn2.es', url: 'u1' },
  { sourceId: 2, id: 'b9', name: 'US (ESPN 075) | Providence vs. Seton Hall (2026-02-11 19:30:00)', groupTitle: 'ESPN+', host: 'kstv.us', sourceName: 'acct-b', feedStatus: 'failed', feedError: 'HTTP 403 Forbidden', testedAt: new Date().toISOString(), url: 'u2' },
];
const FACETS = { total: 2, categories: [{ name: 'Sports', count: 1 }, { name: 'ESPN+', count: 1 }], accounts: [{ id: 1, name: 'acct-a', host: 'polarbear.mov', count: 1 }, { id: 2, name: 'acct-b', host: 'kstv.us', count: 1 }], guide: null, health: { ok: 0, slow: 0, failed: 1, untested: 1 } };

function Page() {
  const c = useCatalog();
  return (
    <div>
      {c.error && <p role="alert">{c.error}<button type="button" onClick={c.retry}>Retry</button></p>}
      <FacetBar c={c} /><ActiveFilters c={c} /><BulkBar c={c} onAddToMultiView={() => {}} adding={false} />
      <CatalogTable c={c} onPreview={() => {}} onPlay={() => {}} />
    </div>
  );
}

async function show() {
  render(<Page />);
  await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
}

describe('Channels page: faceted table (2026-11-23)', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); sessionStorage.clear(); });

  it('shows each copy with its clean name, tags, raw name and real test result', async () => {
    catalog.list.mockResolvedValue({ rows: ROWS, hasMore: false });
    catalog.facets.mockResolvedValue(FACETS);
    await show();
    const first = screen.getByText('ESPN 2').closest('tr');
    expect(within(first).getByText('SP')).toBeTruthy();
    expect(within(first).getByText('HD')).toBeTruthy();
    expect(within(first).getByText('SP - ESPN 2 HD')).toBeTruthy();
    expect(within(first).getByText('Not tested')).toBeTruthy();
    const slot = screen.getByText('Providence vs. Seton Hall').closest('tr');
    expect(within(slot).getByText('STALE SLOT')).toBeTruthy();
    expect(within(slot).getByText('HTTP 403 Forbidden')).toBeTruthy();
  });

  it('a filter picked from its menu goes to the server and shows as a removable pill', async () => {
    catalog.list.mockResolvedValue({ rows: ROWS, hasMore: false });
    catalog.facets.mockResolvedValue(FACETS);
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: 'Category' }).find((b) => b.hasAttribute('aria-expanded')));
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: 'Category filter' })).getByLabelText(/Sports/)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(catalog.list).toHaveBeenLastCalledWith(expect.objectContaining({ categories: ['Sports'] }), expect.objectContaining({ page: 1 }));
    const pill = screen.getByText('Category: Sports');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove Category: Sports' })); });
    expect(pill.isConnected).toBe(false);
    expect(catalog.list).toHaveBeenLastCalledWith(expect.objectContaining({ categories: [] }), expect.anything());
  });

  it('Test feeds tests the selected copies and each result lands in its row as it comes', async () => {
    catalog.list.mockResolvedValue({ rows: ROWS, hasMore: false });
    catalog.facets.mockResolvedValue(FACETS);
    let finish;
    catalog.test.mockImplementation((copies, { onResult }) => new Promise((resolve) => {
      onResult({ sourceId: 1, channelId: 'a1', status: 'ok', resolution: '1080p', responseMs: 900, testedAt: new Date().toISOString() });
      finish = () => resolve({ done: true });
    }));
    await show();
    fireEvent.click(screen.getByLabelText(/Select ESPN 2 on acct-a/));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Test feeds/ })); });
    expect(catalog.test).toHaveBeenCalledWith([{ sourceId: 1, channelId: 'a1' }], expect.anything());
    const row = screen.getByText('ESPN 2').closest('tr');
    expect(within(row).getByText('Plays')).toBeTruthy();
    expect(within(row).getByText('1080p')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/1 \/ 1/);
    await act(async () => { finish(); });
    expect(screen.getByRole('status').textContent).toMatch(/Tested/);
  });

  it("when loading fails it says why and Retry loads again", async () => {
    catalog.facets.mockResolvedValue(FACETS);
    catalog.list.mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 503'), { response: { data: { message: 'Too many channels match to answer in time. Search or pick a category to narrow it.' } } }));
    catalog.list.mockResolvedValue({ rows: ROWS, hasMore: false });
    await show();
    expect(screen.getByRole('alert').textContent).toMatch(/Too many channels match/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    expect(screen.getByText('ESPN 2')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Channels page: counts that ran out of time (2026-11-23)', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); sessionStorage.clear(); });

  it('a filter whose counts timed out says so instead of claiming nothing matches', async () => {
    catalog.list.mockResolvedValue({ rows: ROWS, hasMore: false });
    catalog.facets.mockResolvedValue({ ...FACETS, categories: null, accounts: null });
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: 'Category' }).find((b) => b.hasAttribute('aria-expanded')));
    expect(screen.getByText(/Too many matches to count in time/)).toBeTruthy();
    expect(screen.queryByText('No categories match.')).toBeNull();
  });
});

describe('Channels page: filter counts stay current (2026-11-24)', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); sessionStorage.clear(); });

  it('opening a filter menu asks for fresh counts', async () => {
    catalog.list.mockResolvedValue({ rows: ROWS, hasMore: false });
    catalog.facets.mockResolvedValueOnce({ ...FACETS, categories: [] });
    await show();
    catalog.facets.mockResolvedValue(FACETS);
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Category' }).find((b) => b.hasAttribute('aria-expanded'))); });
    expect(screen.getByLabelText(/Sports/)).toBeTruthy();
  });
});
