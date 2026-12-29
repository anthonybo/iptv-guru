// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { copyToClipboard } from './copyToClipboard';

afterEach(() => { vi.unstubAllGlobals(); delete document.execCommand; });

it('copies on another computer, where the browser has no navigator.clipboard', async () => {
  vi.stubGlobal('navigator', {});
  let copied;
  document.execCommand = vi.fn(() => { copied = document.querySelector('textarea').value; return true; });
  expect(await copyToClipboard('http://mac:5001/x')).toBe(true);
  expect(copied).toBe('http://mac:5001/x');
  expect(document.querySelector('textarea')).toBeNull();
});

it('says when it could not', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('blocked'); } } });
  document.execCommand = () => false;
  expect(await copyToClipboard('x')).toBe(false);
});
