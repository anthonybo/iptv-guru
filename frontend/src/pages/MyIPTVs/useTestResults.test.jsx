// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import useTestResults from './useTestResults';

const KEY = 'myiptv:test-results:v1';

describe('saved stream-test results', () => {
  beforeEach(() => localStorage.clear());

  it('drops a test that was in flight when the page reloaded, keeps finished ones', () => {
    localStorage.setItem(KEY, JSON.stringify({
      1018: { status: 'testing' },
      1022: { status: 'testing' },
      1001: { status: 'passed', passed: 5, tested: 5, testedAt: 1 },
    }));
    const { result } = renderHook(() => useTestResults());
    expect(result.current.results).toEqual({ 1001: { status: 'passed', passed: 5, tested: 5, testedAt: 1 } });
  });
});
