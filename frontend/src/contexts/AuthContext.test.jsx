// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import axios from 'axios';
import { AuthProvider, useAuth } from './AuthContext';

let auth;
const Probe = () => { auth = useAuth(); return null; };
const open = async () => { render(<AuthProvider><Probe /></AuthProvider>); await act(async () => {}); };
const refuse = (status) => Object.assign(new Error('x'), status ? { response: { status } } : {});
const later = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  localStorage.setItem('auth_token', 'mine');
});
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('a server that is restarting does not sign anyone out', async () => {
  const get = vi.spyOn(axios, 'get').mockRejectedValueOnce(refuse(500)).mockRejectedValueOnce(refuse())
    .mockResolvedValue({ data: { success: true, user: { id: 1, username: 'ann' } } });
  await open();
  expect(auth.loading).toBe(true);
  await later(4000);
  expect(get).toHaveBeenCalledTimes(3);
  expect(auth.user.username).toBe('ann');
  expect(auth.loading).toBe(false);
});

it('one that stays away shows the sign-in page but keeps the login for the next visit', async () => {
  vi.spyOn(axios, 'get').mockRejectedValue(refuse(502));
  await open();
  await later(60000);
  expect(auth.loading).toBe(false);
  expect(auth.user).toBeNull();
  expect(localStorage.getItem('auth_token')).toBe('mine');
  expect(vi.getTimerCount()).toBe(0);
});

it('a login the server refuses is forgotten', async () => {
  vi.spyOn(axios, 'get').mockRejectedValue(refuse(401));
  await open();
  expect(auth.loading).toBe(false);
  expect(localStorage.getItem('auth_token')).toBeNull();
});
